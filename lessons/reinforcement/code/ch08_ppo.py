"""
第 8 章：近端策略优化（PPO-Clip）
核心机制：
1. 重要性采样比率 r_t(θ) = π_θ(a_t|s_t) / π_{θ_old}(a_t|s_t) = exp(log π_θ - log π_old)；
2. 截断代理目标函数：
   L^{CLIP}(θ) = E[ min( r_t(θ) * A_t, clip(r_t(θ), 1-ε, 1+ε) * A_t ) ]
   当 A_t > 0 时限制 r_t 不超过 1+ε；当 A_t < 0 时限制 r_t 不低于 1-ε，防止单次更新步长过大导致策略崩塌；
3. 同一批采样数据可安全复用 K=4 个 Epoch 的小批量梯度更新，样本效率远高于朴素 A2C。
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


class PPOActorCritic(nn.Module):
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

    def get_dist_and_value(self, states: torch.Tensor):
        return Categorical(logits=self.actor(states)), self.critic(states).squeeze(-1)


def train_ppo(
    total_updates: int = 35,
    rollout_steps: int = 512,
    ppo_epochs: int = 4,
    minibatch_size: int = 64,
    gamma: float = 0.99,
    gae_lambda: float = 0.95,
    clip_eps: float = 0.2,
    lr: float = 2.5e-3,
    seed: int = 42,
) -> dict:
    np.random.seed(seed)
    torch.manual_seed(seed)

    env = CartPoleEnv(max_steps=200, seed=seed)
    model = PPOActorCritic(env.state_dim, env.action_dim)
    optimizer = torch.optim.Adam(model.parameters(), lr=lr)

    episode_returns = []
    state = env.reset()
    ep_ret = 0.0

    for _ in range(total_updates):
        # 1. 使用旧策略 π_old 收集固定长度 rollout_steps 的交互数据
        states, actions, old_logps, rewards, dones, values = [], [], [], [], [], []
        for _ in range(rollout_steps):
            s_t = torch.tensor(state, dtype=torch.float32)
            with torch.no_grad():
                dist, val = model.get_dist_and_value(s_t)
                action = dist.sample()
                logp = dist.log_prob(action)

            next_state, reward, done = env.step(int(action.item()))
            states.append(state)
            actions.append(int(action.item()))
            old_logps.append(float(logp.item()))
            rewards.append(reward)
            dones.append(done)
            values.append(float(val.item()))

            ep_ret += reward
            state = next_state
            if done:
                episode_returns.append(ep_ret)
                ep_ret = 0.0
                state = env.reset()

        # 2. 用末尾状态的 bootstrap 价值计算 GAE 优势与回报目标
        with torch.no_grad():
            _, last_val = model.get_dist_and_value(torch.tensor(state, dtype=torch.float32))
            next_val = float(last_val.item())

        advantages = np.zeros(rollout_steps, dtype=np.float32)
        gae = 0.0
        for t in reversed(range(rollout_steps)):
            mask = 0.0 if dones[t] else 1.0
            delta = rewards[t] + gamma * next_val * mask - values[t]
            gae = delta + gamma * gae_lambda * mask * gae
            advantages[t] = gae
            next_val = values[t]

        returns = advantages + np.array(values, dtype=np.float32)
        advantages = (advantages - advantages.mean()) / (advantages.std() + 1e-8)

        b_states = torch.tensor(np.array(states), dtype=torch.float32)
        b_actions = torch.tensor(actions, dtype=torch.int64)
        b_old_logps = torch.tensor(old_logps, dtype=torch.float32)
        b_adv = torch.tensor(advantages, dtype=torch.float32)
        b_ret = torch.tensor(returns, dtype=torch.float32)

        # 3. 多轮 Mini-batch PPO-Clip 更新
        indices = np.arange(rollout_steps)
        for _ in range(ppo_epochs):
            np.random.shuffle(indices)
            for start in range(0, rollout_steps, minibatch_size):
                mb = indices[start : start + minibatch_size]
                dist, new_vals = model.get_dist_and_value(b_states[mb])
                new_logps = dist.log_prob(b_actions[mb])
                entropy = dist.entropy().mean()

                ratio = torch.exp(new_logps - b_old_logps[mb])
                surr1 = ratio * b_adv[mb]
                surr2 = torch.clamp(ratio, 1.0 - clip_eps, 1.0 + clip_eps) * b_adv[mb]
                policy_loss = -torch.min(surr1, surr2).mean()
                value_loss = F.mse_loss(new_vals, b_ret[mb])

                loss = policy_loss + 0.5 * value_loss - 0.01 * entropy
                optimizer.zero_grad()
                loss.backward()
                nn.utils.clip_grad_norm_(model.parameters(), 0.5)
                optimizer.step()

    return {
        "returns": episode_returns,
        "early_avg": float(np.mean(episode_returns[:15])),
        "final_avg": float(np.mean(episode_returns[-15:])),
        "best_return": float(np.max(episode_returns)),
    }


def run_experiment() -> dict:
    return train_ppo(total_updates=35, seed=42)


if __name__ == "__main__":
    print("=== 第 8 章：PPO-Clip 求解 CartPole 倒立摆 (35 次 Rollout 更新, CPU) ===")
    res = run_experiment()
    print(f"前期平均回报 (前 15 回合): {res['early_avg']:.1f}")
    print(f"末期平均回报 (后 15 回合): {res['final_avg']:.1f} / 200.0")
    print(f"最高单回合回报: {res['best_return']:.1f}")
