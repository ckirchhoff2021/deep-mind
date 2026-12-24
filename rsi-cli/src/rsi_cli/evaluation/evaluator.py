"""Multi-split evaluator and holdout promotion gatekeeper."""

from __future__ import annotations

from pathlib import Path

from rsi_cli.config import RSIConfig
from rsi_cli.core.exceptions import SandboxTimeoutError
from rsi_cli.core.models import CaseResult, EvalSummary, Genome
from rsi_cli.evaluation.sandbox import SubprocessSandbox
from rsi_cli.safety.guardrails import SafetyGuard


class BenchmarkEvaluator:
    """Evaluates candidate genomes with AST safety audit, sandboxed splits, and fitness scoring."""

    def __init__(self, config: RSIConfig, benchmark_path: Path) -> None:
        self.config = config
        self.benchmark_path = benchmark_path
        self.safety_guard = SafetyGuard(config.safety, entry_function=config.entry_function)
        self.sandbox = SubprocessSandbox(config.safety)

    def evaluate(self, code: str) -> EvalSummary:
        audit = self.safety_guard.audit_code(code)
        if not audit.passed:
            return EvalSummary(
                code_lines=audit.code_lines,
                ast_complexity=audit.ast_complexity,
                safety_passed=False,
                safety_violations=audit.violations,
                error="Blocked by static safety guardrails",
            )

        try:
            raw = self.sandbox.run(
                candidate_code=code,
                benchmark_path=self.benchmark_path,
                entry_function=self.config.entry_function,
            )
        except SandboxTimeoutError as exc:
            return EvalSummary(
                code_lines=audit.code_lines,
                ast_complexity=audit.ast_complexity,
                safety_passed=True,
                error=str(exc),
            )

        if "fatal_error" in raw:
            return EvalSummary(
                code_lines=audit.code_lines,
                ast_complexity=audit.ast_complexity,
                safety_passed=True,
                error=str(raw["fatal_error"]),
            )

        cases = [CaseResult(**c) for c in raw.get("cases", [])]
        if not cases:
            return EvalSummary(
                code_lines=audit.code_lines,
                ast_complexity=audit.ast_complexity,
                safety_passed=True,
                error="Benchmark returned zero cases",
            )

        train_cases = [c for c in cases if c.split == "train"]
        val_cases = [c for c in cases if c.split == "val"]
        holdout_cases = [c for c in cases if c.split == "holdout"]

        def avg_score(group: list[CaseResult]) -> float:
            return sum(c.score for c in group) / len(group) if group else 0.0

        train_score = avg_score(train_cases) if train_cases else avg_score(cases)
        val_score = avg_score(val_cases) if val_cases else train_score
        holdout_score = avg_score(holdout_cases) if holdout_cases else val_score
        pass_rate = sum(1 for c in cases if c.passed) / len(cases)
        avg_latency_ms = sum(c.latency_ms for c in cases) / len(cases)

        # Multi-objective fitness: prioritizes generalization (val/train) with mild latency & complexity regularization.
        # Holdout score is intentionally excluded from search fitness to prevent holdout leakage,
        # and is verified separately by the Holdout Gatekeeper during promotion.
        latency_penalty = min(0.25, (avg_latency_ms / 1000.0) * self.config.selection.latency_penalty_weight)
        complexity_penalty = min(
            0.15, (audit.ast_complexity / 100.0) * self.config.selection.complexity_penalty_weight
        )
        base_score = 0.4 * train_score + 0.6 * val_score
        fitness = round(max(0.0, base_score - latency_penalty - complexity_penalty), 6)

        return EvalSummary(
            train_score=round(train_score, 6),
            val_score=round(val_score, 6),
            holdout_score=round(holdout_score, 6),
            pass_rate=round(pass_rate, 6),
            avg_latency_ms=round(avg_latency_ms, 3),
            code_lines=audit.code_lines,
            ast_complexity=audit.ast_complexity,
            fitness=fitness,
            safety_passed=True,
            cases=cases,
        )

    def should_promote(self, candidate: Genome, incumbent: Genome | None) -> tuple[bool, str]:
        """Holdout Gatekeeper: prevents overfitting/reward-hacking before promoting to incumbent."""
        ev = candidate.eval_summary
        if ev is None or not ev.safety_passed or ev.error:
            return False, "Candidate failed safety or runtime execution"

        if incumbent is None or incumbent.eval_summary is None:
            return True, "Initial baseline promoted as incumbent"

        inc_ev = incumbent.eval_summary
        holdout_delta = ev.holdout_score - inc_ev.holdout_score
        val_delta = ev.val_score - inc_ev.val_score
        min_delta = self.config.selection.min_holdout_delta

        # Reject suspected overfitting if train/val improves sharply while holdout drops
        if holdout_delta < -0.01:
            return (
                False,
                f"Holdout regression detected ({ev.holdout_score:.4f} < {inc_ev.holdout_score:.4f})",
            )

        if holdout_delta >= min_delta:
            return (
                True,
                f"Holdout improved by +{holdout_delta:.4f} (val {val_delta:+.4f})",
            )

        # Allow efficiency promotion when holdout is preserved and latency drops meaningfully
        if (
            abs(holdout_delta) < min_delta
            and ev.val_score >= inc_ev.val_score
            and ev.avg_latency_ms < inc_ev.avg_latency_ms * 0.85
        ):
            return (
                True,
                f"Holdout preserved ({ev.holdout_score:.4f}) with >=15% faster latency",
            )

        return (
            False,
            f"Insufficient holdout gain ({holdout_delta:+.4f} < +{min_delta:.4f})",
        )
