"""Unified single-file Capabilities Catalog (configs/capabilities_catalog.yaml) for easy lookup & role assembly."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from multi_agents.config import AppSettings
from multi_agents.knowledge.manager import KnowledgeBaseManager
from multi_agents.models import utc_now_iso
from multi_agents.skills.external_sources import ExternalSourceManager
from multi_agents.skills.registry import SkillRegistry
from multi_agents.skills.tool_loader import BUILTIN_TOOL_METADATA


class CapabilitiesCatalogManager:
    """Maintains a single human-readable YAML manifest of all skills, tools, and knowledge bases."""

    def __init__(
        self,
        settings: AppSettings,
        skill_registry: SkillRegistry,
        external_source_mgr: ExternalSourceManager,
        kb_manager: KnowledgeBaseManager,
    ) -> None:
        self.settings = settings
        self.skill_registry = skill_registry
        self.external_source_mgr = external_source_mgr
        self.kb_manager = kb_manager

    @property
    def catalog_path(self) -> Path:
        return self.settings.capabilities_catalog_file

    def build_catalog(self) -> dict[str, Any]:
        skills = self.skill_registry.list_skills()
        ext_tools = self.external_source_mgr.list_external_tools()
        kbs = self.kb_manager.list_kbs()

        return {
            "generated_at": utc_now_iso(),
            "usage_hint": (
                "本文件由系统自动维护，汇总全部可用的公共技能、内置/外部工具与外接知识库。"
                "编写自定义角色 YAML（如 --roles-file）时可直接复制下面的 skill id / tool name / kb id 进行组装。"
            ),
            "summary": {
                "skills_count": len(skills),
                "builtin_tools_count": len(BUILTIN_TOOL_METADATA),
                "external_tools_count": len(ext_tools),
                "knowledge_bases_count": len(kbs),
            },
            "skills": [
                {
                    "id": s.id,
                    "name": s.name,
                    "source": s.source_name,
                    "category": s.category,
                    "category_label": s.category_label,
                    "tags": s.tags,
                    "description": s.description,
                }
                for s in skills
            ],
            "builtin_tools": BUILTIN_TOOL_METADATA,
            "external_tools": [
                {
                    "id": t.id,
                    "name": t.name,
                    "source": t.source_name,
                    "status": t.status,
                    "description": t.description,
                }
                for t in ext_tools
            ],
            "knowledge_bases": [
                {
                    "id": kb.id,
                    "name": kb.name,
                    "location": kb.location,
                    "enabled": kb.enabled,
                    "doc_count": kb.doc_count,
                    "description": kb.description,
                }
                for kb in kbs
            ],
        }

    def sync_file(self) -> dict[str, Any]:
        data = self.build_catalog()
        # Only rewrite disk file when content (excluding generated_at) actually changes
        if self.catalog_path.exists():
            try:
                existing = yaml.safe_load(self.catalog_path.read_text(encoding="utf-8")) or {}
                if isinstance(existing, dict):
                    old_cmp = {k: v for k, v in existing.items() if k != "generated_at"}
                    new_cmp = {k: v for k, v in data.items() if k != "generated_at"}
                    if old_cmp == new_cmp:
                        return existing
            except Exception:
                pass
        self.catalog_path.parent.mkdir(parents=True, exist_ok=True)
        rendered = yaml.safe_dump(data, allow_unicode=True, sort_keys=False, width=120)
        self.catalog_path.write_text(rendered, encoding="utf-8")
        return data
