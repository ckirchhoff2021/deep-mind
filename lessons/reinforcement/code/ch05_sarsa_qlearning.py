"""
第 5 章：无模型控制——SARSA（On-Policy）vs Q-Learning（Off-Policy）
经典悬崖漫步（CliffWalking 4x12）对照实验：
- SARSA 用实际下一步采样的动作 A' 更新：Q(S,A) <- Q(S,A) + α [R + γ Q(S',A') - Q(S,A)]
  因为会考虑 ε-Greedy 探索时掉下悬崖的风险，学出远离悬崖的“安全路径”，在线训练回报更高；
- Q-Learning 用贪心最大动作更新：Q(S,A) <- Q(S,A) + α [R + γ max_a Q(S',a) - Q(S,A)]
  直接逼近最优价值 Q*，学出紧贴悬崖的最短路径，但 ε 探索期间更容易失足掉崖。
"""

from __future__ import annotations

import os
import sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common.envs import ACTION_NAMES, CliffWalkingEnv


def epsilon_greedy(Q: np.ndarray, state: int, epsilon: float, rng: np.random.Generator) -> int:
    if rng.random() < epsilon:
        return int(rng.integers(0, Q.shape[1]))
    max_q = np.max(Q[state])
    best = np.flatnonzero(np.isclose(Q[state], max_q))
    return int(rng.choice(best))


def train_sarsa(
    env: CliffWalkingEnv,
    episodes: int = 600,
    alpha: float = 0.5,
    gamma: float = 1.0,
    epsilon: float = 0.1,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray]:
    """同策略 TD 控制：SARSA"""
    rng = np.random.default_rng(seed)
    Q = np.zeros((env.n_states, env.n_actions), dtype=np.float64)
    returns = np.zeros(episodes)

    for ep in range(episodes):
        s = env.reset()
        a = epsilon_greedy(Q, s, epsilon, rng)
        ep_ret = 0.0
        for _ in range(500):
            ns, r, done = env.step(a)
            na = epsilon_greedy(Q, ns, epsilon, rng)
            target = r + (0.0 if done else gamma * Q[ns, na])
            Q[s, a] += alpha * (target - Q[s, a])
            s, a = ns, na
            ep_ret += r
            if done:
                break
        returns[ep] = ep_ret
    return Q, returns


def train_q_learning(
    env: CliffWalkingEnv,
    episodes: int = 600,
    alpha: float = 0.5,
    gamma: float = 1.0,
    epsilon: float = 0.1,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray]:
    """异策略 TD 控制：Q-Learning"""
    rng = np.random.default_rng(seed)
    Q = np.zeros((env.n_states, env.n_actions), dtype=np.float64)
    returns = np.zeros(episodes)

    for ep in range(episodes):
        s = env.reset()
        ep_ret = 0.0
        for _ in range(500):
            a = epsilon_greedy(Q, s, epsilon, rng)
            ns, r, done = env.step(a)
            # 核心区别：目标值取 max_{a'} Q(S', a')，不依赖实际行为策略
            target = r + (0.0 if done else gamma * np.max(Q[ns]))
            Q[s, a] += alpha * (target - Q[s, a])
            s = ns
            ep_ret += r
            if done:
                break
        returns[ep] = ep_ret
    return Q, returns


def trace_greedy_path(env: CliffWalkingEnv, Q: np.ndarray) -> list[tuple[int, int]]:
    """沿贪心策略回放从起点到终点的轨迹。"""
    s = env.reset()
    path = [env.state_to_pos(s)]
    for _ in range(50):
        a = int(np.argmax(Q[s]))
        s, _, done = env.step(a)
        path.append(env.state_to_pos(s))
        if done:
            break
    return path


def render_path(env: CliffWalkingEnv, path: list[tuple[int, int]]) -> str:
    path_set = set(path)
    lines = []
    for r in range(env.rows):
        row = []
        for c in range(env.cols):
            if (r, c) == env.start:
                row.append("S")
            elif (r, c) == env.goal:
                row.append("G")
            elif (r, c) in env.cliff:
                row.append("C")
            elif (r, c) in path_set:
                row.append("*")
            else:
                row.append(".")
        lines.append(" ".join(row))
    return "\n".join(lines)


def run_experiment() -> dict:
    env = CliffWalkingEnv()
    q_sarsa, ret_sarsa = train_sarsa(env, episodes=600, seed=42)
    q_ql, ret_ql = train_q_learning(env, episodes=600, seed=42)

    sarsa_path = trace_greedy_path(env, q_sarsa)
    ql_path = trace_greedy_path(env, q_ql)
    return {
        "env": env,
        "sarsa_online_avg": float(ret_sarsa[-100:].mean()),
        "ql_online_avg": float(ret_ql[-100:].mean()),
        "sarsa_path": sarsa_path,
        "ql_path": ql_path,
        "sarsa_avg_row": float(np.mean([r for r, _ in sarsa_path])),
        "ql_avg_row": float(np.mean([r for r, _ in ql_path])),
    }


if __name__ == "__main__":
    print("=== 第 5 章：悬崖漫步 SARSA vs Q-Learning (ε=0.1, 600 回合) ===")
    res = run_experiment()
    print(f"SARSA      后 100 回合在线平均回报: {res['sarsa_online_avg']:.1f} | 贪心路径步数: {len(res['sarsa_path']) - 1}")
    print(f"Q-Learning 后 100 回合在线平均回报: {res['ql_online_avg']:.1f} | 贪心路径步数: {len(res['ql_path']) - 1}\n")
    print("SARSA 学出的贪心轨迹（主动绕开悬崖走上方安全通道）：")
    print(render_path(res["env"], res["sarsa_path"]))
    print("\nQ-Learning 学出的贪心轨迹（紧贴悬崖边缘的最短最优路径）：")
    print(render_path(res["env"], res["ql_path"]))
