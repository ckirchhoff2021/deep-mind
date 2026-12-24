"""Tests for EvolutionaryArchive, EpisodicMemory, and MetaOptimizer."""

from __future__ import annotations

import random
import tempfile
import unittest
from pathlib import Path

from rsi_cli.core.models import EvalSummary, Genome, Lesson
from rsi_cli.engine.meta import MetaOptimizer
from rsi_cli.storage.archive import EvolutionaryArchive
from rsi_cli.storage.memory import EpisodicMemory


class TestArchiveAndMemory(unittest.TestCase):
    def test_archive_lineage_and_pareto(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            archive = EvolutionaryArchive(Path(tmp) / "archive.db")

            g0 = Genome.create("def solve(x): return 0", generation=0, strategy="seed")
            g0.eval_summary = EvalSummary(
                train_score=0.5, val_score=0.5, holdout_score=0.5, avg_latency_ms=10.0, ast_complexity=2, fitness=0.5
            )
            g0.promoted = True
            archive.save(g0)

            g1 = Genome.create("def solve(x): return 1", generation=1, parent_id=g0.genome_id, strategy="algorithmic_refactor")
            g1.eval_summary = EvalSummary(
                train_score=0.9, val_score=0.9, holdout_score=0.9, avg_latency_ms=5.0, ast_complexity=6, fitness=0.89
            )
            g1.promoted = True
            archive.save(g1)

            g2 = Genome.create("def solve(x): return 2", generation=2, parent_id=g1.genome_id, strategy="efficiency_optimize")
            g2.eval_summary = EvalSummary(
                train_score=0.85, val_score=0.85, holdout_score=0.85, avg_latency_ms=20.0, ast_complexity=10, fitness=0.80
            )
            archive.save(g2)

            incumbent = archive.get_incumbent()
            self.assertIsNotNone(incumbent)
            self.assertEqual(incumbent.genome_id, g1.genome_id)

            lineage = archive.get_lineage(g2.genome_id)
            self.assertEqual([g.genome_id for g in lineage], [g0.genome_id, g1.genome_id, g2.genome_id])

            frontier_ids = {g.genome_id for g in archive.get_pareto_frontier()}
            self.assertIn(g1.genome_id, frontier_ids)
            self.assertNotIn(g2.genome_id, frontier_ids)  # Strictly dominated by g1

    def test_memory_and_meta_optimizer(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            memory = EpisodicMemory(Path(tmp) / "memory.db")
            memory.record_lesson(
                Lesson("l1", 1, "algorithmic_refactor", "improved", 0.25, "DP improved holdout")
            )
            self.assertEqual(len(memory.recent_lessons()), 1)

            meta = MetaOptimizer(memory)
            rng = random.Random(7)
            chosen = meta.select_strategy(rng, allow_crossover=True)
            self.assertIn(chosen.name, meta.strategies)

            meta.record_outcome("targeted_bugfix", delta_fitness=-0.05, promoted=False)
            meta.record_outcome("targeted_bugfix", delta_fitness=-0.02, promoted=False)
            meta.record_outcome("targeted_bugfix", delta_fitness=-0.01, promoted=False)
            self.assertIn("Avoid", meta.strategies["targeted_bugfix"].prompt_hint)


if __name__ == "__main__":
    unittest.main()
