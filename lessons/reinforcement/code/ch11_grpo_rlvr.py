"""
第 11 章：GRPO 与推理大模型（RLVR + Schulman k3 KL + Dynamic Sampling）
完整复现 DeepSeek-R1 / DAPO 核心算法组件：
1. 彻底移除 Critic 价值网络（显存近乎减半），同 Prompt 组采样 G=8 条推理轨迹；
2. 确定性规则验证器（RLVR）：奇偶中间推理 (+0.2) + <ANS> 分隔格式 (+0.2) + 精确算术答案 (+0.6)；
3. Dynamic Sampling：过滤组内全对或全错（std < 1e-6）的零梯度无效题组；
4. 非对称 Clip-Higher（ε_low=0.2, ε_high=0.28）防熵坍塌 + Schulman k3 严格非负无偏 KL 正则。
"""

from __future__ import annotations

import copy
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.distributions import Categorical

VOCAB_SIZE = 12
EVEN_TOK, ODD_TOK, SEP_TOK = 8, 9, 10


def verifiable_reward(a: int, b: int, completion: list[int]) -> float:
    """确定性可验证规则奖励（RLVR）：推理标签 + 格式 + 精确结果。"""
    t0, t1, t2 = completion
    expected_sum = (a + b) % 8
    expected_parity = EVEN_TOK if (a + b) % 2 == 0 else ODD_TOK

    reward = 0.0
    if t0 == expected_parity:
        reward += 0.2
    if t1 == SEP_TOK:
        reward += 0.2
    if t2 == expected_sum:
        reward += 0.6
    return reward


class TinyReasoningLM(nn.Module):
    """极简自回归推理模型：输入两数字 (a, b)，生成 3 步思维链与最终答案。"""

    def __init__(self, vocab_size: int = VOCAB_SIZE, d_model: int = 48):
        super().__init__()
        self.embed = nn.Embedding(vocab_size, d_model)
        self.gru = nn.GRU(d_model, d_model, batch_first=True)
        self.head = nn.Linear(d_model, vocab_size)

    def token_logprobs(self, prompts: torch.Tensor, completions: torch.Tensor) -> torch.Tensor:
        inp = torch.cat([prompts, completions[:, :-1]], dim=1)
        out, _ = self.gru(self.embed(inp))
        logits = self.head(out[:, 1:, :])
        log_probs = F.log_softmax(logits, dim=-1)
        return log_probs.gather(-1, completions.unsqueeze(-1)).squeeze(-1)

    @torch.no_grad()
    def sample_group(self, prompts: torch.Tensor, group_size: int = 8) -> tuple[torch.Tensor, torch.Tensor]:
        rep_prompts = prompts.repeat_interleave(group_size, dim=0)
        out, h = self.gru(self.embed(rep_prompts))
        cur_logits = self.head(out[:, -1, :])

        tokens, logps = [], []
        for step in range(3):
            dist = Categorical(logits=cur_logits)
            tok = dist.sample()
            tokens.append(tok)
            logps.append(dist.log_prob(tok))
            if step < 2:
                out, h = self.gru(self.embed(tok.unsqueeze(1)), h)
                cur_logits = self.head(out[:, -1, :])
        return torch.stack(tokens, dim=1), torch.stack(logps, dim=1)


def evaluate_reasoning(model: TinyReasoningLM) -> dict:
    pairs = [(a, b) for a in range(5) for b in range(5)]
    prompts = torch.tensor(pairs, dtype=torch.long)
    with torch.no_grad():
        out, h = model.gru(model.embed(prompts))
        logits = model.head(out[:, -1, :])
        preds = []
        for step in range(3):
            tok = logits.argmax(dim=-1)
            preds.append(tok)
            if step < 2:
                out, h = model.gru(model.embed(tok.unsqueeze(1)), h)
                logits = model.head(out[:, -1, :])
        completions = torch.stack(preds, dim=1).tolist()

    exact_hits, format_hits, total_reward = 0, 0, 0.0
    for (a, b), comp in zip(pairs, completions):
        total_reward += verifiable_reward(a, b, comp)
        if comp[2] == (a + b) % 8:
            exact_hits += 1
        if comp[1] == SEP_TOK and comp[0] == (EVEN_TOK if (a + b) % 2 == 0 else ODD_TOK):
            format_hits += 1
    n = len(pairs)
    return {"accuracy": exact_hits / n, "format_rate": format_hits / n, "avg_reward": total_reward / n}


def run_experiment(
    steps: int = 130,
    batch_prompts: int = 16,
    group_size: int = 8,
    clip_low: float = 0.2,
    clip_high: float = 0.28,  # DAPO Clip-Higher 非对称截断，缓解熵坍塌
    beta_kl: float = 0.02,
    lr: float = 6e-3,
    seed: int = 42,
) -> dict:
    torch.manual_seed(seed)
    np.random.seed(seed)

    policy = TinyReasoningLM()
    ref_policy = copy.deepcopy(policy)
    ref_policy.eval()

    before = evaluate_reasoning(policy)
    optimizer = torch.optim.Adam(policy.parameters(), lr=lr)
    skipped_zero_var = 0

    for _ in range(steps):
        prompts = torch.randint(0, 5, (batch_prompts, 2))
        completions, old_tok_logps = policy.sample_group(prompts, group_size=group_size)
        rep_prompts = prompts.repeat_interleave(group_size, dim=0)

        rewards = torch.tensor(
            [verifiable_reward(int(p[0]), int(p[1]), c.tolist()) for p, c in zip(rep_prompts, completions)],
            dtype=torch.float32,
        ).view(batch_prompts, group_size)

        mean_r = rewards.mean(dim=1, keepdim=True)
        std_r = rewards.std(dim=1, keepdim=True)

        # DAPO Dynamic Sampling 思想：掩码过滤 std == 0（全对或全错）的零梯度题组
        valid_mask = (std_r.squeeze(-1) > 1e-6)
        skipped_zero_var += int((~valid_mask).sum().item())
        if not valid_mask.any():
            continue

        advantages = ((rewards - mean_r) / (std_r + 1e-8))[valid_mask].view(-1, 1)
        sel_idx = valid_mask.repeat_interleave(group_size)
        sel_prompts = rep_prompts[sel_idx]
        sel_comp = completions[sel_idx]
        sel_old_lp = old_tok_logps[sel_idx]

        with torch.no_grad():
            ref_tok_logps = ref_policy.token_logprobs(sel_prompts, sel_comp)

        for _ in range(2):
            cur_tok_logps = policy.token_logprobs(sel_prompts, sel_comp)
            ratio = torch.exp(cur_tok_logps - sel_old_lp)
            surr1 = ratio * advantages
            surr2 = torch.clamp(ratio, 1.0 - clip_low, 1.0 + clip_high) * advantages
            pg_loss = -torch.min(surr1, surr2).mean()

            # Schulman k3 严格非负无偏 KL：exp(log π_ref - log π_θ) - (log π_ref - log π_θ) - 1
            log_ratio_ref = ref_tok_logps - cur_tok_logps
            kl_k3 = (torch.exp(log_ratio_ref) - log_ratio_ref - 1.0).mean()

            loss = pg_loss + beta_kl * kl_k3
            optimizer.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(policy.parameters(), 1.0)
            optimizer.step()

    after = evaluate_reasoning(policy)
    return {"before": before, "after": after, "skipped_zero_var": skipped_zero_var}


if __name__ == "__main__":
    print("=== 第 11 章：GRPO + RLVR + Schulman k3 + Clip-Higher (无 Critic, G=8, CPU) ===")
    res = run_experiment()
    print(f"训练前 -> 答案准确率: {res['before']['accuracy']*100:5.1f}% | 格式合规率: {res['before']['format_rate']*100:5.1f}% | 均分: {res['before']['avg_reward']:.2f}")
    print(f"训练后 -> 答案准确率: {res['after']['accuracy']*100:5.1f}% | 格式合规率: {res['after']['format_rate']*100:5.1f}% | 均分: {res['after']['avg_reward']:.2f}")
    print(f"Dynamic Sampling 自动跳过零方差组数: {res['skipped_zero_var']}")
