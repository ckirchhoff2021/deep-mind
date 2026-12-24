"""
第 10 章：DPO 与离线偏好优化家族（DPO / cDPO / RPO / SimPO）
在同一偏好数据集与相同参考模型 π_ref 上，横向实现并对比四种现代偏好优化损失：
1. 标准 DPO：-log σ( β(Δlog π_w - Δlog π_l) )
2. cDPO（Conservative DPO，标签平滑）：缓解人类偏好标注噪声
3. RPO / DPO+NLL：在 DPO 上叠加 α * (-log π_θ(y_w|x) / |y_w|)，抑制“概率双降（Likelihood Displacement）”
4. SimPO（无参考模型）：用长度平均对数概率 + 目标边际 γ，彻底省去 π_ref 显存开销！
"""

from __future__ import annotations

import copy
import os
import sys
import numpy as np
import torch
import torch.nn.functional as F

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ch09_llm_ppo_rlhf import (
    TinyCausalLM,
    build_preference_dataset,
    evaluate_policy,
)


def seq_logprob(model: TinyCausalLM, prompts: torch.Tensor, responses: torch.Tensor) -> torch.Tensor:
    """序列总对数概率 log π(y|x) = Σ_t log π(y_t|x, y_{<t})。"""
    tok_lp, _ = model.token_logprobs_and_entropy(prompts, responses)
    return tok_lp.sum(dim=-1)


def train_preference_method(
    method: str,
    ref_policy: TinyCausalLM,
    prompts: torch.Tensor,
    chosen: torch.Tensor,
    rejected: torch.Tensor,
    steps: int = 150,
    beta: float = 0.25,
    lr: float = 4e-3,
) -> dict:
    policy = copy.deepcopy(ref_policy)
    opt = torch.optim.Adam(policy.parameters(), lr=lr)

    # 工程核心技巧：离线预计算参考模型 log π_ref，训练循环内不再前向运行 π_ref！
    with torch.no_grad():
        ref_lp_w = seq_logprob(ref_policy, prompts, chosen)
        ref_lp_l = seq_logprob(ref_policy, prompts, rejected)

    resp_len = float(chosen.size(1))
    last_margin = 0.0
    last_acc = 0.0

    for _ in range(steps):
        pol_lp_w = seq_logprob(policy, prompts, chosen)
        pol_lp_l = seq_logprob(policy, prompts, rejected)

        if method == "SimPO":
            # SimPO：无需 π_ref！使用长度平均对数概率并设置目标边际 margin=0.6
            r_w = beta * (pol_lp_w / resp_len)
            r_l = beta * (pol_lp_l / resp_len)
            logits = (r_w - r_l) - 0.6
            loss = -F.logsigmoid(logits).mean()
        else:
            r_w = beta * (pol_lp_w - ref_lp_w)
            r_l = beta * (pol_lp_l - ref_lp_l)
            logits = r_w - r_l
            if method == "cDPO":
                # Conservative DPO：以 ε=0.1 的标签平滑吸收标注错误噪声
                eps = 0.1
                loss = -((1.0 - eps) * F.logsigmoid(logits) + eps * F.logsigmoid(-logits)).mean()
            elif method == "DPO+NLL":
                # RPO / DPO+NLL：加入正向 NLL 锚定，防止好回复概率随坏回复一同下跌
                dpo_loss = -F.logsigmoid(logits).mean()
                nll_loss = -(pol_lp_w / resp_len).mean()
                loss = dpo_loss + 0.15 * nll_loss
            else:
                # 标准 DPO
                loss = -F.logsigmoid(logits).mean()

        opt.zero_grad()
        loss.backward()
        opt.step()

        last_margin = float((r_w - r_l).mean().item())
        last_acc = float((r_w > r_l).float().mean().item())

    metrics = evaluate_policy(policy, ref_policy)
    metrics["implicit_margin"] = last_margin
    metrics["pair_acc"] = last_acc
    return metrics


def run_experiment(seed: int = 42) -> dict:
    torch.manual_seed(seed)
    np.random.seed(seed)

    ref_policy = TinyCausalLM()
    ref_policy.eval()
    prompts, chosen, rejected = build_preference_dataset(n_pairs=360, seed=seed)

    results = {"SFT": evaluate_policy(ref_policy, ref_policy)}
    for method in ["DPO", "cDPO", "DPO+NLL", "SimPO"]:
        results[method] = train_preference_method(method, ref_policy, prompts, chosen, rejected)
    return results


if __name__ == "__main__":
    print("=== 第 10 章：DPO 与偏好优化家族横向对比（离线预计算 ref_logp, CPU）===")
    res = run_experiment()
    print(f"{'方法':<12} {'真实质量均分 ↑':>14} {'高质量率 ↑':>12} {'与 π_ref KL':>14} {'偏好对准确率':>14}")
    print("-" * 70)
    for name in ["SFT", "DPO", "cDPO", "DPO+NLL", "SimPO"]:
        m = res[name]
        acc_str = f"{m['pair_acc']*100:5.1f}%" if "pair_acc" in m else "   —  "
        print(f"{name:<12} {m['avg_oracle_score']:>14.2f} {m['good_rate']*100:>11.1f}% {m['kl_to_ref']:>14.2f} {acc_str:>14}")
