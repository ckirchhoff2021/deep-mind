"""Core immutable domain data structures for Recursive Self-Improvement."""

from __future__ import annotations

import hashlib
import time
from dataclasses import dataclass, field
from typing import Any


def compute_code_hash(code: str) -> str:
    """Return a short deterministic SHA-256 hash of normalized source code."""
    return hashlib.sha256(code.strip().encode("utf-8")).hexdigest()[:12]


@dataclass
class CaseResult:
    """Result of evaluating a single benchmark test case."""

    case_id: str
    split: str  # "train" | "val" | "holdout"
    passed: bool
    score: float
    latency_ms: float
    error: str = ""
    details: dict[str, Any] = field(default_factory=dict)


@dataclass
class EvalSummary:
    """Aggregated evaluation metrics across train, validation, and holdout splits."""

    train_score: float = 0.0
    val_score: float = 0.0
    holdout_score: float = 0.0
    pass_rate: float = 0.0
    avg_latency_ms: float = 0.0
    code_lines: int = 0
    ast_complexity: int = 0
    fitness: float = 0.0
    safety_passed: bool = True
    safety_violations: list[str] = field(default_factory=list)
    cases: list[CaseResult] = field(default_factory=list)
    error: str = ""

    @property
    def failed_cases(self) -> list[CaseResult]:
        return [c for c in self.cases if not c.passed or c.score < 0.999]


@dataclass
class Genome:
    """A versioned, content-addressed candidate in the evolutionary archive."""

    genome_id: str
    parent_id: str | None
    generation: int
    code: str
    strategy: str
    mutation_summary: str
    created_at: float = field(default_factory=time.time)
    eval_summary: EvalSummary | None = None
    promoted: bool = False
    metadata: dict[str, Any] = field(default_factory=dict)

    @classmethod
    def create(
        cls,
        code: str,
        generation: int,
        parent_id: str | None = None,
        strategy: str = "seed",
        mutation_summary: str = "Initial seed implementation",
        metadata: dict[str, Any] | None = None,
    ) -> "Genome":
        code_hash = compute_code_hash(code)
        genome_id = f"g{generation:03d}_{code_hash}"
        return cls(
            genome_id=genome_id,
            parent_id=parent_id,
            generation=generation,
            code=code,
            strategy=strategy,
            mutation_summary=mutation_summary,
            metadata=metadata or {},
        )


@dataclass
class Hypothesis:
    """Structured diagnosis and proposed mutation plan from the Critic."""

    parent_id: str
    root_causes: list[str]
    proposed_strategy: str
    action_plan: str
    expected_gain: str
    risk_level: str = "low"  # "low" | "medium" | "high"


@dataclass
class Lesson:
    """A persistent episodic memory entry capturing what worked or failed."""

    lesson_id: str
    generation: int
    strategy: str
    outcome: str  # "improved" | "regressed" | "neutral" | "safety_blocked"
    delta_fitness: float
    summary: str
    created_at: float = field(default_factory=time.time)


@dataclass
class StrategyStats:
    """Bandit statistics for a mutation strategy used by the Meta-Optimizer."""

    name: str
    attempts: int = 0
    successes: int = 0
    total_delta: float = 0.0
    prompt_hint: str = ""

    @property
    def mean_delta(self) -> float:
        return self.total_delta / self.attempts if self.attempts > 0 else 0.0

    @property
    def success_rate(self) -> float:
        return self.successes / self.attempts if self.attempts > 0 else 0.0
