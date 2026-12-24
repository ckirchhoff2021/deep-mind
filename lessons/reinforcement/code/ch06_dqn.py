"""
第 6 章：深度 Q 网络（DQN & Double DQN）
核心机制：
1. 函数近似：用神经网络 Q_θ(s, a) 替代有限表格，处理连续状态空间 CartPole；
2. 经验回放（Experience Replay）：打破轨迹样本的时序相关性，提高样本利用率；
3. 目标网络（Target Network）：冻结目标值参数 θ^-，缓解自举带来的移动目标震荡；
4. Double DQN：用在线网络选动作 argmax_a Q_θ(s', a)，用目标网络估值 Q_{θ^-}(s', a*)，抑制 Q 值过估计。
"""

from __future__ import annotations

import os
import random
import sys
from collections import deque
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common.envs import CartPoleEnv


class QNetwork(nn.Module):
    def __init__(self, state_dim: int, action_dim: int, hidden_dim: int = 64):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(state_dim, hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, action_dim),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


class ReplayBuffer:
    """固定容量环形经验回放缓冲区。"""

    def __init__(self, capacity: int = 10_000):
        self.buffer: deque = deque(maxlen=capacity)

    def push(self, s, a: int, r: float, ns, done: bool) -> None:
        self.buffer.append((s, a, r, ns, float(done)))

    def sample(self, batch_size: int):
        batch = random.sample(self.buffer, batch_size)
        s, a, r, ns, d = zip(*batch)
        return (
            torch.tensor(np.array(s), dtype=torch.float32),
            torch.tensor(a, dtype=torch.int64).unsqueeze(1),
            torch.tensor(r, dtype=torch.float32).unsqueeze(1),
            torch.tensor(np.array(ns), dtype=torch.float32),
            torch.tensor(d, dtype=torch.float32).unsqueeze(1),
        )

    def __len__(self) -> int:
        return len(self.buffer)


def train_dqn(
    episodes: int = 220,
    gamma: float = 0.99,
    lr: float = 1e-3,
    batch_size: int = 64,
    target_update_steps: int = 100,
    double_dqn: bool = True,
    seed: int = 42,
) -> dict:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)

    env = CartPoleEnv(max_steps=200, seed=seed)
    online_net = QNetwork(env.state_dim, env.action_dim)
    target_net = QNetwork(env.state_dim, env.action_dim)
    target_net.load_state_dict(online_net.state_dict())
    target_net.eval()

    optimizer = torch.optim.Adam(online_net.parameters(), lr=lr)
    buffer = ReplayBuffer(capacity=10_000)

    returns = []
    total_steps = 0

    for ep in range(episodes):
        state = env.reset()
        ep_return = 0.0
        # ε 从 1.0 线性/指数衰减至 0.05
        epsilon = max(0.05, 1.0 - ep / (episodes * 0.55))

        while True:
            if random.random() < epsilon:
                action = random.randrange(env.action_dim)
            else:
                with torch.no_grad():
                    q_vals = online_net(torch.tensor(state, dtype=torch.float32).unsqueeze(0))
                    action = int(q_vals.argmax(dim=1).item())

            next_state, reward, done = env.step(action)
            buffer.push(state, action, reward, next_state, done)
            state = next_state
            ep_return += reward
            total_steps += 1

            if len(buffer) >= batch_size:
                bs, ba, br, bns, bd = buffer.sample(batch_size)
                q_pred = online_net(bs).gather(1, ba)

                with torch.no_grad():
                    if double_dqn:
                        # Double DQN：在线网络选动作，目标网络评估价值
                        best_actions = online_net(bns).argmax(dim=1, keepdim=True)
                        next_q = target_net(bns).gather(1, best_actions)
                    else:
                        next_q = target_net(bns).max(dim=1, keepdim=True).values
                    q_target = br + gamma * (1.0 - bd) * next_q

                loss = F.smooth_l1_loss(q_pred, q_target)
                optimizer.zero_grad()
                loss.backward()
                nn.utils.clip_grad_norm_(online_net.parameters(), 10.0)
                optimizer.step()

            if total_steps % target_update_steps == 0:
                target_net.load_state_dict(online_net.state_dict())

            if done:
                break
        returns.append(ep_return)

    return {
        "returns": returns,
        "early_avg": float(np.mean(returns[:20])),
        "final_avg": float(np.mean(returns[-30:])),
        "best_return": float(np.max(returns)),
    }


def run_experiment() -> dict:
    return train_dqn(episodes=220, double_dqn=True, seed=42)


if __name__ == "__main__":
    print("=== 第 6 章：Double DQN 求解 CartPole 倒立摆 (220 回合, CPU) ===")
    res = run_experiment()
    print(f"前期平均回报 (前 20 回合): {res['early_avg']:.1f}")
    print(f"末期平均回报 (后 30 回合): {res['final_avg']:.1f} / 200.0")
    print(f"最高单回合回报: {res['best_return']:.1f}")
