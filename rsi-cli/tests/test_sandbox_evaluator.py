"""Tests for SubprocessSandbox and BenchmarkEvaluator holdout gating."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from rsi_cli.config import RSIConfig
from rsi_cli.core.models import EvalSummary, Genome
from rsi_cli.evaluation.evaluator import BenchmarkEvaluator
from rsi_cli.templates.demo_task import BENCHMARK_TEMPLATE, SEED_SOLVER_TEMPLATE


class TestSandboxEvaluator(unittest.TestCase):
    def test_evaluates_seed_and_enforces_timeout(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bench_path = Path(tmp) / "benchmark.py"
            bench_path.write_text(BENCHMARK_TEMPLATE, encoding="utf-8")

            cfg = RSIConfig()
            cfg.safety.sandbox_timeout_sec = 1.0
            evaluator = BenchmarkEvaluator(cfg, bench_path)

            ev = evaluator.evaluate(SEED_SOLVER_TEMPLATE)
            self.assertTrue(ev.safety_passed)
            self.assertEqual(ev.error, "")
            self.assertGreater(ev.holdout_score, 0.0)
            self.assertLess(ev.holdout_score, 1.0)

            # Infinite loop must be killed cleanly by sandbox timeout
            infinite_code = "def solve(problem):\n    while True:\n        pass\n"
            ev_timeout = evaluator.evaluate(infinite_code)
            self.assertIn("timed out", ev_timeout.error.lower())

    def test_holdout_gatekeeper_blocks_overfitting(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bench_path = Path(tmp) / "benchmark.py"
            bench_path.write_text(BENCHMARK_TEMPLATE, encoding="utf-8")
            evaluator = BenchmarkEvaluator(RSIConfig(), bench_path)

            inc = Genome.create("def solve(p): return []", generation=0)
            inc.eval_summary = EvalSummary(train_score=0.7, val_score=0.7, holdout_score=0.75, fitness=0.7)

            overfit = Genome.create("def solve(p): return ['a']", generation=1)
            overfit.eval_summary = EvalSummary(train_score=0.99, val_score=0.95, holdout_score=0.60, fitness=0.96)

            ok, reason = evaluator.should_promote(overfit, inc)
            self.assertFalse(ok)
            self.assertIn("regression", reason.lower())


if __name__ == "__main__":
    unittest.main()
