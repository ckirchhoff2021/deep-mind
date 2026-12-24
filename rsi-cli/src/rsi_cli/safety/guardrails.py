"""Static AST guardrails, budget tracker, and human-in-the-loop gate."""

from __future__ import annotations

import ast
import time
from dataclasses import dataclass
from typing import Callable

from rsi_cli.config import BudgetConfig, SafetyConfig
from rsi_cli.core.exceptions import BudgetExceededError


@dataclass
class StaticAuditResult:
    """Outcome of AST-based static safety inspection."""

    passed: bool
    violations: list[str]
    ast_complexity: int
    code_lines: int


class SafetyGuard:
    """Enforces static code safety policies and anti-reward-hacking checks."""

    DANGEROUS_ATTRS = frozenset(
        {
            "__subclasses__",
            "__globals__",
            "__builtins__",
            "__import__",
            "__loader__",
            "__spec__",
            "system",
            "popen",
            "remove",
            "unlink",
            "rmdir",
            "rmtree",
        }
    )

    def __init__(self, config: SafetyConfig, entry_function: str = "solve") -> None:
        self.config = config
        self.entry_function = entry_function

    def audit_code(self, code: str) -> StaticAuditResult:
        violations: list[str] = []
        encoded = code.encode("utf-8")
        if len(encoded) > self.config.max_code_bytes:
            violations.append(
                f"Code size {len(encoded)} bytes exceeds limit {self.config.max_code_bytes}"
            )

        try:
            tree = ast.parse(code)
        except SyntaxError as exc:
            return StaticAuditResult(
                passed=False,
                violations=[f"SyntaxError at line {exc.lineno}: {exc.msg}"],
                ast_complexity=0,
                code_lines=len(code.splitlines()),
            )

        blocked_imports = set(self.config.blocked_imports)
        blocked_calls = set(self.config.blocked_calls)
        if self.config.allow_file_io:
            blocked_calls.discard("open")

        has_entry = False
        complexity = 0

        for node in ast.walk(tree):
            if isinstance(
                node,
                (
                    ast.If,
                    ast.For,
                    ast.AsyncFor,
                    ast.While,
                    ast.Try,
                    ast.With,
                    ast.BoolOp,
                    ast.IfExp,
                    ast.comprehension,
                ),
            ):
                complexity += 1

            if isinstance(node, ast.FunctionDef) and node.name == self.entry_function:
                has_entry = True

            elif isinstance(node, ast.Import):
                for alias in node.names:
                    root_mod = alias.name.split(".")[0]
                    if root_mod in blocked_imports or root_mod == "os":
                        violations.append(f"Blocked import: '{alias.name}'")

            elif isinstance(node, ast.ImportFrom):
                if node.module:
                    root_mod = node.module.split(".")[0]
                    if root_mod in blocked_imports or root_mod == "os":
                        violations.append(f"Blocked import from: '{node.module}'")

            elif isinstance(node, ast.Call):
                if isinstance(node.func, ast.Name) and node.func.id in blocked_calls:
                    violations.append(f"Blocked builtin call: '{node.func.id}()'")
                elif isinstance(node.func, ast.Attribute):
                    if node.func.attr in self.DANGEROUS_ATTRS:
                        violations.append(f"Blocked attribute call: '.{node.func.attr}()'")

            elif isinstance(node, ast.Attribute):
                if node.attr in self.DANGEROUS_ATTRS:
                    violations.append(f"Blocked dunder/system attribute access: '.{node.attr}'")

        if not has_entry:
            violations.append(f"Missing required entry function: 'def {self.entry_function}(...)'")

        # Deduplicate while preserving order
        deduped = list(dict.fromkeys(violations))
        return StaticAuditResult(
            passed=len(deduped) == 0,
            violations=deduped,
            ast_complexity=complexity,
            code_lines=len([ln for ln in code.splitlines() if ln.strip()]),
        )


class BudgetTracker:
    """Tracks generation, evaluation, LLM call, and wall-clock budgets."""

    def __init__(self, config: BudgetConfig) -> None:
        self.config = config
        self.start_time = time.monotonic()
        self.generations_run = 0
        self.evaluations_run = 0
        self.llm_calls = 0
        self.stagnant_generations = 0

    @property
    def elapsed_sec(self) -> float:
        return time.monotonic() - self.start_time

    def check_budget(self) -> None:
        if self.evaluations_run >= self.config.max_total_evaluations:
            raise BudgetExceededError(
                f"Reached max_total_evaluations ({self.config.max_total_evaluations})"
            )
        if self.llm_calls >= self.config.max_llm_calls:
            raise BudgetExceededError(f"Reached max_llm_calls ({self.config.max_llm_calls})")
        if self.elapsed_sec >= self.config.max_wall_time_sec:
            raise BudgetExceededError(
                f"Reached max_wall_time_sec ({self.config.max_wall_time_sec:.1f}s)"
            )

    def should_stop_stagnation(self) -> bool:
        return self.stagnant_generations >= self.config.stagnation_patience


def default_hitl_gate(genome_id: str, summary: str, diff_preview: str) -> bool:
    """Interactive CLI confirmation hook when require_human_approval=True."""
    print(f"\n[HITL Approval Required] Candidate {genome_id}")
    print(f"Summary: {summary}")
    if diff_preview:
        print(diff_preview[:800])
    ans = input("Approve promotion to incumbent? [y/N]: ").strip().lower()
    return ans in {"y", "yes"}


ApprovalHook = Callable[[str, str, str], bool]
