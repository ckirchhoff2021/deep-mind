"""External Support Library Manager: local dirs, Git repos, AST tool discovery & approval gate."""

from __future__ import annotations

import ast
import importlib.util
import inspect
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any, Callable

from multi_agents.config import AppSettings
from multi_agents.models import (
    CreateExternalSourceRequest,
    ExternalSource,
    ExternalToolRecord,
    ToolApprovalStatus,
    new_id,
    utc_now_iso,
)
from multi_agents.persistence.base import SessionStore
from multi_agents.skills.registry import IGNORED_DIRS, SkillRegistry

PY_TYPE_TO_JSON = {
    "str": "string",
    "int": "integer",
    "float": "number",
    "bool": "boolean",
    "list": "array",
    "dict": "object",
}


def _annotation_to_json_type(node: ast.expr | None) -> str:
    if node is None:
        return "string"
    if isinstance(node, ast.Name):
        return PY_TYPE_TO_JSON.get(node.id, "string")
    if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name):
        return PY_TYPE_TO_JSON.get(node.value.id, "string")
    return "string"


def _is_tool_candidate(func: ast.FunctionDef) -> bool:
    """Identify functions decorated with @tool / @mas_tool or placed inside tools/*.py."""
    if func.name.startswith("_"):
        return False
    for dec in func.decorator_list:
        if isinstance(dec, ast.Name) and dec.id in {"tool", "mas_tool"}:
            return True
        if isinstance(dec, ast.Attribute) and dec.attr in {"tool", "mas_tool"}:
            return True
        if isinstance(dec, ast.Call):
            fn = dec.func
            if isinstance(fn, ast.Name) and fn.id in {"tool", "mas_tool"}:
                return True
            if isinstance(fn, ast.Attribute) and fn.attr in {"tool", "mas_tool"}:
                return True
    return False


def discover_python_tools_via_ast(root: Path, source: ExternalSource) -> list[ExternalToolRecord]:
    """Statically parse Python files via AST without executing untrusted external code."""
    discovered: list[ExternalToolRecord] = []
    if not root.exists():
        return discovered

    for py_file in sorted(root.rglob("*.py")):
        if any(part in IGNORED_DIRS or part.startswith(".venv") for part in py_file.parts):
            continue
        if py_file.name.startswith("test_") or py_file.name == "__init__.py":
            continue

        rel_parts = py_file.relative_to(root).parts
        in_tools_dir = "tools" in rel_parts
        try:
            source_text = py_file.read_text(encoding="utf-8", errors="replace")
            tree = ast.parse(source_text, filename=str(py_file))
        except Exception:
            continue

        for node in tree.body:
            if not isinstance(node, ast.FunctionDef):
                continue
            if not (_is_tool_candidate(node) or (in_tools_dir and not node.name.startswith("_"))):
                continue

            doc = ast.get_docstring(node) or f"External tool '{node.name}' from {source.name}"
            args = node.args
            positional = args.args
            num_defaults = len(args.defaults)
            required_count = len(positional) - num_defaults

            properties: dict[str, Any] = {}
            required: list[str] = []
            for idx, arg in enumerate(positional):
                if arg.arg in {"self", "cls"}:
                    continue
                json_type = _annotation_to_json_type(arg.annotation)
                properties[arg.arg] = {
                    "type": json_type,
                    "description": f"Parameter '{arg.arg}'",
                }
                if idx < required_count:
                    required.append(arg.arg)

            segment = ast.get_source_segment(source_text, node) or ""
            rel_slug = re.sub(r"[^a-zA-Z0-9_]", "_", str(py_file.relative_to(root).with_suffix("")))
            tool_id = f"ext:{source.id}:{rel_slug}:{node.name}"

            discovered.append(
                ExternalToolRecord(
                    id=tool_id,
                    name=f"ext_{node.name}",
                    description=doc.strip().splitlines()[0][:240],
                    source_id=source.id,
                    source_name=source.name,
                    file_path=str(py_file.resolve()),
                    function_name=node.name,
                    parameters_schema={
                        "type": "object",
                        "properties": properties,
                        "required": required,
                    },
                    source_code=segment[:6000],
                    status="pending_approval",
                )
            )
    return discovered


class ExternalSourceManager:
    """Manages local/Git external support libraries and approval-gated Python tool loading."""

    def __init__(
        self,
        settings: AppSettings,
        store: SessionStore,
        skill_registry: SkillRegistry,
    ) -> None:
        self.settings = settings
        self.store = store
        self.skill_registry = skill_registry
        self._callable_cache: dict[str, Callable[..., Any]] = {}

    def list_sources(self) -> list[ExternalSource]:
        return self.store.list_sources()

    def add_source(self, req: CreateExternalSourceRequest) -> ExternalSource:
        source_id = new_id("src")
        checkout_path: str | None = None
        if req.kind == "git":
            checkout_path = str((self.settings.external_repos_dir / source_id).resolve())
        source = ExternalSource(
            id=source_id,
            name=req.name.strip(),
            kind=req.kind,
            location=req.location.strip(),
            branch=req.branch.strip() if req.branch else None,
            enabled=req.enabled,
            is_builtin=False,
            local_checkout_path=checkout_path,
        )
        self.store.upsert_source(source)
        return self.sync_source(source.id)

    def delete_source(self, source_id: str) -> bool:
        source = self.store.get_source(source_id)
        if source is None:
            return False
        if source.is_builtin:
            raise PermissionError("Built-in skill sources cannot be deleted (you can disable them instead).")
        if source.kind == "git" and source.local_checkout_path:
            shutil.rmtree(Path(source.local_checkout_path), ignore_errors=True)
        deleted = self.store.delete_source(source_id)
        self.skill_registry.refresh()
        return deleted

    def toggle_source(self, source_id: str, enabled: bool) -> ExternalSource | None:
        source = self.store.get_source(source_id)
        if source is None:
            return None
        source.enabled = enabled
        self.store.upsert_source(source)
        self.skill_registry.refresh()
        return source

    def sync_source(self, source_id: str) -> ExternalSource:
        source = self.store.get_source(source_id)
        if source is None:
            raise FileNotFoundError(f"External source '{source_id}' not found.")

        try:
            root = self._sync_files(source)
            self._index_external_tools(root, source)
            source.last_synced_at = utc_now_iso()
            source.last_error = None
        except Exception as exc:
            source.last_error = str(exc)
        self.store.upsert_source(source)
        self.skill_registry.refresh()
        return source

    def _sync_files(self, source: ExternalSource) -> Path:
        if source.kind == "local":
            path = Path(source.location).expanduser().resolve()
            if not path.exists() or not path.is_dir():
                raise FileNotFoundError(f"Local directory does not exist: {source.location}")
            return path

        target = Path(
            source.local_checkout_path or (self.settings.external_repos_dir / source.id)
        ).resolve()
        source.local_checkout_path = str(target)
        if (target / ".git").exists():
            cmd = ["git", "-C", str(target), "pull", "--ff-only"]
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            cmd = ["git", "clone", "--depth", "1"]
            if source.branch:
                cmd.extend(["--branch", source.branch])
            cmd.extend([source.location, str(target)])

        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if proc.returncode != 0:
            raise RuntimeError(f"Git sync failed: {proc.stderr.strip() or proc.stdout.strip()}")
        return target

    def _index_external_tools(self, root: Path, source: ExternalSource) -> None:
        existing_by_id = {
            t.id: t for t in self.store.list_external_tools() if t.source_id == source.id
        }
        discovered = discover_python_tools_via_ast(root, source)
        discovered_ids = {t.id for t in discovered}

        for tool in discovered:
            prev = existing_by_id.get(tool.id)
            if prev is not None and prev.source_code == tool.source_code:
                # Preserve human approval / disabled decision when source code has not changed
                tool.status = prev.status
                tool.approved_at = prev.approved_at
            else:
                # New or modified external code must be reviewed again before execution
                tool.status = "pending_approval"
                tool.approved_at = None
                self._callable_cache.pop(tool.id, None)
            self.store.upsert_external_tool(tool)

        # Clean up tools that no longer exist in the external source
        for old_id in existing_by_id:
            if old_id not in discovered_ids:
                self._callable_cache.pop(old_id, None)

    def list_external_tools(self) -> list[ExternalToolRecord]:
        return self.store.list_external_tools()

    def set_tool_status(
        self, tool_id: str, status: ToolApprovalStatus
    ) -> ExternalToolRecord | None:
        updated = self.store.update_external_tool_status(tool_id, status)
        if status != "approved":
            self._callable_cache.pop(tool_id, None)
        return updated

    def load_approved_callable(self, tool: ExternalToolRecord) -> Callable[..., Any]:
        """Dynamically import and return callable ONLY if explicitly approved by the user."""
        if tool.status != "approved":
            raise PermissionError(
                f"External tool '{tool.name}' is '{tool.status}' and must be approved before execution."
            )
        if tool.id in self._callable_cache:
            return self._callable_cache[tool.id]

        file_path = Path(tool.file_path)
        if not file_path.exists():
            raise FileNotFoundError(f"External tool file missing: {file_path}")

        module_name = f"mas_ext_tool_{re.sub(r'[^a-zA-Z0-9_]', '_', tool.id)}"
        spec = importlib.util.spec_from_file_location(module_name, str(file_path))
        if spec is None or spec.loader is None:
            raise ImportError(f"Unable to load external tool module from {file_path}")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        obj = getattr(module, tool.function_name, None)
        if obj is None:
            raise AttributeError(
                f"Function '{tool.function_name}' not found in {file_path}"
            )
        # Support LangChain BaseTool decorated with @tool as well as plain Python functions
        if hasattr(obj, "func") and callable(obj.func):
            fn = obj.func
        elif callable(obj):
            fn = obj
        else:
            raise TypeError(f"Object '{tool.function_name}' in {file_path} is not callable")

        self._callable_cache[tool.id] = fn
        return fn

    def invoke_approved_tool(self, tool: ExternalToolRecord, arguments: dict[str, Any]) -> str:
        fn = self.load_approved_callable(tool)
        sig = inspect.signature(fn)
        filtered_kwargs = {k: v for k, v in arguments.items() if k in sig.parameters}
        result = fn(**filtered_kwargs)
        return str(result)
