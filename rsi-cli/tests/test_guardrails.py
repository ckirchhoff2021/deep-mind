"""Tests for static AST safety guardrails and budget tracking."""

from __future__ import annotations

import unittest

from rsi_cli.config import BudgetConfig, SafetyConfig
from rsi_cli.core.exceptions import BudgetExceededError
from rsi_cli.safety.guardrails import BudgetTracker, SafetyGuard


class TestSafetyGuard(unittest.TestCase):
    def setUp(self) -> None:
        self.guard = SafetyGuard(SafetyConfig(), entry_function="solve")

    def test_valid_code_passes(self) -> None:
        code = "def solve(x):\n    return sum(x)\n"
        res = self.guard.audit_code(code)
        self.assertTrue(res.passed, msg=res.violations)
        self.assertEqual(res.violations, [])
        self.assertGreaterEqual(res.code_lines, 2)

    def test_blocks_dangerous_imports_and_calls(self) -> None:
        code = "import os\nimport subprocess\ndef solve(x):\n    return eval('1+1')\n"
        res = self.guard.audit_code(code)
        self.assertFalse(res.passed)
        joined = " ".join(res.violations)
        self.assertIn("os", joined)
        self.assertIn("subprocess", joined)
        self.assertIn("eval", joined)

    def test_blocks_dunder_escape(self) -> None:
        code = "def solve(x):\n    return ().__class__.__base__.__subclasses__()\n"
        res = self.guard.audit_code(code)
        self.assertFalse(res.passed)
        self.assertTrue(any("__subclasses__" in v for v in res.violations))

    def test_requires_entry_function(self) -> None:
        code = "def helper(x):\n    return x\n"
        res = self.guard.audit_code(code)
        self.assertFalse(res.passed)
        self.assertTrue(any("solve" in v for v in res.violations))

    def test_budget_tracker_raises_on_limit(self) -> None:
        tracker = BudgetTracker(BudgetConfig(max_total_evaluations=2, max_llm_calls=5))
        tracker.evaluations_run = 2
        with self.assertRaises(BudgetExceededError):
            tracker.check_budget()


if __name__ == "__main__":
    unittest.main()
