"""Dependency injection container wiring storage, sandboxes, skills, runtimes, and orchestrator."""

from __future__ import annotations

from typing import Any

import yaml

from multi_agents.config import AppSettings
from multi_agents.models import AgentProfile, TeamPreset
from multi_agents.orchestrator.engine import DiscussionOrchestrator
from multi_agents.persistence import SessionStore, create_store
from multi_agents.runtimes.base import AgentRuntime
from multi_agents.runtimes.deepagents_runtime import DeepAgentsRuntime
from multi_agents.sandbox.environment import SandboxManager
from multi_agents.skills.external_sources import ExternalSourceManager
from multi_agents.skills.registry import SkillRegistry


class AppContainer:
    """Single cohesive runtime container shared by FastAPI, CLI, and automated tests."""

    def __init__(
        self,
        settings: AppSettings | None = None,
        *,
        store: SessionStore | None = None,
        native_runtime: AgentRuntime | None = None,
        deepagents_runtime: DeepAgentsRuntime | None = None,
    ) -> None:
        self.settings = settings or AppSettings()
        self.store = store or create_store(self.settings)
        self.sandbox_mgr = SandboxManager(
            self.settings.sessions_dir,
            self.settings.default_python_executable,
        )
        self.skill_registry = SkillRegistry(self.settings, self.store)
        self.external_source_mgr = ExternalSourceManager(
            self.settings,
            self.store,
            self.skill_registry,
        )
        self.orchestrator = DiscussionOrchestrator(
            settings=self.settings,
            store=self.store,
            sandbox_mgr=self.sandbox_mgr,
            skill_registry=self.skill_registry,
            external_source_mgr=self.external_source_mgr,
            native_runtime=native_runtime,
            deepagents_runtime=deepagents_runtime,
        )
        self.team_presets: list[TeamPreset] = self._load_team_presets()
        self.seed_default_agents(overwrite=False)

    def _load_team_presets(self) -> list[TeamPreset]:
        path = self.settings.default_teams_file
        if not path.exists():
            return []
        data: dict[str, Any] = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        return [TeamPreset.model_validate(item) for item in data.get("teams", [])]

    def seed_default_agents(self, *, overwrite: bool = False) -> list[AgentProfile]:
        path = self.settings.default_agents_file
        if not path.exists():
            return self.store.list_agents()
        data: dict[str, Any] = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        existing_ids = {a.id for a in self.store.list_agents()}
        seeded: list[AgentProfile] = []
        for raw in data.get("agents", []):
            agent = AgentProfile.model_validate({**raw, "is_builtin": True})
            if overwrite or agent.id not in existing_ids:
                self.store.upsert_agent(agent)
                seeded.append(agent)
        return seeded
