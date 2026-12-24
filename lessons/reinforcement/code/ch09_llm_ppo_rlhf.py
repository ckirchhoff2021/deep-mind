"""
第 9 章：大模型中的 PPO（RLHF 全链路实现）
完整复现工业级 LLM PPO-RLHF 核心张量计算与训练流程：
1. 奖励模型 Reward Model（Bradley-Terry 偏好损失 + Margin 统计）；
2. Critic 价值网络（由 Reward Model 权重初始化，预测每个 Token 位置的状态价值 V_ψ(s_t)）；
3. Token 级复合奖励构造：r_t = -β (log π_θ(y_t) - log π_ref(y_t)) + I(t=T) * r_φ(x, y)；
4. Token 级 GAE(λ) 优势计算与标准化；
5. PPO 联合损失：Clipped Policy Loss + Clipped Value Loss + Entropy Bonus。
"""

from __future__ import annotations

import copy
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.distributions import Categorical

VOCAB_SIZE = 16
NUM_PROMPTS = 8
RESP_LEN = 4


def oracle_quality_score(prompt_id: int, response: torch.Tensor) -> float:
    """模拟真实人类偏好裁判：匹配主题的高质量回复得分高，低质量 token 得分低。"""
    preferred_tok = 8 + (prompt_id % 4)
    score = 0.0
    for tok in response.tolist():
        if tok == preferred_tok:
            score += 1.0
        elif 8 <= tok <= 11:
            score += 0.35
        else:
            score -= 0.75
    return score


class TinyCausalLM(nn.Module):
    """自回归语言模型 Actor / Ref：支持返回逐 Token 对数概率与熵（形状 B x T）。"""

    def __init__(self, vocab_size: int = VOCAB_SIZE, d_model: int = 32):
        super().__init__()
        self.embed = nn.Embedding(vocab_size, d_model)
        self.gru = nn.GRU(d_model, d_model, batch_first=True)
        self.lm_head = nn.Linear(d_model, vocab_size)

    def token_logprobs_and_entropy(
        self, prompts: torch.Tensor, responses: torch.Tensor
    ) -> tuple[torch.Tensor, torch.Tensor]:
        """返回每个回复 token 的 log π(y_t | x, y_{<t}) 与策略熵，形状均为 (B, T)。"""
        inp = torch.cat([prompts.unsqueeze(1), responses[:, :-1]], dim=1)
        h, _ = self.gru(self.embed(inp))
        resp_logits = self.lm_head(h)[:, :, 8:]  # 回复词表空间 8..15
        dist = Categorical(logits=resp_logits)
        target_idx = responses - 8
        return dist.log_prob(target_idx), dist.entropy()

    @torch.no_grad()
    def generate(self, prompts: torch.Tensor, resp_len: int = RESP_LEN) -> tuple[torch.Tensor, torch.Tensor]:
        """自回归采样回复，返回 tokens (B, T) 与逐 Token 旧对数概率 (B, T)。"""
        cur = prompts.unsqueeze(1)
        h = None
        tokens, logps = [], []
        for _ in range(resp_len):
            out, h = self.gru(self.embed(cur), h)
            logits = self.lm_head(out[:, -1, :])[:, 8:]
            dist = Categorical(logits=logits)
            a = dist.sample()
            logps.append(dist.log_prob(a))
            tok = a + 8
            tokens.append(tok)
            cur = tok.unsqueeze(1)
        return torch.stack(tokens, dim=1), torch.stack(logps, dim=1)


class RewardAndCriticBackbone(nn.Module):
    """
    奖励模型 / Critic 共享架构：
    - 作 Reward Model 时取序列最后一步标量分 r_φ(x, y)；
    - 作 Critic 时由训练好的 RM 权重初始化，输出每个回复 Token 位置的状态价值 V_ψ(s_t)。
    """

    def __init__(self, vocab_size: int = VOCAB_SIZE, d_model: int = 32):
        super().__init__()
        self.embed = nn.Embedding(vocab_size, d_model)
        self.gru = nn.GRU(d_model, d_model, batch_first=True)
        self.v_head = nn.Linear(d_model, 1)

    def score_sequence(self, prompts: torch.Tensor, responses: torch.Tensor) -> torch.Tensor:
        """Reward Model 接口：返回整句标量分 r_φ(x, y)，形状 (B,)。"""
        seq = torch.cat([prompts.unsqueeze(1), responses], dim=1)
        out, _ = self.gru(self.embed(seq))
        return self.v_head(out[:, -1, :]).squeeze(-1)

    def token_values(self, prompts: torch.Tensor, responses: torch.Tensor) -> torch.Tensor:
        """Critic 接口：输入 [prompt, y_0..y_{T-2}]，预测每个生成步前的价值 V_ψ(s_t)，形状 (B, T)。"""
        inp = torch.cat([prompts.unsqueeze(1), responses[:, :-1]], dim=1)
        out, _ = self.gru(self.embed(inp))
        return self.v_head(out).squeeze(-1)


def build_preference_dataset(n_pairs: int = 360, seed: int = 42):
    rng = np.random.default_rng(seed)
    prompts, chosen, rejected = [], [], []
    for _ in range(n_pairs):
        p = int(rng.integers(0, NUM_PROMPTS))
        y1 = torch.tensor(rng.integers(8, VOCAB_SIZE, size=RESP_LEN), dtype=torch.long)
        y2 = torch.tensor(rng.integers(8, VOCAB_SIZE, size=RESP_LEN), dtype=torch.long)
        s1, s2 = oracle_quality_score(p, y1), oracle_quality_score(p, y2)
        if abs(s1 - s2) < 0.2:
            pref = 8 + (p % 4)
            y1 = torch.tensor([pref, pref, 8 + ((p + 1) % 4), pref], dtype=torch.long)
            y2 = torch.tensor(rng.integers(12, VOCAB_SIZE, size=RESP_LEN), dtype=torch.long)
            s1, s2 = oracle_quality_score(p, y1), oracle_quality_score(p, y2)
        prompts.append(p)
        if s1 >= s2:
            chosen.append(y1)
            rejected.append(y2)
        else:
            chosen.append(y2)
            rejected.append(y1)
    return torch.tensor(prompts, dtype=torch.long), torch.stack(chosen), torch.stack(rejected)


def compute_token_gae(
    token_rewards: torch.Tensor, values: torch.Tensor, gamma: float = 1.0, lam: float = 0.95
) -> tuple[torch.Tensor, torch.Tensor]:
    """在回复序列维度 (B, T) 上倒序计算 Token 级 GAE 优势与价值回归目标。"""
    bsz, seq_len = token_rewards.shape
    advantages = torch.zeros_like(token_rewards)
    last_gae = torch.zeros(bsz)
    for t in reversed(range(seq_len)):
        next_v = values[:, t + 1] if t + 1 < seq_len else torch.zeros(bsz)
        delta = token_rewards[:, t] + gamma * next_v - values[:, t]
        last_gae = delta + gamma * lam * last_gae
        advantages[:, t] = last_gae
    returns = advantages + values
    return advantages, returns


def evaluate_policy(policy: TinyCausalLM, ref_policy: TinyCausalLM, n_samples: int = 200) -> dict:
    prompts = torch.arange(n_samples) % NUM_PROMPTS
    responses, _ = policy.generate(prompts)
    with torch.no_grad():
        cur_lp, _ = policy.token_logprobs_and_entropy(prompts, responses)
        ref_lp, _ = ref_policy.token_logprobs_and_entropy(prompts, responses)
        kl = (cur_lp - ref_lp).sum(dim=-1).mean().item()
    scores = [oracle_quality_score(int(p), y) for p, y in zip(prompts, responses)]
    return {
        "avg_oracle_score": float(np.mean(scores)),
        "good_rate": float(np.mean([s > 1.5 for s in scores])),
        "kl_to_ref": float(kl),
    }


def run_experiment(seed: int = 42) -> dict:
    torch.manual_seed(seed)
    np.random.seed(seed)

    # 阶段 0：准备 SFT 参考模型 π_ref（冻结）
    ref_policy = TinyCausalLM()
    ref_policy.eval()
    sft_metrics = evaluate_policy(ref_policy, ref_policy)

    # 阶段 1：用 Bradley-Terry 损失训练奖励模型 r_φ(x, y)
    prompts, chosen, rejected = build_preference_dataset(n_pairs=360, seed=seed)
    rm = RewardAndCriticBackbone()
    rm_opt = torch.optim.Adam(rm.parameters(), lr=5e-3)
    for _ in range(120):
        r_w = rm.score_sequence(prompts, chosen)
        r_l = rm.score_sequence(prompts, rejected)
        rm_loss = -F.logsigmoid(r_w - r_l).mean()
        rm_opt.zero_grad()
        rm_loss.backward()
        rm_opt.step()
    rm.eval()
    with torch.no_grad():
        rm_acc = float((rm.score_sequence(prompts, chosen) > rm.score_sequence(prompts, rejected)).float().mean().item())

    # 阶段 2：初始化 Actor ← π_ref，Critic ← RM（工业标准：Critic 继承 RM 语义估值能力）
    actor = copy.deepcopy(ref_policy)
    critic = copy.deepcopy(rm)
    critic.train()
    actor_opt = torch.optim.Adam(actor.parameters(), lr=4e-3)
    critic_opt = torch.optim.Adam(critic.parameters(), lr=4e-3)

    beta_kl = 0.12
    clip_eps = 0.2
    vf_clip = 0.2

    # 阶段 3：Token 级四模型 PPO-RLHF 主训练循环
    for _ in range(95):
        batch_p = torch.randint(0, NUM_PROMPTS, (64,))
        batch_y, old_tok_logp = actor.generate(batch_p)

        with torch.no_grad():
            ref_tok_logp, _ = ref_policy.token_logprobs_and_entropy(batch_p, batch_y)
            old_values = critic.token_values(batch_p, batch_y)
            rm_score = rm.score_sequence(batch_p, batch_y)

            # 构造 Token 级复合奖励：每步施加 -β·KL，末尾叠加 RM 标量分
            tok_kl = old_tok_logp - ref_tok_logp
            token_rewards = -beta_kl * tok_kl
            token_rewards[:, -1] += rm_score

            # 计算 Token 级 GAE 优势并做全局白化标准化
            adv, returns = compute_token_gae(token_rewards, old_values, gamma=1.0, lam=0.95)
            adv = (adv - adv.mean()) / (adv.std() + 1e-8)

        # 多轮 PPO 更新（Clipped Policy Loss + Clipped Value Loss + Entropy）
        for _ in range(3):
            new_tok_logp, entropy = actor.token_logprobs_and_entropy(batch_p, batch_y)
            ratio = torch.exp(new_tok_logp - old_tok_logp)
            surr1 = ratio * adv
            surr2 = torch.clamp(ratio, 1.0 - clip_eps, 1.0 + clip_eps) * adv
            policy_loss = -torch.min(surr1, surr2).mean() - 0.01 * entropy.mean()

            actor_opt.zero_grad()
            policy_loss.backward()
            nn.utils.clip_grad_norm_(actor.parameters(), 1.0)
            actor_opt.step()

            # Clipped Value Loss（防止 Critic 估值剧烈跳变）
            new_values = critic.token_values(batch_p, batch_y)
            v_clipped = old_values + torch.clamp(new_values - old_values, -vf_clip, vf_clip)
            vf_loss1 = (new_values - returns).pow(2)
            vf_loss2 = (v_clipped - returns).pow(2)
            value_loss = 0.5 * torch.max(vf_loss1, vf_loss2).mean()

            critic_opt.zero_grad()
            value_loss.backward()
            nn.utils.clip_grad_norm_(critic.parameters(), 1.0)
            critic_opt.step()

    ppo_metrics = evaluate_policy(actor, ref_policy)
    return {"rm_accuracy": rm_acc, "sft": sft_metrics, "ppo_rlhf": ppo_metrics}


if __name__ == "__main__":
    print("=== 第 9 章：大模型 PPO-RLHF 全链路（RM + Token 级 KL/GAE + Clipped Actor/Critic）===")
    res = run_experiment()
    print(f"Reward Model 偏好判别准确率: {res['rm_accuracy'] * 100:.1f}%")
    print(
        f"SFT 参考模型  -> 质量均分: {res['sft']['avg_oracle_score']:>5.2f} | 高质量率: {res['sft']['good_rate']*100:5.1f}% | KL: {res['sft']['kl_to_ref']:.2f}"
    )
    print(
        f"PPO-RLHF 模型 -> 质量均分: {res['ppo_rlhf']['avg_oracle_score']:>5.2f} | 高质量率: {res['ppo_rlhf']['good_rate']*100:5.1f}% | KL: {res['ppo_rlhf']['kl_to_ref']:.2f}"
    )
