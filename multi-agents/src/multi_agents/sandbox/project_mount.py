"""Read-only target workspace (--workdir) inspector and verified deliverable applier."""

from __future__ import annotations

import re
import shutil
from pathlib import Path
from typing import Any

from multi_agents.sandbox.environment import SandboxPermissionError

PROJECT_IGNORED_DIRS = {
    ".git",
    "__pycache__",
    "node_modules",
    ".pytest_cache",
    ".mypy_cache",
    "dist",
    "build",
    "data",
}
SENSITIVE_FILE_NAMES = {".env", ".env.local", ".env.production", "id_rsa", "id_ed25519"}
SENSITIVE_SUFFIXES = {".pem", ".key", ".p12", ".pfx"}


def _is_blocked_rel(parts: tuple[str, ...]) -> bool:
    for part in parts:
        if part in PROJECT_IGNORED_DIRS or part.startswith(".venv"):
            return True
    if parts:
        fname = parts[-1].lower()
        if fname in SENSITIVE_FILE_NAMES or fname.startswith(".env."):
            return True
        if any(fname.endswith(suf) for suf in SENSITIVE_SUFFIXES):
            return True
    return False


class ProjectMount:
    """Strict read-only mount of a user's target directory (--workdir) with verified apply helper."""

    def __init__(self, root_dir: Path) -> None:
        self.root_dir = Path(root_dir).expanduser().resolve()
        if not self.root_dir.exists() or not self.root_dir.is_dir():
            raise FileNotFoundError(f"Target workdir does not exist: {root_dir}")

    def resolve_safe(self, rel_path: str = ".") -> Path:
        raw = (rel_path or ".").strip()
        if Path(raw).is_absolute():
            candidate = Path(raw).resolve()
        else:
            candidate = (self.root_dir / raw).resolve()

        try:
            rel = candidate.relative_to(self.root_dir)
        except ValueError as exc:
            raise SandboxPermissionError(
                f"Blocked path escape outside --workdir: '{rel_path}'"
            ) from exc

        if _is_blocked_rel(rel.parts):
            raise SandboxPermissionError(
                f"Access to sensitive or ignored path is blocked in --workdir: '{rel_path}'"
            )
        return candidate

    def list_files(self, rel_path: str = ".", max_items: int = 200) -> list[dict[str, Any]]:
        target = self.resolve_safe(rel_path)
        if not target.exists():
            return []
        if target.is_file():
            return [
                {
                    "path": str(target.relative_to(self.root_dir)),
                    "size": target.stat().st_size,
                    "type": "file",
                }
            ]
        items: list[dict[str, Any]] = []
        for path in sorted(target.rglob("*")):
            try:
                rel = path.relative_to(self.root_dir)
            except ValueError:
                continue
            if _is_blocked_rel(rel.parts):
                continue
            items.append(
                {
                    "path": str(rel),
                    "size": path.stat().st_size if path.is_file() else 0,
                    "type": "dir" if path.is_dir() else "file",
                }
            )
            if len(items) >= max_items:
                break
        return items

    def read_file(self, rel_path: str, max_chars: int = 16000) -> str:
        target = self.resolve_safe(rel_path)
        if not target.exists() or not target.is_file():
            raise FileNotFoundError(f"File not found in --workdir: {rel_path}")
        content = target.read_text(encoding="utf-8", errors="replace")
        if len(content) > max_chars:
            return content[:max_chars] + f"\n\n... [truncated {len(content) - max_chars} chars]"
        return content

    def grep(self, pattern: str, rel_path: str = ".", max_hits: int = 40) -> list[dict[str, Any]]:
        target = self.resolve_safe(rel_path)
        try:
            regex = re.compile(pattern, re.IGNORECASE)
        except re.error:
            regex = re.compile(re.escape(pattern), re.IGNORECASE)

        hits: list[dict[str, Any]] = []
        files = [target] if target.is_file() else sorted(target.rglob("*"))
        for path in files:
            if not path.is_file():
                continue
            try:
                rel = path.relative_to(self.root_dir)
            except ValueError:
                continue
            if _is_blocked_rel(rel.parts) or path.stat().st_size > 1_000_000:
                continue
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except Exception:
                continue
            for lineno, line in enumerate(text.splitlines(), start=1):
                if regex.search(line):
                    hits.append(
                        {
                            "path": str(rel),
                            "line": lineno,
                            "text": line.strip()[:220],
                        }
                    )
                    if len(hits) >= max_hits:
                        return hits
        return hits

    def apply_verified_deliverables(self, deliverables_dir: Path) -> list[str]:
        """Safely copy verified deliverables from deliverables_dir into --workdir."""
        src_root = Path(deliverables_dir).resolve()
        if not src_root.exists():
            return []
        applied: list[str] = []
        for src in sorted(src_root.rglob("*")):
            if not src.is_file():
                continue
            rel = src.relative_to(src_root)
            if _is_blocked_rel(rel.parts):
                continue
            dest = self.resolve_safe(str(rel))
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest)
            applied.append(str(rel))
        return applied
