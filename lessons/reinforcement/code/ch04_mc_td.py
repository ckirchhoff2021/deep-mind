"""
第 4 章：无模型预测——蒙特卡洛（MC）与时序差分（TD）
在 Sutton & Barto 经典 5 状态随机游走（Random Walk）环境中对比：
1. Constant-α First-Visit MC：等回合结束用真实回报 G_t 更新（无偏、高方差）
2. TD(0)：每走一步立刻自举更新 V(S_t) <- V(S_t) + α [R_{t+1} + γ V(S_{t+1}) - V(S_t)]（低方差、更快收敛）
3. n-Step TD（n=3）：介于 TD(0) 与 MC 之间的统一视角
"""

from __future__ import annotations

import os
import sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common.envs import RandomWalkEnv


def rmse(v_est: np.ndarray, v_true: np.ndarray) -> float:
    """计算 5 个非终止状态 A..E（索引 1..5）上的均方根误差 RMSE。"""
    return float(np.sqrt(np.mean((v_est[1:6] - v_true[1:6]) ** 2)))


def mc_prediction(n_episodes: int = 100, alpha: float = 0.05, gamma: float = 1.0, seed: int = 0) -> np.ndarray:
    """常量步长首次访问蒙特卡洛（First-Visit MC）。"""
    env = RandomWalkEnv(seed=seed)
    V = np.full(env.n_states, 0.5, dtype=np.float64)
    V[0] = V[6] = 0.0
    errors = np.zeros(n_episodes)

    for ep in range(n_episodes):
        state = env.reset()
        trajectory = []
        done = False
        while not done:
            next_state, reward, done = env.step()
            trajectory.append((state, reward))
            state = next_state

        # 回合结束，从后往前计算真实回报 G_t
        G = 0.0
        first_visit_idx = {}
        for idx, (s, _) in enumerate(trajectory):
            if s not in first_visit_idx:
                first_visit_idx[s] = idx

        for idx in range(len(trajectory) - 1, -1, -1):
            s, r = trajectory[idx]
            G = gamma * G + r
            if first_visit_idx[s] == idx:
                V[s] += alpha * (G - V[s])
        errors[ep] = rmse(V, env.true_values)
    return errors


def td0_prediction(n_episodes: int = 100, alpha: float = 0.1, gamma: float = 1.0, seed: int = 0) -> np.ndarray:
    """单步时序差分 TD(0)：在线自举更新。"""
    env = RandomWalkEnv(seed=seed)
    V = np.full(env.n_states, 0.5, dtype=np.float64)
    V[0] = V[6] = 0.0
    errors = np.zeros(n_episodes)

    for ep in range(n_episodes):
        state = env.reset()
        done = False
        while not done:
            next_state, reward, done = env.step()
            td_target = reward + (0.0 if done else gamma * V[next_state])
            td_error = td_target - V[state]
            V[state] += alpha * td_error
            state = next_state
        errors[ep] = rmse(V, env.true_values)
    return errors


def n_step_td_prediction(
    n_step: int = 3, n_episodes: int = 100, alpha: float = 0.1, gamma: float = 1.0, seed: int = 0
) -> np.ndarray:
    """n-步 TD 预测：利用未来 n 步真实奖励 + 第 n 步状态价值自举。"""
    env = RandomWalkEnv(seed=seed)
    V = np.full(env.n_states, 0.5, dtype=np.float64)
    V[0] = V[6] = 0.0
    errors = np.zeros(n_episodes)

    for ep in range(n_episodes):
        states = [env.reset()]
        rewards = [0.0]
        T = float("inf")
        t = 0

        while True:
            if t < T:
                next_state, reward, done = env.step()
                states.append(next_state)
                rewards.append(reward)
                if done:
                    T = t + 1
            tau = t - n_step + 1
            if tau >= 0:
                upper = int(min(tau + n_step, T))
                G = sum((gamma ** (i - tau - 1)) * rewards[i] for i in range(tau + 1, upper + 1))
                if tau + n_step < T:
                    G += (gamma ** n_step) * V[states[tau + n_step]]
                s_tau = states[tau]
                V[s_tau] += alpha * (G - V[s_tau])
            if tau == T - 1:
                break
            t += 1
        errors[ep] = rmse(V, env.true_values)
    return errors


def run_experiment(n_episodes: int = 100, n_runs: int = 50) -> dict:
    mc_err = np.mean([mc_prediction(n_episodes, alpha=0.04, seed=r) for r in range(n_runs)], axis=0)
    td_err = np.mean([td0_prediction(n_episodes, alpha=0.10, seed=r) for r in range(n_runs)], axis=0)
    n3_err = np.mean([n_step_td_prediction(3, n_episodes, alpha=0.08, seed=r) for r in range(n_runs)], axis=0)
    return {
        "mc_final_rmse": float(mc_err[-1]),
        "td0_final_rmse": float(td_err[-1]),
        "td3_final_rmse": float(n3_err[-1]),
        "mc_ep25_rmse": float(mc_err[24]),
        "td0_ep25_rmse": float(td_err[24]),
    }


if __name__ == "__main__":
    print("=== 第 4 章：5 状态随机游走——MC vs TD(0) vs 3-Step TD (100 回合 x 50 次平均) ===")
    m = run_experiment()
    print(f"第 25 回合 RMSE  -> MC: {m['mc_ep25_rmse']:.4f} | TD(0): {m['td0_ep25_rmse']:.4f}")
    print(
        f"第 100 回合 RMSE -> MC: {m['mc_final_rmse']:.4f} | TD(0): {m['td0_final_rmse']:.4f} | 3-Step TD: {m['td3_final_rmse']:.4f}"
    )
    print("结论：TD 通过每步自举显著降低方差，在有限样本下通常比纯 MC 收敛更快更稳。")
