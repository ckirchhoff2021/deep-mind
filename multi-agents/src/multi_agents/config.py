"""Application configuration and tiered LLM resolution reusing research-cli."""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_RESEARCH_CLI_ROOT = Path(
    os.getenv("RESEARCH_CLI_ROOT", "/Users/chenxiang/Downloads/Git/research-cli")
)

# Load local .env first, then fallback to research-cli/.env without overriding existing vars
if (PROJECT_ROOT / ".env").exists():
    load_dotenv(PROJECT_ROOT / ".env", override=False)
if (DEFAULT_RESEARCH_CLI_ROOT / ".env").exists():
    load_dotenv(DEFAULT_RESEARCH_CLI_ROOT / ".env", override=False)

KNOWN_MODEL_TIERS = ("brain", "lite", "small", "optimizer", "vision", "local")


@dataclass
class ResolvedModelConfig:
    tier: str
    api_key: str
    base_url: str | None
    model_name: str
    configured: bool = True
    source: str = "env"


@dataclass
class AppSettings:
    project_root: Path = PROJECT_ROOT
    research_cli_root: Path = field(default_factory=lambda: DEFAULT_RESEARCH_CLI_ROOT)
    data_dir: Path = field(default_factory=lambda: Path(os.getenv("MAS_DATA_DIR", str(PROJECT_ROOT / "data"))))
    storage_backend: str = field(default_factory=lambda: os.getenv("MAS_STORAGE_BACKEND", "sqlite").lower())
    default_runtime: str = field(default_factory=lambda: os.getenv("MAS_DEFAULT_RUNTIME", "native_openai"))
    default_max_rounds: int = field(default_factory=lambda: int(os.getenv("MAS_DEFAULT_MAX_ROUNDS", "6")))
    default_max_tool_steps: int = field(default_factory=lambda: int(os.getenv("MAS_DEFAULT_MAX_TOOL_STEPS", "8")))
    default_shell_timeout: int = field(default_factory=lambda: int(os.getenv("MAS_SHELL_TIMEOUT", "45")))
    host: str = field(default_factory=lambda: os.getenv("MAS_HOST", "127.0.0.1"))
    port: int = field(default_factory=lambda: int(os.getenv("MAS_PORT", "8765")))

    def __post_init__(self) -> None:
        self.project_root = Path(self.project_root).resolve()
        self.research_cli_root = Path(self.research_cli_root)
        self.data_dir = Path(self.data_dir).resolve()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.sessions_dir.mkdir(parents=True, exist_ok=True)
        self.external_repos_dir.mkdir(parents=True, exist_ok=True)

    @property
    def builtin_skills_dir(self) -> Path:
        return self.project_root / "skills"

    @property
    def research_cli_skills_dir(self) -> Path:
        return self.research_cli_root / "skills"

    @property
    def default_agents_file(self) -> Path:
        return self.project_root / "configs" / "default_agents.yaml"

    @property
    def default_teams_file(self) -> Path:
        return self.project_root / "configs" / "default_teams.yaml"

    @property
    def sqlite_db_path(self) -> Path:
        return self.data_dir / "multi_agents.db"

    @property
    def checkpoints_db_path(self) -> Path:
        return self.data_dir / "checkpoints.db"

    @property
    def sessions_dir(self) -> Path:
        return self.data_dir / "sessions"

    @property
    def external_repos_dir(self) -> Path:
        return self.data_dir / "external_repos"

    @property
    def web_dir(self) -> Path:
        return self.project_root / "web"

    @property
    def default_python_executable(self) -> str:
        candidates = [
            self.project_root / ".venv" / "bin" / "python",
            self.research_cli_root / ".venv" / "bin" / "python",
        ]
        for candidate in candidates:
            if candidate.exists():
                return str(candidate)
        return sys.executable

    def resolve_model(
        self,
        tier: str = "brain",
        *,
        model_override: str | None = None,
        base_url_override: str | None = None,
        api_key_override: str | None = None,
    ) -> ResolvedModelConfig:
        """Resolve API key, base URL, and model name from env with graceful BRAIN_* fallback."""
        normalized = (tier or "brain").strip().lower()

        if normalized == "local":
            base_url = base_url_override or os.getenv("LOCAL_API_URL", "http://127.0.0.1:8080/v1")
            model_name = model_override or os.getenv("LOCAL_MODEL_NAME", "qwen3.5")
            api_key = api_key_override or os.getenv("LOCAL_API_KEY", "mlx-local")
            return ResolvedModelConfig(
                tier="local",
                api_key=api_key,
                base_url=base_url,
                model_name=model_name,
                configured=bool(base_url and model_name),
                source="local",
            )

        prefix = normalized.upper()
        api_key = api_key_override or os.getenv(f"{prefix}_API_KEY") or os.getenv("BRAIN_API_KEY") or ""
        base_url = base_url_override or os.getenv(f"{prefix}_API_URL") or os.getenv("BRAIN_API_URL")
        model_name = model_override or os.getenv(f"{prefix}_MODEL_NAME") or os.getenv("BRAIN_MODEL_NAME") or ""
        used_direct = bool(os.getenv(f"{prefix}_MODEL_NAME") or os.getenv(f"{prefix}_API_KEY"))
        source = f"{prefix}_*" if used_direct else "BRAIN_* (fallback)"
        return ResolvedModelConfig(
            tier=normalized,
            api_key=api_key,
            base_url=base_url,
            model_name=model_name,
            configured=bool(api_key and model_name),
            source=source,
        )

    def list_model_tiers(self) -> list[dict[str, Any]]:
        """Return safe summary (no secret values) of available model tiers for the Web UI."""
        rows: list[dict[str, Any]] = []
        for tier in KNOWN_MODEL_TIERS:
            cfg = self.resolve_model(tier)
            rows.append(
                {
                    "tier": tier,
                    "model_name": cfg.model_name or "(未配置)",
                    "base_url": cfg.base_url or "",
                    "configured": cfg.configured,
                    "source": cfg.source,
                }
            )
        return rows

    def list_available_python_envs(self) -> list[dict[str, str]]:
        """Discover Python virtual environments from research-cli and local project."""
        envs: list[dict[str, str]] = []
        seen: set[str] = set()
        candidates = [
            ("research-cli 主环境 (.venv)", self.research_cli_root / ".venv" / "bin" / "python"),
            ("research-cli MLX 推理 (.venv-optiq)", self.research_cli_root / ".venv-optiq" / "bin" / "python"),
            ("research-cli 语音识别 (.venv-tts)", self.research_cli_root / ".venv-tts" / "bin" / "python"),
            ("research-cli CosyVoice (.venv-cosyvoice)", self.research_cli_root / ".venv-cosyvoice" / "bin" / "python"),
            ("本仓库环境 (.venv)", self.project_root / ".venv" / "bin" / "python"),
            ("当前进程解释器", Path(sys.executable)),
        ]
        for label, path in candidates:
            path_str = str(path)
            if path.exists() and path_str not in seen:
                seen.add(path_str)
                envs.append({"label": label, "path": path_str})
        return envs
