"""End-to-end test for the full Recursive Self-Improvement loop and CLI."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from rsi_cli.cli import main as cli_main
from rsi_cli.config import RSIConfig
from rsi_cli.engine.orchestrator import RSIOrchestrator
from rsi_cli.templates.demo_task import BENCHMARK_TEMPLATE, SEED_SOLVER_TEMPLATE


class TestOrchestratorE2E(unittest.TestCase):
    def test_full_rsi_loop_improves_holdout_to_optimal(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp)
            cfg = RSIConfig(project_name="e2e-test")
            cfg.budget.max_generations = 4
            cfg.budget.candidates_per_generation = 2
            cfg.save(proj / "rsi.config.json")
            (proj / cfg.target_file).write_text(SEED_SOLVER_TEMPLATE, encoding="utf-8")
            (proj / cfg.benchmark_file).write_text(BENCHMARK_TEMPLATE, encoding="utf-8")

            logs: list[str] = []
            orch = RSIOrchestrator(project_dir=proj, config=cfg, logger=logs.append)
            report = orch.run()

            self.assertGreater(report.best_holdout, report.initial_holdout)
            self.assertAlmostEqual(report.best_holdout, 1.0, places=4)
            self.assertGreaterEqual(report.promotions, 2)

            best_file, report_md = orch.export_report(proj / "out")
            self.assertTrue(best_file.exists())
            self.assertTrue(report_md.exists())
            self.assertIn("Winning Lineage", report_md.read_text(encoding="utf-8"))

    def test_cli_init_run_status_lineage_export(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp) / "my_rsi"
            self.assertEqual(cli_main(["init", str(proj), "--provider", "mock"]), 0)
            self.assertEqual(cli_main(["run", str(proj), "-g", "3", "-c", "2"]), 0)
            self.assertEqual(cli_main(["status", str(proj)]), 0)
            self.assertEqual(cli_main(["lineage", str(proj)]), 0)
            self.assertEqual(cli_main(["export", str(proj)]), 0)


if __name__ == "__main__":
    unittest.main()
