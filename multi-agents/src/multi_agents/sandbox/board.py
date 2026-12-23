"""Shared Blackboard & Controlled Artifact Exchange for Cross-Agent Reproduction."""

from __future__ import annotations

import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from multi_agents.sandbox.environment import AgentSandbox


def _safe_name(name: str, default_ext: str = ".md") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_\-\u4e00-\u9fff\.]", "_", (name or "").strip())
    cleaned = cleaned.lstrip(".")
    if not cleaned:
        cleaned = f"note_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}"
    if default_ext and "." not in cleaned:
        cleaned += default_ext
    return cleaned


class SharedBoard:
    """Session-scoped shared notes and reproducible artifacts directory."""

    def __init__(self, session_dir: Path) -> None:
        self.board_dir = Path(session_dir) / "shared_board"
        self.notes_dir = self.board_dir / "notes"
        self.artifacts_dir = self.board_dir / "artifacts"
        self.manifest_path = self.board_dir / "manifest.json"
        self.notes_dir.mkdir(parents=True, exist_ok=True)
        self.artifacts_dir.mkdir(parents=True, exist_ok=True)

    def _load_manifest(self) -> dict[str, Any]:
        if not self.manifest_path.exists():
            return {"notes": {}, "artifacts": {}}
        return json.loads(self.manifest_path.read_text(encoding="utf-8"))

    def _save_manifest(self, data: dict[str, Any]) -> None:
        self.manifest_path.write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    def write_note(self, note_key: str, content: str, author: str) -> str:
        filename = _safe_name(note_key, default_ext=".md")
        target = self.notes_dir / filename
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        header = f"<!-- author: {author} | updated_at: {now} -->\n\n"
        target.write_text(header + content, encoding="utf-8")

        manifest = self._load_manifest()
        manifest.setdefault("notes", {})[filename] = {
            "name": filename,
            "author": author,
            "updated_at": now,
            "size": target.stat().st_size,
        }
        self._save_manifest(manifest)
        return filename

    def read_note(self, note_key: str) -> str:
        filename = _safe_name(note_key, default_ext=".md")
        target = self.notes_dir / filename
        if not target.exists():
            # Also check exact match without forcing .md
            alt = self.notes_dir / _safe_name(note_key, default_ext="")
            if alt.exists():
                target = alt
            else:
                raise FileNotFoundError(f"Shared board note '{filename}' does not exist.")
        return target.read_text(encoding="utf-8", errors="replace")

    def publish_artifact(
        self,
        sandbox: AgentSandbox,
        src_rel_path: str,
        artifact_name: str | None = None,
        author: str | None = None,
    ) -> dict[str, Any]:
        src = sandbox.resolve_path(src_rel_path)
        if not src.exists() or not src.is_file():
            raise FileNotFoundError(f"Source file not found in sandbox: {src_rel_path}")
        safe_artifact = _safe_name(artifact_name or src.name, default_ext="")
        dest = self.artifacts_dir / safe_artifact
        shutil.copy2(src, dest)
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        meta = {
            "name": safe_artifact,
            "author": author or sandbox.agent_id,
            "source_path": src_rel_path,
            "updated_at": now,
            "size": dest.stat().st_size,
        }
        manifest = self._load_manifest()
        manifest.setdefault("artifacts", {})[safe_artifact] = meta
        self._save_manifest(manifest)
        return meta

    def copy_artifact_to_sandbox(
        self,
        artifact_name: str,
        target_sandbox: AgentSandbox,
        dest_rel_path: str | None = None,
    ) -> Path:
        safe_artifact = _safe_name(artifact_name, default_ext="")
        src = self.artifacts_dir / safe_artifact
        if not src.exists() or not src.is_file():
            raise FileNotFoundError(f"Shared artifact '{safe_artifact}' not found.")
        dest_rel = dest_rel_path or f"repro/{safe_artifact}"
        dest = target_sandbox.resolve_path(dest_rel)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)
        return dest

    def read_artifact_text(self, artifact_name: str, max_chars: int = 16000) -> str:
        safe_artifact = _safe_name(artifact_name, default_ext="")
        src = self.artifacts_dir / safe_artifact
        if not src.exists() or not src.is_file():
            raise FileNotFoundError(f"Shared artifact '{safe_artifact}' not found.")
        text = src.read_text(encoding="utf-8", errors="replace")
        return text[:max_chars]

    def list_entries(self) -> list[dict[str, Any]]:
        manifest = self._load_manifest()
        entries: list[dict[str, Any]] = []
        for path in sorted(self.notes_dir.iterdir()):
            if path.is_file():
                info = manifest.get("notes", {}).get(path.name, {})
                entries.append(
                    {
                        "kind": "note",
                        "name": path.name,
                        "author": info.get("author", "unknown"),
                        "updated_at": info.get("updated_at", ""),
                        "size": path.stat().st_size,
                    }
                )
        for path in sorted(self.artifacts_dir.iterdir()):
            if path.is_file():
                info = manifest.get("artifacts", {}).get(path.name, {})
                entries.append(
                    {
                        "kind": "artifact",
                        "name": path.name,
                        "author": info.get("author", "unknown"),
                        "updated_at": info.get("updated_at", ""),
                        "size": path.stat().st_size,
                    }
                )
        return entries
