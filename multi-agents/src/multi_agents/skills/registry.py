"""Multi-source Public Skill Library scanner, previewer, and local skill editor."""

from __future__ import annotations

import re
import shutil
from pathlib import Path
from typing import Any

import yaml

from multi_agents.config import AppSettings
from multi_agents.models import (
    CreateSkillRequest,
    ExternalSource,
    SkillFilePreview,
    SkillInfo,
    utc_now_iso,
)
from multi_agents.persistence.base import SessionStore

IGNORED_DIRS = {".git", "__pycache__", "node_modules", ".pytest_cache", ".venv", ".mypy_cache"}

SKILL_CATEGORY_LABELS: dict[str, str] = {
    "research_writing": "深度调研与技术写作",
    "video_media": "视频与图像创作",
    "audio_speech": "语音识别与合成",
    "ai_data": "模型推理与数据算法",
    "qa_governance": "质量验证与技能治理",
    "docs_showcase": "文档排版与作品展示",
    "custom": "自定义技能",
    "general": "通用技能",
}

_EXACT_SKILL_CATEGORY: dict[str, str] = {
    "cross-verification": "qa_governance",
    "svg-diagram-verification": "qa_governance",
    "skill-creator": "qa_governance",
    "skill-optimizer": "qa_governance",
    "architecture-design-doc": "research_writing",
    "architecture-diagram": "research_writing",
    "tech-report-writing": "research_writing",
    "tech-research-report": "research_writing",
    "zhihu": "research_writing",
    "web-crawler": "research_writing",
    "drama-video-creator": "video_media",
    "poster-video-creator": "video_media",
    "video-generator": "video_media",
    "image-generator": "video_media",
    "picture-book": "video_media",
    "picture-book-creator": "video_media",
    "speech-analyze": "audio_speech",
    "speech-generator": "audio_speech",
    "qwen35-mlx-local": "ai_data",
    "semantic-retrieval": "ai_data",
    "timeseries-forecast": "ai_data",
    "markdown-to-html": "docs_showcase",
    "outputs-dashboard": "docs_showcase",
}


def infer_skill_category(
    skill_id: str, name: str, description: str, raw_meta_category: str | None
) -> tuple[str, str]:
    """Classify a skill into a clean domain taxonomy with Chinese display label."""
    if raw_meta_category:
        norm = raw_meta_category.strip().lower()
        if norm in SKILL_CATEGORY_LABELS and norm != "general":
            return norm, SKILL_CATEGORY_LABELS[norm]
        if norm == "governance":
            return "qa_governance", SKILL_CATEGORY_LABELS["qa_governance"]
        if norm == "productivity":
            return "docs_showcase", SKILL_CATEGORY_LABELS["docs_showcase"]

    leaf = skill_id.split("/")[-1].lower()
    if leaf in _EXACT_SKILL_CATEGORY:
        cat = _EXACT_SKILL_CATEGORY[leaf]
        return cat, SKILL_CATEGORY_LABELS[cat]

    hay = f"{skill_id} {name} {description}".lower()
    if any(k in hay for k in ("verify", "verification", "audit", "qa", "skill-creator", "skill-opt", "评测", "验证")):
        return "qa_governance", SKILL_CATEGORY_LABELS["qa_governance"]
    if any(k in hay for k in ("speech", "audio", "tts", "stt", "语音", "音频", "配音")):
        return "audio_speech", SKILL_CATEGORY_LABELS["audio_speech"]
    if any(k in hay for k in ("video", "image", "picture-book", "poster", "drama", "视频", "图像", "绘本")):
        return "video_media", SKILL_CATEGORY_LABELS["video_media"]
    if any(k in hay for k in ("mlx", "embedding", "semantic", "timeseries", "forecast", "量化", "向量", "时序")):
        return "ai_data", SKILL_CATEGORY_LABELS["ai_data"]
    if any(k in hay for k in ("report", "research", "architecture", "crawler", "zhihu", "调研", "架构", "爬取")):
        return "research_writing", SKILL_CATEGORY_LABELS["research_writing"]
    if any(k in hay for k in ("html", "markdown", "dashboard", "画廊", "排版")):
        return "docs_showcase", SKILL_CATEGORY_LABELS["docs_showcase"]

    return "general", SKILL_CATEGORY_LABELS["general"]
TEXT_EXTENSIONS = {
    ".md",
    ".txt",
    ".py",
    ".sh",
    ".yaml",
    ".yml",
    ".json",
    ".toml",
    ".js",
    ".ts",
    ".css",
    ".html",
    ".sql",
    ".cfg",
    ".ini",
}


def _parse_frontmatter(content: str) -> tuple[dict[str, Any], str]:
    match = re.match(r"^---\s*\n(.*?)\n---\s*\n?(.*)$", content, re.DOTALL)
    if not match:
        return {}, content
    raw_yaml, body = match.group(1), match.group(2)
    try:
        parsed = yaml.safe_load(raw_yaml)
        if isinstance(parsed, dict):
            return parsed, body
    except Exception:
        pass
    return {}, content


def _extract_first_paragraph(body: str) -> str:
    for line in body.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or stripped.startswith("```"):
            continue
        return stripped[:240]
    return ""


def _safe_slug(slug: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_\-]", "-", slug.strip().lower()).strip("-")
    if not cleaned:
        raise ValueError("Invalid skill slug")
    return cleaned


class SkillRegistry:
    """Indexes built-in, research-cli, and user-registered external skill libraries."""

    def __init__(self, settings: AppSettings, store: SessionStore) -> None:
        self.settings = settings
        self.store = store
        self._cache: dict[str, SkillInfo] = {}
        self.ensure_default_sources()
        self.refresh()

    def ensure_default_sources(self) -> None:
        existing_ids = {s.id for s in self.store.list_sources()}
        if "builtin_local" not in existing_ids:
            self.settings.builtin_skills_dir.mkdir(parents=True, exist_ok=True)
            self.store.upsert_source(
                ExternalSource(
                    id="builtin_local",
                    name="本地内置技能库",
                    kind="local",
                    location=str(self.settings.builtin_skills_dir),
                    enabled=True,
                    is_builtin=True,
                    last_synced_at=utc_now_iso(),
                )
            )
        if "research_cli_skills" not in existing_ids and self.settings.research_cli_skills_dir.exists():
            self.store.upsert_source(
                ExternalSource(
                    id="research_cli_skills",
                    name="research-cli 公共技能库",
                    kind="local",
                    location=str(self.settings.research_cli_skills_dir),
                    enabled=True,
                    is_builtin=True,
                    last_synced_at=utc_now_iso(),
                )
            )

    def resolve_source_root(self, source: ExternalSource) -> Path | None:
        if source.kind == "local":
            root = Path(source.location).expanduser()
            return root if root.exists() and root.is_dir() else None
        if source.local_checkout_path:
            root = Path(source.local_checkout_path)
            return root if root.exists() and root.is_dir() else None
        return None

    def refresh(self) -> list[SkillInfo]:
        discovered: dict[str, SkillInfo] = {}
        used_ids: set[str] = set()

        for source in self.store.list_sources():
            if not source.enabled:
                continue
            root = self.resolve_source_root(source)
            if root is None:
                continue
            for skill_md in self._find_skill_md_files(root):
                skill_dir = skill_md.parent
                rel_dir = skill_dir.relative_to(root)
                rel_slug = "/".join(rel_dir.parts) if rel_dir.parts else skill_dir.name
                if rel_slug in ("", "."):
                    rel_slug = skill_dir.name

                skill_id = rel_slug
                if skill_id in used_ids:
                    skill_id = f"{source.id}:{rel_slug}"
                used_ids.add(skill_id)

                content = skill_md.read_text(encoding="utf-8", errors="replace")
                meta, body = _parse_frontmatter(content)
                name = str(meta.get("name") or skill_dir.name)
                description = str(meta.get("description") or _extract_first_paragraph(body))
                raw_cat = str(meta.get("category")) if meta.get("category") else None
                category, category_label = infer_skill_category(skill_id, name, description, raw_cat)
                raw_tags = meta.get("tags") or []
                if isinstance(raw_tags, str):
                    tags = [t.strip() for t in raw_tags.split(",") if t.strip()]
                elif isinstance(raw_tags, list):
                    tags = [str(t).strip() for t in raw_tags if str(t).strip()]
                else:
                    tags = []

                files = self._list_skill_files(skill_dir)
                discovered[skill_id] = SkillInfo(
                    id=skill_id,
                    name=name,
                    description=description,
                    category=category,
                    category_label=category_label,
                    tags=tags,
                    source_id=source.id,
                    source_name=source.name,
                    source_kind=source.kind,
                    skill_dir=str(skill_dir.resolve()),
                    skill_md_path=str(skill_md.resolve()),
                    editable=(source.id == "builtin_local"),
                    files=files,
                    content_preview=content[:800],
                )

        self._cache = discovered
        return list(self._cache.values())

    def _find_skill_md_files(self, root: Path) -> list[Path]:
        results: list[Path] = []
        for path in sorted(root.rglob("SKILL.md")):
            if any(part in IGNORED_DIRS or part.startswith(".venv") for part in path.parts):
                continue
            results.append(path)
        return results

    def _list_skill_files(self, skill_dir: Path) -> list[SkillFilePreview]:
        previews: list[SkillFilePreview] = []
        for path in sorted(skill_dir.rglob("*")):
            if not path.is_file():
                continue
            if any(part in IGNORED_DIRS for part in path.parts):
                continue
            rel = str(path.relative_to(skill_dir))
            previews.append(
                SkillFilePreview(
                    rel_path=rel,
                    size=path.stat().st_size,
                    is_text=path.suffix.lower() in TEXT_EXTENSIONS or path.name == "SKILL.md",
                )
            )
        return previews[:80]

    def list_skills(
        self,
        *,
        query: str | None = None,
        source_id: str | None = None,
        tag: str | None = None,
    ) -> list[SkillInfo]:
        if not self._cache:
            self.refresh()
        items = list(self._cache.values())
        if source_id:
            items = [s for s in items if s.source_id == source_id]
        if tag:
            tag_l = tag.lower()
            items = [s for s in items if any(t.lower() == tag_l for t in s.tags)]
        if query:
            q = query.lower().strip()
            items = [
                s
                for s in items
                if q in s.id.lower()
                or q in s.name.lower()
                or q in s.description.lower()
                or q in s.category.lower()
                or any(q in t.lower() for t in s.tags)
            ]
        return sorted(items, key=lambda s: (0 if s.source_id == "builtin_local" else 1, s.id.lower()))

    def get_skill(self, skill_id: str) -> SkillInfo | None:
        if skill_id in self._cache:
            return self._cache[skill_id]
        # Fallback match by exact name or suffix
        for skill in self._cache.values():
            if skill.name == skill_id or skill.id.endswith(f"/{skill_id}"):
                return skill
        return None

    def read_skill_content(self, skill_id: str, rel_path: str = "SKILL.md") -> str:
        skill = self.get_skill(skill_id)
        if skill is None:
            raise FileNotFoundError(f"Skill '{skill_id}' not found.")
        base = Path(skill.skill_dir).resolve()
        target = (base / rel_path).resolve()
        try:
            target.relative_to(base)
        except ValueError as exc:
            raise PermissionError(f"Blocked path escape outside skill '{skill_id}'") from exc
        if not target.exists() or not target.is_file():
            raise FileNotFoundError(f"File '{rel_path}' not found in skill '{skill_id}'.")
        return target.read_text(encoding="utf-8", errors="replace")

    def create_local_skill(self, req: CreateSkillRequest) -> SkillInfo:
        slug = _safe_slug(req.slug)
        skill_dir = self.settings.builtin_skills_dir / slug
        if skill_dir.exists():
            raise FileExistsError(f"Local skill '{slug}' already exists.")
        skill_dir.mkdir(parents=True, exist_ok=True)
        frontmatter = {
            "name": req.name,
            "description": req.description,
            "category": req.category,
            "tags": req.tags,
        }
        yaml_block = yaml.safe_dump(frontmatter, allow_unicode=True, sort_keys=False).strip()
        full_md = f"---\n{yaml_block}\n---\n\n{req.body.strip()}\n"
        (skill_dir / "SKILL.md").write_text(full_md, encoding="utf-8")
        self.refresh()
        created = self.get_skill(slug)
        assert created is not None
        return created

    def update_local_skill(self, skill_id: str, content: str) -> SkillInfo:
        skill = self.get_skill(skill_id)
        if skill is None:
            raise FileNotFoundError(f"Skill '{skill_id}' not found.")
        if not skill.editable:
            raise PermissionError(f"Skill '{skill_id}' belongs to a read-only external source.")
        Path(skill.skill_md_path).write_text(content, encoding="utf-8")
        self.refresh()
        updated = self.get_skill(skill_id)
        assert updated is not None
        return updated

    def delete_local_skill(self, skill_id: str) -> bool:
        skill = self.get_skill(skill_id)
        if skill is None:
            return False
        if not skill.editable:
            raise PermissionError(f"Skill '{skill_id}' belongs to a read-only external source.")
        shutil.rmtree(Path(skill.skill_dir), ignore_errors=True)
        self.refresh()
        return True

    def resolve_skill_dirs_for_agent(self, skill_ids: list[str]) -> list[str]:
        """Return deduplicated parent directories / skill directories for DeepAgents loading."""
        dirs: list[str] = []
        seen: set[str] = set()
        for sid in skill_ids:
            skill = self.get_skill(sid)
            if skill and skill.skill_dir not in seen:
                seen.add(skill.skill_dir)
                dirs.append(skill.skill_dir)
        return dirs
