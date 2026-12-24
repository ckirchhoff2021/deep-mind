"""
第 2 章：马尔可夫决策过程（MDP）与贝尔曼方程
演示：
1. 给定随机策略 π，直接通过线性方程组 (I - γ P^π) V^π = R^π 精确求解贝尔曼期望方程；
2. 通过迭代代入贝尔曼期望方程验证不动点收敛，且与矩阵解析解误差 < 1e-6；
3. 由状态价值 V^π(s) 计算动作价值 Q^π(s, a)，验证 V^π(s) = Σ_a π(a|s) Q^π(s, a)。
"""

from __future__ import annotations

import os
import sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common.envs import GridWorldMDP


def build_policy_matrices(
    env: GridWorldMDP, policy: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """
    将策略 π 折叠进 MDP，构造等效马尔可夫奖励过程（MRP）的转移矩阵 P^π 和期望奖励向量 R^π：
      P^π(s, s') = Σ_a π(a|s) P(s'|s, a)
      R^π(s)     = Σ_a π(a|s) Σ_{s'} P(s'|s, a) R(s, a, s')
    """
    n = env.n_states
    P_pi = np.zeros((n, n), dtype=np.float64)
    R_pi = np.zeros(n, dtype=np.float64)

    for s in range(n):
        r, c = env.state_to_pos(s)
        if (r, c) in env.terminals or (r, c) in env.walls:
            continue
        for a in range(env.n_actions):
            pi_sa = policy[s, a]
            for prob, ns, reward, done in env.P[s][a]:
                R_pi[s] += pi_sa * prob * reward
                if not done:
                    P_pi[s, ns] += pi_sa * prob
    return P_pi, R_pi


def solve_bellman_exact(env: GridWorldMDP, policy: np.ndarray, gamma: float = 0.9) -> np.ndarray:
    """矩阵精确解：V^π = (I - γ P^π)^{-1} R^π"""
    P_pi, R_pi = build_policy_matrices(env, policy)
    I = np.eye(env.n_states)
    return np.linalg.solve(I - gamma * P_pi, R_pi)


def solve_bellman_iterative(
    env: GridWorldMDP, policy: np.ndarray, gamma: float = 0.9, tol: float = 1e-8
) -> tuple[np.ndarray, int]:
    """贝尔曼期望算子反复迭代：V_{k+1}(s) = Σ_a π(a|s) Σ_{s'} P(s'|s,a)[r + γ V_k(s')]"""
    V = np.zeros(env.n_states, dtype=np.float64)
    for it in range(1, 10_000):
        V_new = np.zeros_like(V)
        for s in range(env.n_states):
            r, c = env.state_to_pos(s)
            if (r, c) in env.terminals or (r, c) in env.walls:
                continue
            val = 0.0
            for a in range(env.n_actions):
                for prob, ns, reward, done in env.P[s][a]:
                    val += policy[s, a] * prob * (reward + (0.0 if done else gamma * V[ns]))
            V_new[s] = val
        if np.max(np.abs(V_new - V)) < tol:
            return V_new, it
        V = V_new
    return V, 10_000


def compute_q_from_v(env: GridWorldMDP, V: np.ndarray, gamma: float = 0.9) -> np.ndarray:
    """根据 V(s) 计算动作价值：Q(s, a) = Σ_{s'} P(s'|s, a) [r + γ V(s')]"""
    Q = np.zeros((env.n_states, env.n_actions), dtype=np.float64)
    for s in range(env.n_states):
        r, c = env.state_to_pos(s)
        if (r, c) in env.terminals or (r, c) in env.walls:
            continue
        for a in range(env.n_actions):
            Q[s, a] = sum(
                prob * (reward + (0.0 if done else gamma * V[ns]))
                for prob, ns, reward, done in env.P[s][a]
            )
    return Q


def run_experiment(gamma: float = 0.9) -> dict:
    env = GridWorldMDP(slip_prob=0.2)
    # 均匀随机策略：四个方向各 0.25
    uniform_policy = np.full((env.n_states, env.n_actions), 0.25, dtype=np.float64)

    V_exact = solve_bellman_exact(env, uniform_policy, gamma=gamma)
    V_iter, n_iters = solve_bellman_iterative(env, uniform_policy, gamma=gamma)
    Q_pi = compute_q_from_v(env, V_exact, gamma=gamma)

    # 验证一致性：V^π(s) == Σ_a π(a|s) Q^π(s, a)
    V_from_Q = np.sum(uniform_policy * Q_pi, axis=1)
    max_exact_diff = float(np.max(np.abs(V_exact - V_iter)))
    max_vq_diff = float(np.max(np.abs(V_exact - V_from_Q)))

    return {
        "V_grid": V_exact.reshape(env.rows, env.cols),
        "n_iters": n_iters,
        "max_exact_diff": max_exact_diff,
        "max_vq_diff": max_vq_diff,
    }


if __name__ == "__main__":
    print("=== 第 2 章：4x4 网格世界贝尔曼期望方程求解 (均匀随机策略, γ=0.9) ===")
    res = run_experiment()
    print(f"迭代求解收敛步数: {res['n_iters']}")
    print(f"矩阵解析解 vs 迭代解最大误差: {res['max_exact_diff']:.2e}")
    print(f"V(s) 与 Σ π(a|s)Q(s,a) 一致性误差: {res['max_vq_diff']:.2e}\n")
    print("状态价值函数 V^π(s) 网格视图（(0,3)=终点+1, (1,3)=陷阱-1, (1,1)=墙壁）：")
    print(np.round(res["V_grid"], 3))
