"""Recursive Meta-Optimizer: adapts mutation strategy weights and prompt hints via UCB1."""

from __future__ import annotations

import math
import random

from rsi_cli.core.models import StrategyStats
from rsi_cli.storage.memory import EpisodicMemory

DEFAULT_STRATEGIES: dict[str, str] = {
    "algorithmic_refactor": (
        "Rethink the core algorithm or data structure to eliminate optimality gaps "
        "without overfitting to specific test inputs."
    ),
    "targeted_bugfix": (
        "Fix edge cases, boundary conditions, and runtime errors exposed in train/val traces."
    ),
    "efficiency_optimize": (
        "Reduce asymptotic complexity, redundant allocations, and latency while preserving exactness."
    ),
    "crossover": (
        "Synthesize the strongest algorithmic ideas from two distinct high-performing archive parents."
    ),
}


class MetaOptimizer:
    """Self-improves the search policy itself by tracking which strategies yield real gains."""

    def __init__(self, memory: EpisodicMemory, exploration_weight: float = 1.2) -> None:
        self.memory = memory
        self.exploration_weight = exploration_weight
        self.strategies: dict[str, StrategyStats] = self._load_or_init()

    def _load_or_init(self) -> dict[str, StrategyStats]:
        loaded = self.memory.load_strategies()
        for name, hint in DEFAULT_STRATEGIES.items():
            if name not in loaded:
                stats = StrategyStats(name=name, prompt_hint=hint)
                self.memory.upsert_strategy(stats)
                loaded[name] = stats
        return loaded

    def select_strategy(self, rng: random.Random, allow_crossover: bool = True) -> StrategyStats:
        """Select the next mutation strategy using UCB1 over observed fitness deltas."""
        pool = [
            s
            for name, s in self.strategies.items()
            if allow_crossover or name != "crossover"
        ]
        # Explore untried strategies first
        untried = [s for s in pool if s.attempts == 0]
        if untried:
            return rng.choice(untried)

        total_attempts = sum(s.attempts for s in pool)
        best_score = -1e18
        best_strat = pool[0]
        for strat in pool:
            # Reward combines mean fitness delta and success rate
            exploitation = strat.mean_delta + 0.25 * strat.success_rate
            exploration = self.exploration_weight * math.sqrt(
                math.log(max(2, total_attempts)) / strat.attempts
            )
            ucb = exploitation + exploration + rng.uniform(0.0, 1e-4)
            if ucb > best_score:
                best_score = ucb
                best_strat = strat
        return best_strat

    def record_outcome(
        self,
        strategy_name: str,
        delta_fitness: float,
        promoted: bool,
        safety_blocked: bool = False,
    ) -> None:
        stats = self.strategies.get(strategy_name)
        if stats is None:
            stats = StrategyStats(name=strategy_name, prompt_hint="")
            self.strategies[strategy_name] = stats

        stats.attempts += 1
        if promoted or delta_fitness > 0.001:
            stats.successes += 1
        # Penalize safety violations in bandit score
        effective_delta = -0.15 if safety_blocked else delta_fitness
        stats.total_delta += effective_delta

        # Recursive prompt-hint self-adjustment when a strategy repeatedly underperforms
        if stats.attempts >= 3 and stats.success_rate < 0.2 and "Avoid" not in stats.prompt_hint:
            stats.prompt_hint += (
                " Avoid minor cosmetic edits; make verifiable structural improvements "
                "and strictly comply with static safety guardrails."
            )

        self.memory.upsert_strategy(stats)
