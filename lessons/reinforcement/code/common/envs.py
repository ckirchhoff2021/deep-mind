"""
自包含、轻量且教学透明的强化学习实验环境库。

设计目标：
1. 零复杂外部依赖（仅依赖 NumPy），随时随地可直接阅读内部转移物理与奖励逻辑；
2. 覆盖课程全部 10 章：多臂老虎机、网格世界 MDP、随机游走、悬崖漫步、CartPole 倒立摆。
"""

from __future__ import annotations

import math
from typing import Dict, List, Optional, Tuple
import numpy as np


# =============================================================================
# 1. 多臂老虎机环境 (Ch 01)
# =============================================================================
class BernoulliBandit:
    """K 臂伯努利老虎机：每条臂按固定中奖概率 p_k 返回 1 或 0。"""

    def __init__(self, probs: Optional[List[float]] = None, k: int = 10, seed: int = 42):
        self.rng = np.random.default_rng(seed)
        if probs is not None:
            self.probs = np.array(probs, dtype=np.float64)
        else:
            self.probs = self.rng.uniform(0.1, 0.9, size=k)
        self.k = len(self.probs)
        self.best_arm = int(np.argmax(self.probs))
        self.best_prob = float(self.probs[self.best_arm])

    def step(self, action: int) -> float:
        """拉动第 action 条臂，返回伯努利奖励 (0.0 或 1.0)。"""
        return float(self.rng.random() < self.probs[action])


# =============================================================================
# 2. 网格世界 MDP (Ch 02, Ch 03)
# =============================================================================
# 动作编码：0=上, 1=右, 2=下, 3=左
ACTION_NAMES = ["↑", "→", "↓", "←"]
ACTION_DELTAS = [(-1, 0), (0, 1), (1, 0), (0, -1)]


class GridWorldMDP:
    """
    经典 4x4 网格世界（支持随机滑移 slip_prob）。
    同时暴露完整环境动力学 P[s][a] = [(prob, next_s, reward, done), ...]，
    供第 2 章（贝尔曼方程）与第 3 章（动态规划）精确求解，也支持采样交互。
    """

    def __init__(
        self,
        rows: int = 4,
        cols: int = 4,
        walls: Tuple[Tuple[int, int], ...] = ((1, 1),),
        goal: Tuple[int, int] = (0, 3),
        trap: Tuple[int, int] = (1, 3),
        start: Tuple[int, int] = (3, 0),
        step_reward: float = -0.04,
        goal_reward: float = 1.0,
        trap_reward: float = -1.0,
        slip_prob: float = 0.2,
    ):
        self.rows = rows
        self.cols = cols
        self.n_states = rows * cols
        self.n_actions = 4
        self.walls = set(walls)
        self.goal = goal
        self.trap = trap
        self.start = start
        self.step_reward = step_reward
        self.goal_reward = goal_reward
        self.trap_reward = trap_reward
        self.slip_prob = slip_prob

        self.terminals = {goal, trap}
        self.P: Dict[int, Dict[int, List[Tuple[float, int, float, bool]]]] = self._build_transitions()

    def pos_to_state(self, r: int, c: int) -> int:
        return r * self.cols + c

    def state_to_pos(self, s: int) -> Tuple[int, int]:
        return divmod(s, self.cols)

    def _move(self, r: int, c: int, action: int) -> Tuple[int, int]:
        dr, dc = ACTION_DELTAS[action]
        nr, nc = r + dr, c + dc
        if 0 <= nr < self.rows and 0 <= nc < self.cols and (nr, nc) not in self.walls:
            return nr, nc
        return r, c

    def _build_transitions(self) -> Dict[int, Dict[int, List[Tuple[float, int, float, bool]]]]:
        P: Dict[int, Dict[int, List[Tuple[float, int, float, bool]]]] = {}
        for s in range(self.n_states):
            r, c = self.state_to_pos(s)
            P[s] = {}
            for a in range(self.n_actions):
                if (r, c) in self.terminals or (r, c) in self.walls:
                    P[s][a] = [(1.0, s, 0.0, True)]
                    continue

                # 主方向概率 1 - slip_prob，左右垂直方向各滑移 slip_prob / 2
                left_a = (a - 1) % 4
                right_a = (a + 1) % 4
                outcomes = [
                    (1.0 - self.slip_prob, a),
                    (self.slip_prob / 2.0, left_a),
                    (self.slip_prob / 2.0, right_a),
                ]
                merged: Dict[int, Tuple[float, float, bool]] = {}
                for prob, actual_a in outcomes:
                    if prob <= 0.0:
                        continue
                    nr, nc = self._move(r, c, actual_a)
                    ns = self.pos_to_state(nr, nc)
                    if (nr, nc) == self.goal:
                        rew, done = self.goal_reward, True
                    elif (nr, nc) == self.trap:
                        rew, done = self.trap_reward, True
                    else:
                        rew, done = self.step_reward, False
                    if ns in merged:
                        old_p, old_r, old_d = merged[ns]
                        merged[ns] = (old_p + prob, old_r, old_d)
                    else:
                        merged[ns] = (prob, rew, done)

                P[s][a] = [(p, ns, rew, done) for ns, (p, rew, done) in merged.items()]
        return P


# =============================================================================
# 3. 5 状态随机游走环境 (Ch 04: MC vs TD)
# =============================================================================
class RandomWalkEnv:
    """
    Sutton & Barto 经典随机游走（5 个非终止状态 A,B,C,D,E，编号 1..5）：
    [T_left=0] <-> A(1) <-> B(2) <-> C(3) <-> D(4) <-> E(5) <-> [T_right=6, R=+1]
    在等概率左右随机游走策略下，真实状态价值解析解严格为 [1/6, 2/6, 3/6, 4/6, 5/6]。
    """

    def __init__(self, seed: int = 42):
        self.rng = np.random.default_rng(seed)
        self.n_states = 7  # 0 和 6 为终止状态
        self.start_state = 3  # C
        self.state = self.start_state
        self.true_values = np.array([0.0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 0.0], dtype=np.float64)

    def reset(self) -> int:
        self.state = self.start_state
        return self.state

    def step(self) -> Tuple[int, float, bool]:
        """等概率向左 (-1) 或向右 (+1) 移动一步。"""
        move = -1 if self.rng.random() < 0.5 else 1
        self.state += move
        if self.state == 6:
            return self.state, 1.0, True
        if self.state == 0:
            return self.state, 0.0, True
        return self.state, 0.0, False


# =============================================================================
# 4. 悬崖漫步环境 (Ch 05: SARSA vs Q-Learning)
# =============================================================================
class CliffWalkingEnv:
    """
    Sutton & Barto Example 6.6 悬崖漫步（4 行 12 列）：
    - 起点: (3, 0)
    - 终点: (3, 11)
    - 悬崖: (3, 1) ~ (3, 10)，踩入立即得 -100 分并被送回起点（回合不终止，或可选终止）
    - 普通移动: 每步 -1 分
    """

    def __init__(self, rows: int = 4, cols: int = 12):
        self.rows = rows
        self.cols = cols
        self.n_states = rows * cols
        self.n_actions = 4
        self.start = (rows - 1, 0)
        self.goal = (rows - 1, cols - 1)
        self.cliff = {(rows - 1, c) for c in range(1, cols - 1)}
        self.pos = self.start

    def pos_to_state(self, r: int, c: int) -> int:
        return r * self.cols + c

    def state_to_pos(self, s: int) -> Tuple[int, int]:
        return divmod(s, self.cols)

    def reset(self) -> int:
        self.pos = self.start
        return self.pos_to_state(*self.pos)

    def step(self, action: int) -> Tuple[int, float, bool]:
        r, c = self.pos
        dr, dc = ACTION_DELTAS[action]
        nr = min(max(r + dr, 0), self.rows - 1)
        nc = min(max(c + dc, 0), self.cols - 1)

        if (nr, nc) in self.cliff:
            self.pos = self.start
            return self.pos_to_state(*self.pos), -100.0, False

        self.pos = (nr, nc)
        done = self.pos == self.goal
        return self.pos_to_state(*self.pos), -1.0, done


# =============================================================================
# 5. CartPole 倒立摆物理环境 (Ch 06 DQN, Ch 07 PG/A2C, Ch 08 PPO)
# =============================================================================
class CartPoleEnv:
    """
    经典 CartPole-v1 精确物理动力学实现（Barto, Sutton & Anderson, 1983）。
    状态空间 (4 维): [小车位置 x, 小车速度 x_dot, 摆杆角度 theta, 摆杆角速度 theta_dot]
    动作空间 (2 维): 0 = 向左推 (-10N), 1 = 向右推 (+10N)
    奖励：每坚持一个时间步 +1.0，最多 max_steps 步。
    """

    def __init__(self, max_steps: int = 200, seed: int = 42):
        self.gravity = 9.8
        self.masscart = 1.0
        self.masspole = 0.1
        self.total_mass = self.masspole + self.masscart
        self.length = 0.5  # 摆杆半长
        self.polemass_length = self.masspole * self.length
        self.force_mag = 10.0
        self.tau = 0.02  # 欧拉积分步长（秒）

        self.theta_threshold_radians = 12 * 2 * math.pi / 360
        self.x_threshold = 2.4
        self.max_steps = max_steps

        self.state_dim = 4
        self.action_dim = 2
        self.rng = np.random.default_rng(seed)
        self.state = np.zeros(4, dtype=np.float32)
        self.steps = 0

    def reset(self, seed: Optional[int] = None) -> np.ndarray:
        if seed is not None:
            self.rng = np.random.default_rng(seed)
        self.state = self.rng.uniform(-0.05, 0.05, size=4).astype(np.float32)
        self.steps = 0
        return self.state.copy()

    def step(self, action: int) -> Tuple[np.ndarray, float, bool]:
        x, x_dot, theta, theta_dot = [float(v) for v in self.state]
        force = self.force_mag if action == 1 else -self.force_mag
        costheta = math.cos(theta)
        sintheta = math.sin(theta)

        temp = (force + self.polemass_length * theta_dot * theta_dot * sintheta) / self.total_mass
        thetaacc = (self.gravity * sintheta - costheta * temp) / (
            self.length * (4.0 / 3.0 - self.masspole * costheta * costheta / self.total_mass)
        )
        xacc = temp - self.polemass_length * thetaacc * costheta / self.total_mass

        x = x + self.tau * x_dot
        x_dot = x_dot + self.tau * xacc
        theta = theta + self.tau * theta_dot
        theta_dot = theta_dot + self.tau * thetaacc

        self.state = np.array([x, x_dot, theta, theta_dot], dtype=np.float32)
        self.steps += 1

        terminated = (
            x < -self.x_threshold
            or x > self.x_threshold
            or theta < -self.theta_threshold_radians
            or theta > self.theta_threshold_radians
        )
        truncated = self.steps >= self.max_steps
        done = terminated or truncated
        reward = 1.0 if not terminated else 0.0
        return self.state.copy(), reward, done
