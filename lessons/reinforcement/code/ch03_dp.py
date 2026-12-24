"""
第 3 章：动态规划（Dynamic Programming）——策略迭代与价值迭代
在已知环境动力学模型 P(s'|s,a) 的 4x4 滑移网格世界中：
1. 实现策略迭代（Policy Iteration）：交替执行策略评估（Policy Evaluation）与策略改进（Policy Improvement）；
2. 实现价值迭代（Value Iteration）：直接应用贝尔曼最优算子；
3. 验证两种方法收敛到完全相同的最优价值函数 V* 与最优策略 π*。
"""

from __future__ import annotations

import os
import sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common.envs import ACTION_NAMES, GridWorldMDP


def q_value_of_state(env: GridWorldMDP, V: np.ndarray, s: int, gamma: float) -> np.ndarray:
    """给定当前 V，计算状态 s 下每个动作的 Q(s, a)。"""
    q_sa = np.zeros(env.n_actions, dtype=np.float64)
    for a in range(env.n_actions):
        q_sa[a] = sum(
            prob * (reward + (0.0 if done else gamma * V[ns]))
            for prob, ns, reward, done in env.P[s][a]
        )
    return q_sa


def policy_evaluation(
    env: GridWorldMDP, policy: np.ndarray, gamma: float = 0.9, tol: float = 1e-8
) -> tuple[np.ndarray, int]:
    """策略评估：给定确定性策略 policy[s]，反复应用贝尔曼期望更新直到收敛。"""
    V = np.zeros(env.n_states, dtype=np.float64)
    sweeps = 0
    while True:
        delta = 0.0
        V_new = V.copy()
        for s in range(env.n_states):
            r, c = env.state_to_pos(s)
            if (r, c) in env.terminals or (r, c) in env.walls:
                continue
            a = int(policy[s])
            v_new = sum(
                prob * (reward + (0.0 if done else gamma * V[ns]))
                for prob, ns, reward, done in env.P[s][a]
            )
            delta = max(delta, abs(v_new - V[s]))
            V_new[s] = v_new
        V = V_new
        sweeps += 1
        if delta < tol:
            return V, sweeps


def policy_iteration(env: GridWorldMDP, gamma: float = 0.9) -> dict:
    """策略迭代（PI）：评估 -> 贪心改进，直至策略不再变化。"""
    policy = np.zeros(env.n_states, dtype=np.int64)
    outer_iters = 0
    total_eval_sweeps = 0

    while True:
        outer_iters += 1
        V, sweeps = policy_evaluation(env, policy, gamma=gamma)
        total_eval_sweeps += sweeps

        policy_stable = True
        for s in range(env.n_states):
            r, c = env.state_to_pos(s)
            if (r, c) in env.terminals or (r, c) in env.walls:
                continue
            old_action = int(policy[s])
            best_action = int(np.argmax(q_value_of_state(env, V, s, gamma)))
            policy[s] = best_action
            if old_action != best_action:
                policy_stable = False

        if policy_stable:
            return {
                "V": V,
                "policy": policy,
                "outer_iters": outer_iters,
                "total_sweeps": total_eval_sweeps,
            }


def value_iteration(env: GridWorldMDP, gamma: float = 0.9, tol: float = 1e-8) -> dict:
    """价值迭代（VI）：直接用贝尔曼最优方程 V(s) <- max_a Σ P(s'|s,a)[r + γ V(s')] 更新。"""
    V = np.zeros(env.n_states, dtype=np.float64)
    sweeps = 0

    while True:
        delta = 0.0
        V_new = V.copy()
        for s in range(env.n_states):
            r, c = env.state_to_pos(s)
            if (r, c) in env.terminals or (r, c) in env.walls:
                continue
            v_new = float(np.max(q_value_of_state(env, V, s, gamma)))
            delta = max(delta, abs(v_new - V[s]))
            V_new[s] = v_new
        V = V_new
        sweeps += 1
        if delta < tol:
            break

    # 从最优价值 V* 中一次性提取最优策略 π*
    policy = np.zeros(env.n_states, dtype=np.int64)
    for s in range(env.n_states):
        r, c = env.state_to_pos(s)
        if (r, c) in env.terminals or (r, c) in env.walls:
            continue
        policy[s] = int(np.argmax(q_value_of_state(env, V, s, gamma)))

    return {"V": V, "policy": policy, "total_sweeps": sweeps}


def format_policy(env: GridWorldMDP, policy: np.ndarray) -> str:
    lines = []
    for r in range(env.rows):
        row_cells = []
        for c in range(env.cols):
            if (r, c) == env.goal:
                row_cells.append(" ★ ")
            elif (r, c) == env.trap:
                row_cells.append(" ✕ ")
            elif (r, c) in env.walls:
                row_cells.append(" ■ ")
            else:
                row_cells.append(f" {ACTION_NAMES[policy[env.pos_to_state(r, c)]]} ")
        lines.append("".join(row_cells))
    return "\n".join(lines)


def run_experiment(gamma: float = 0.9) -> dict:
    env = GridWorldMDP(slip_prob=0.2)
    pi_res = policy_iteration(env, gamma=gamma)
    vi_res = value_iteration(env, gamma=gamma)
    max_v_diff = float(np.max(np.abs(pi_res["V"] - vi_res["V"])))
    same_policy = bool(np.array_equal(pi_res["policy"], vi_res["policy"]))
    return {
        "env": env,
        "pi": pi_res,
        "vi": vi_res,
        "max_v_diff": max_v_diff,
        "same_policy": same_policy,
        "start_value": float(vi_res["V"][env.pos_to_state(*env.start)]),
    }


if __name__ == "__main__":
    print("=== 第 3 章：动态规划（策略迭代 vs 价值迭代, 滑移率=0.2, γ=0.9）===")
    res = run_experiment()
    print(f"策略迭代: 外层策略改进 {res['pi']['outer_iters']} 轮, 累计评估扫描 {res['pi']['total_sweeps']} 次")
    print(f"价值迭代: 贝尔曼最优扫描 {res['vi']['total_sweeps']} 次")
    print(f"两者最优价值最大差异: {res['max_v_diff']:.2e}, 最优策略一致: {res['same_policy']}\n")
    print("最优状态价值 V*(s)：")
    print(np.round(res["vi"]["V"].reshape(4, 4), 3))
    print("\n最优策略 π*(s)（★=终点+1, ✕=陷阱-1, ■=墙壁）：")
    print(format_policy(res["env"], res["vi"]["policy"]))
