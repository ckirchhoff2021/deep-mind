"""
第 1 章：多臂老虎机（Multi-Armed Bandit）
对比四种策略在探索与利用（Exploration vs. Exploitation）上的表现：
1. 纯贪心（Greedy, ε=0）
2. ε-Greedy（ε=0.1）
3. UCB1（Upper Confidence Bound，置信上界）
4. Thompson Sampling（汤普森采样，Beta 后验）
"""

from __future__ import annotations

import os
import sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common.envs import BernoulliBandit


class BanditAgent:
    """多臂老虎机智能体基类：维护每条臂的增量估计 Q(a) 与拉动次数 N(a)。"""

    def __init__(self, k: int, seed: int = 0):
        self.k = k
        self.rng = np.random.default_rng(seed)
        self.counts = np.zeros(k, dtype=np.int64)
        self.q_est = np.zeros(k, dtype=np.float64)
        self.t = 0

    def select_action(self) -> int:
        raise NotImplementedError

    def update(self, action: int, reward: float) -> None:
        """增量更新公式：Q_{n+1} = Q_n + (R_n - Q_n) / n"""
        self.t += 1
        self.counts[action] += 1
        n = self.counts[action]
        self.q_est[action] += (reward - self.q_est[action]) / n


class EpsilonGreedyAgent(BanditAgent):
    """ε-Greedy：以 ε 概率随机探索，以 1-ε 概率选择当前估计值最高的臂。"""

    def __init__(self, k: int, epsilon: float = 0.1, seed: int = 0):
        super().__init__(k, seed)
        self.epsilon = epsilon

    def select_action(self) -> int:
        if self.rng.random() < self.epsilon:
            return int(self.rng.integers(0, self.k))
        # 并列最大时随机打破平局，避免偏向索引 0
        max_q = np.max(self.q_est)
        best_arms = np.flatnonzero(np.isclose(self.q_est, max_q))
        return int(self.rng.choice(best_arms))


class UCB1Agent(BanditAgent):
    """UCB1：Q(a) + c * sqrt(ln(t) / N(a))，对不确定性高的臂给予乐观奖励。"""

    def __init__(self, k: int, c: float = 1.0, seed: int = 0):
        super().__init__(k, seed)
        self.c = c

    def select_action(self) -> int:
        # 优先确保每条臂至少被拉动一次
        unpulled = np.flatnonzero(self.counts == 0)
        if len(unpulled) > 0:
            return int(unpulled[0])
        bonus = self.c * np.sqrt(np.log(self.t) / self.counts)
        return int(np.argmax(self.q_est + bonus))


class ThompsonSamplingAgent(BanditAgent):
    """汤普森采样：为每条伯努利臂维护 Beta(α, β) 后验，每步从后验采样选最大。"""

    def __init__(self, k: int, seed: int = 0):
        super().__init__(k, seed)
        self.alpha = np.ones(k, dtype=np.float64)
        self.beta = np.ones(k, dtype=np.float64)

    def select_action(self) -> int:
        samples = self.rng.beta(self.alpha, self.beta)
        return int(np.argmax(samples))

    def update(self, action: int, reward: float) -> None:
        super().update(action, reward)
        if reward > 0.5:
            self.alpha[action] += 1.0
        else:
            self.beta[action] += 1.0


def run_experiment(n_steps: int = 1000, n_runs: int = 100) -> dict:
    probs = [0.15, 0.25, 0.40, 0.55, 0.72, 0.85, 0.30, 0.60, 0.45, 0.20]
    k = len(probs)
    strategies = {
        "Greedy (ε=0)": lambda s: EpsilonGreedyAgent(k, epsilon=0.0, seed=s),
        "ε-Greedy (ε=0.1)": lambda s: EpsilonGreedyAgent(k, epsilon=0.1, seed=s),
        "UCB1 (c=1.0)": lambda s: UCB1Agent(k, c=1.0, seed=s),
        "Thompson Sampling": lambda s: ThompsonSamplingAgent(k, seed=s),
    }

    results = {}
    for name, factory in strategies.items():
        total_regret = np.zeros(n_steps)
        optimal_hits = np.zeros(n_steps)

        for run in range(n_runs):
            env = BernoulliBandit(probs=probs, seed=1000 + run)
            agent = factory(2000 + run)
            cum_regret = 0.0
            for t in range(n_steps):
                a = agent.select_action()
                r = env.step(a)
                agent.update(a, r)
                cum_regret += env.best_prob - env.probs[a]
                total_regret[t] += cum_regret
                optimal_hits[t] += float(a == env.best_arm)

        results[name] = {
            "final_regret": float(total_regret[-1] / n_runs),
            "final_optimal_rate": float(optimal_hits[-100:].mean() / n_runs),
        }
    return results


if __name__ == "__main__":
    print("=== 第 1 章：10 臂伯努利老虎机策略对比 (1000 步 x 100 次平均) ===")
    metrics = run_experiment()
    print(f"{'策略名称':<22} {'最终累积遗憾 ↓':>14} {'末期最优臂命中率 ↑':>18}")
    print("-" * 58)
    for name, m in metrics.items():
        print(f"{name:<22} {m['final_regret']:>14.2f} {m['final_optimal_rate'] * 100:>17.1f}%")
