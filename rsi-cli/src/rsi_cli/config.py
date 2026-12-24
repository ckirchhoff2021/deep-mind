"""Configuration schemas and loaders for RSI-CLI."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any


@dataclass
class SafetyConfig:
    """Static analysis, sandboxing, and budget safety settings."""

    blocked_imports: list[str] = field(
        default_factory=lambda: [
            "subprocess",
            "socket",
            "urllib",
            "http",
            "requests",
            "shutil",
            "ctypes",
            "multiprocessing",
            "pty",
            "fcntl",
            "signal",
        ]
    )
    blocked_calls: list[str] = field(
        default_factory=lambda: [
            "eval",
            "exec",
            "compile",
            "__import__",
            "open",
            "input",
            "breakpoint",
        ]
    )
    max_code_bytes: int = 64_000
    sandbox_timeout_sec: float = 5.0
    max_memory_mb: int = 256
    require_human_approval: bool = False
    allow_file_io: bool = False


@dataclass
class BudgetConfig:
    """Execution and cost limits for an RSI run."""

    max_generations: int = 8
    candidates_per_generation: int = 3
    max_total_evaluations: int = 60
    max_llm_calls: int = 80
    max_wall_time_sec: float = 600.0
    stagnation_patience: int = 4


@dataclass
class LLMConfig:
    """LLM backend configuration."""

    provider: str = "mock"  # "mock" | "gemini" | "openai" | "research"
    model: str = "gemini-2.5-pro"
    api_key_env: str = "GEMINI_API_KEY"
    env_file: str = ""
    base_url: str = ""
    temperature: float = 0.4
    timeout_sec: float = 60.0
    stream: bool = False


@dataclass
class SelectionConfig:
    """Evolutionary archive selection and holdout promotion thresholds."""

    exploration_weight: float = 1.2
    elite_ratio: float = 0.5
    min_holdout_delta: float = 0.001
    latency_penalty_weight: float = 0.05
    complexity_penalty_weight: float = 0.02


@dataclass
class RSIConfig:
    """Top-level configuration for a Recursive Self-Improvement project."""

    project_name: str = "rsi-project"
    target_file: str = "target_solver.py"
    benchmark_file: str = "benchmark.py"
    workspace_dir: str = ".rsi_workspace"
    entry_function: str = "solve"
    seed: int = 42
    safety: SafetyConfig = field(default_factory=SafetyConfig)
    budget: BudgetConfig = field(default_factory=BudgetConfig)
    llm: LLMConfig = field(default_factory=LLMConfig)
    selection: SelectionConfig = field(default_factory=SelectionConfig)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(self.to_dict(), indent=2, ensure_ascii=False), encoding="utf-8")

    @classmethod
    def load(cls, path: Path) -> "RSIConfig":
        raw = json.loads(path.read_text(encoding="utf-8"))
        return cls(
            project_name=raw.get("project_name", "rsi-project"),
            target_file=raw.get("target_file", "target_solver.py"),
            benchmark_file=raw.get("benchmark_file", "benchmark.py"),
            workspace_dir=raw.get("workspace_dir", ".rsi_workspace"),
            entry_function=raw.get("entry_function", "solve"),
            seed=raw.get("seed", 42),
            safety=SafetyConfig(**raw.get("safety", {})),
            budget=BudgetConfig(**raw.get("budget", {})),
            llm=LLMConfig(**raw.get("llm", {})),
            selection=SelectionConfig(**raw.get("selection", {})),
        )
