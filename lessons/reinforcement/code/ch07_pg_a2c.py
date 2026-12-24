"""
第 7 章：策略梯度与 Actor-Critic（REINFORCE + Baseline & A2C + GAE）
核心推导与实现：
1. 策略梯度定理：∇_θ J(θ) = E[ Σ_t ∇_θ log π_θ(a_t|s_t) * Ψ_t ]
2. Baseline 降方差：用状态价值 V_φ(s_t) 作为基线，A_t = G_t - V_φ(s_t)，期望无偏但显著降低方差；
3. A2C + GAE(λ)：用时序差分残差 δ_t = r_t + γ V(s_{t+1}) - V(s_t) 指数加权求和，平滑平衡偏差与方差。
"""

from __future__ import annotations

import os
import sys
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.distributions import Categorical

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common.envs import CartPoleEnv


class ActorCriticNet(nn.Module):
    """独立主干的 Actor-Critic 网络：避免 Critic 的大尺度 MSE 梯度干扰 Actor 策略特征。"""

    def __init__(self, state_dim: int, action_dim: int, hidden_dim: int = 64):
        super().__init__()
        self.actor = nn.Sequential(
            nn.Linear(state_dim, hidden_dim),
            nn.Tanh(),
            nn.Linear(hidden_dim, hidden_dim),
            nn.Tanh(),
            nn.Linear(hidden_dim, action_dim),
        )
        self.critic = nn.Sequential(
            nn.Linear(state_dim, hidden_dim),
            nn.Tanh(),
            nn.Linear(hidden_dim, hidden_dim),
            nn.Tanh(),
            nn.Linear(hidden_dim, 1),
        )

    def forward(self, x: torch.Tensor):
        return self.actor(x), self.critic(x).squeeze(-1)


def compute_gae(
    rewards: list[float],
    values: list[float],
    dones: list[bool],
    gamma: float = 0.99,
    lam: float = 0.95,
) -> tuple[torch.Tensor, torch.Tensor]:
    """广义优势估计 GAE(λ)：A_t = δ_t + (γλ) δ_{t+1} + ..."""
    advantages = []
    gae = 0.0
    next_value = 0.0
    for r, v, done in zip(reversed(rewards), reversed(values), reversed(dones)):
        mask = 0.0 if done else 1.0
        delta = r + gamma * next_value * mask - v
        gae = delta + gamma * lam * mask * gae
        advantages.append(gae)
        next_value = v
    advantages.reverse()
    adv_t = torch.tensor(advantages, dtype=torch.float32)
    ret_t = adv_t + torch.tensor(values, dtype=torch.float32)
    return adv_t, ret_t


def train_a2c(
    episodes: int = 360,
    gamma: float = 0.99,
    lam: float = 0.95,
    lr: float = 4e-3,
    entropy_coef: float = 0.01,
    batch_episodes: int = 4,
    seed: int = 42,
) -> dict:
    np.random.seed(seed)
    torch.manual_seed(seed)

    env = CartPoleEnv(max_steps=200, seed=seed)
    model = ActorCriticNet(env.state_dim, env.action_dim)
    optimizer = torch.optim.Adam(model.parameters(), lr=lr)

    returns = []
    batch_logps, batch_vals, batch_ent, batch_adv, batch_ret = [], [], [], [], []

    for ep in range(1, episodes + 1):
        state = env.reset()
        log_probs, entropies, values, rewards, dones = [], [], [], [], []
        done = False

        while not done:
            s_t = torch.tensor(state, dtype=torch.float32)
            logits, value = model(s_t)
            dist = Categorical(logits=logits)
            action = dist.sample()

            next_state, reward, done = env.step(int(action.item()))
            log_probs.append(dist.log_prob(action))
            entropies.append(dist.entropy())
            values.append(value)
            rewards.append(reward)
            dones.append(done)
            state = next_state

        val_detached = [v.item() for v in values]
        advantages, target_returns = compute_gae(rewards, val_detached, dones, gamma, lam)
        batch_logps.extend(log_probs)
        batch_vals.extend(values)
        batch_ent.extend(entropies)
        batch_adv.append(advantages)
        batch_ret.append(target_returns)
        returns.append(sum(rewards))

        if ep % batch_episodes == 0 or ep == episodes:
            adv_all = torch.cat(batch_adv)
            ret_all = torch.cat(batch_ret)
            adv_all = (adv_all - adv_all.mean()) / (adv_all.std() + 1e-8)

            actor_loss = -(torch.stack(batch_logps) * adv_all.detach()).mean()
            critic_loss = F.mse_loss(torch.stack(batch_vals), ret_all)
            entropy_t = torch.stack(batch_ent).mean()
            loss = actor_loss + 0.5 * critic_loss - entropy_coef * entropy_t

            optimizer.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()

            batch_logps, batch_vals, batch_ent, batch_adv, batch_ret = [], [], [], [], []

    return {
        "returns": returns,
        "early_avg": float(np.mean(returns[:20])),
        "final_avg": float(np.mean(returns[-30:])),
        "best_return": float(np.max(returns)),
    }


def run_experiment() -> dict:
    return train_a2c(episodes=360, seed=42)


if __name__ == "__main__":
    print("=== 第 7 章：Actor-Critic (A2C + GAE) 求解 CartPole 倒立摆 (360 回合, CPU) ===")
    res = run_experiment()
    print(f"前期平均回报 (前 20 回合): {res['early_avg']:.1f}")
    print(f"末期平均回报 (后 30 回合): {res['final_avg']:.1f} / 200.0")
    print(f"最高单回合回报: {res['best_return']:.1f}")
