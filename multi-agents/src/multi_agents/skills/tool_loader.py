"""Unified tool assembly shared across NativeOpenAIRuntime and DeepAgentsRuntime."""

from __future__ import annotations

import asyncio
import json
import os
from dataclasses import dataclass
from typing import Any, Awaitable, Callable

import httpx
from langchain_core.tools import StructuredTool
from markdownify import markdownify
from pydantic import BaseModel, Field, create_model

from multi_agents.models import AgentProfile
from multi_agents.sandbox.board import SharedBoard
from multi_agents.sandbox.environment import AgentSandbox
from multi_agents.skills.external_sources import ExternalSourceManager
from multi_agents.skills.registry import SkillRegistry

BUILTIN_TOOL_METADATA: list[dict[str, str]] = [
    {"name": "workspace_list", "category": "sandbox", "permission": "readonly", "description": "列出当前 Agent 独立沙箱中的文件"},
    {"name": "workspace_read", "category": "sandbox", "permission": "readonly", "description": "读取当前 Agent 独立沙箱中的文件内容"},
    {"name": "workspace_write", "category": "sandbox", "permission": "workspace_rw", "description": "向当前 Agent 独立沙箱写入或创建文件"},
    {"name": "workspace_delete", "category": "sandbox", "permission": "workspace_rw", "description": "删除当前 Agent 独立沙箱中的文件"},
    {"name": "run_shell", "category": "sandbox", "permission": "shell_exec", "description": "在独立沙箱中执行 Shell/Python 命令（绑定专属解释器）"},
    {"name": "shared_board_list", "category": "collaboration", "permission": "readonly", "description": "列出共享黑板上的笔记与待复现产物"},
    {"name": "shared_board_read", "category": "collaboration", "permission": "readonly", "description": "读取共享黑板上的笔记或文本产物"},
    {"name": "shared_board_write", "category": "collaboration", "permission": "readonly", "description": "向共享黑板发布结构化笔记供其他 Agent 审查"},
    {"name": "publish_artifact", "category": "collaboration", "permission": "workspace_rw", "description": "将自己沙箱内的文件发布到共享验证区供他人复现"},
    {"name": "copy_artifact", "category": "collaboration", "permission": "readonly", "description": "将共享验证区的产物复制到自己的独立沙箱进行独立验证"},
    {"name": "read_skill", "category": "skills", "permission": "readonly", "description": "按需加载指定公共技能的 SKILL.md 完整指令与文件列表"},
    {"name": "read_skill_file", "category": "skills", "permission": "readonly", "description": "读取公共技能目录下的脚本或参考文件"},
    {"name": "web_search", "category": "research", "permission": "readonly", "description": "使用 Tavily API（复用 research-cli/.env）联网检索事实与出处"},
]


def _json_schema_to_pydantic_model(tool_name: str, schema: dict[str, Any]) -> type[BaseModel]:
    props = schema.get("properties", {})
    required = set(schema.get("required", []))
    type_map: dict[str, Any] = {
        "string": str,
        "integer": int,
        "number": float,
        "boolean": bool,
        "array": list[Any],
        "object": dict[str, Any],
    }
    fields: dict[str, Any] = {}
    for prop_name, prop_spec in props.items():
        py_type = type_map.get(prop_spec.get("type", "string"), Any)
        desc = prop_spec.get("description", "")
        if prop_name in required:
            fields[prop_name] = (py_type, Field(..., description=desc))
        else:
            fields[prop_name] = (py_type | None, Field(default=None, description=desc))
    return create_model(f"{tool_name}_Args", **fields)


@dataclass
class ToolSpec:
    name: str
    description: str
    parameters: dict[str, Any]
    async_fn: Callable[[dict[str, Any]], Awaitable[str]]
    sync_fn: Callable[[dict[str, Any]], str]

    def to_openai_tool(self) -> dict[str, Any]:
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters,
            },
        }

    def to_langchain_tool(self) -> StructuredTool:
        args_model = _json_schema_to_pydantic_model(self.name, self.parameters)

        def _invoke(**kwargs: Any) -> str:
            cleaned = {k: v for k, v in kwargs.items() if v is not None}
            return self.sync_fn(cleaned)

        return StructuredTool.from_function(
            func=_invoke,
            name=self.name,
            description=self.description,
            args_schema=args_model,
        )


def _web_search_sync(query: str, max_results: int = 3) -> str:
    api_key = os.getenv("TAVILY_API_KEY")
    if not api_key:
        return (
            "Web search unavailable: TAVILY_API_KEY is not configured in .env. "
            "Proceed with local workspace files or existing verified knowledge."
        )
    from tavily import TavilyClient

    clamped = max(1, min(int(max_results), 5))
    client = TavilyClient(api_key=api_key)
    results = client.search(query, max_results=clamped, topic="general")
    blocks: list[str] = []
    headers = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"}
    for item in results.get("results", []):
        title = item.get("title", "Untitled")
        url = item.get("url", "")
        snippet = item.get("content", "")
        excerpt = snippet
        if url:
            try:
                resp = httpx.get(url, headers=headers, timeout=8.0, follow_redirects=True)
                resp.raise_for_status()
                excerpt = markdownify(resp.text)[:2500] or snippet
            except Exception:
                excerpt = snippet
        blocks.append(f"## {title}\nURL: {url}\n\n{excerpt}\n---")
    if not blocks:
        return f"No web search results found for '{query}'."
    return f"Found {len(blocks)} result(s) for '{query}':\n\n" + "\n".join(blocks)


def _default_tools_for_permission(permission_mode: str) -> set[str]:
    base = {
        "workspace_list",
        "workspace_read",
        "shared_board_list",
        "shared_board_read",
        "shared_board_write",
        "read_skill",
        "read_skill_file",
        "web_search",
    }
    if permission_mode in {"workspace_rw", "shell_exec"}:
        base.update({"workspace_write", "workspace_delete", "publish_artifact", "copy_artifact"})
    if permission_mode == "shell_exec":
        base.add("run_shell")
    return base


def build_agent_toolset(
    *,
    agent: AgentProfile,
    sandbox: AgentSandbox,
    shared_board: SharedBoard,
    skill_registry: SkillRegistry,
    external_source_mgr: ExternalSourceManager,
) -> list[ToolSpec]:
    """Construct the permission-enforced toolset for a specific Agent in a session."""
    requested = set(agent.tools) if agent.tools else _default_tools_for_permission(agent.permission_mode)
    specs: list[ToolSpec] = []

    def add_sync_tool(
        name: str,
        description: str,
        parameters: dict[str, Any],
        fn: Callable[[dict[str, Any]], str],
    ) -> None:
        async def _async_wrapper(args: dict[str, Any]) -> str:
            return await asyncio.to_thread(fn, args)

        specs.append(
            ToolSpec(
                name=name,
                description=description,
                parameters=parameters,
                async_fn=_async_wrapper,
                sync_fn=fn,
            )
        )

    if "workspace_list" in requested:
        add_sync_tool(
            "workspace_list",
            "List files inside your isolated sandbox workspace.",
            {
                "type": "object",
                "properties": {
                    "rel_path": {"type": "string", "description": "Relative directory path (default '.')"}
                },
            },
            lambda a: json.dumps(sandbox.list_files(a.get("rel_path", ".")), ensure_ascii=False, indent=2),
        )

    if "workspace_read" in requested:
        add_sync_tool(
            "workspace_read",
            "Read a text file from your isolated sandbox workspace.",
            {
                "type": "object",
                "properties": {
                    "rel_path": {"type": "string", "description": "Relative file path inside workspace"}
                },
                "required": ["rel_path"],
            },
            lambda a: sandbox.read_file(a["rel_path"]),
        )

    if "workspace_write" in requested and agent.permission_mode != "readonly":
        add_sync_tool(
            "workspace_write",
            "Create or overwrite a file inside your isolated sandbox workspace.",
            {
                "type": "object",
                "properties": {
                    "rel_path": {"type": "string", "description": "Relative file path inside workspace"},
                    "content": {"type": "string", "description": "Full UTF-8 text content to write"},
                },
                "required": ["rel_path", "content"],
            },
            lambda a: f"Wrote file: {sandbox.write_file(a['rel_path'], a['content']).relative_to(sandbox.root_dir)}",
        )

    if "workspace_delete" in requested and agent.permission_mode != "readonly":
        add_sync_tool(
            "workspace_delete",
            "Delete a file inside your isolated sandbox workspace.",
            {
                "type": "object",
                "properties": {
                    "rel_path": {"type": "string", "description": "Relative file path inside workspace"}
                },
                "required": ["rel_path"],
            },
            lambda a: f"Deleted: {sandbox.delete_file(a['rel_path'])}",
        )

    if "run_shell" in requested and agent.permission_mode == "shell_exec":
        def _fmt_shell(res) -> str:
            return (
                f"exit_code={res.returncode} timed_out={res.timed_out}\n"
                f"--- STDOUT ---\n{res.stdout}\n"
                f"--- STDERR ---\n{res.stderr}"
            )

        async def _run_shell_async(args: dict[str, Any]) -> str:
            res = await sandbox.run_shell_async(
                args["command"],
                timeout=args.get("timeout"),
            )
            return _fmt_shell(res)

        def _run_shell_sync(args: dict[str, Any]) -> str:
            res = sandbox.run_shell_sync(
                args["command"],
                timeout=args.get("timeout"),
            )
            return _fmt_shell(res)

        specs.append(
            ToolSpec(
                name="run_shell",
                description=(
                    "Execute a shell or Python command inside your isolated sandbox workspace. "
                    f"Use `python` (bound to {sandbox.python_executable}) to run scripts or tests."
                ),
                parameters={
                    "type": "object",
                    "properties": {
                        "command": {"type": "string", "description": "Shell command to run inside workspace"},
                        "timeout": {"type": "integer", "description": "Optional timeout in seconds (max 300)"},
                    },
                    "required": ["command"],
                },
                async_fn=_run_shell_async,
                sync_fn=_run_shell_sync,
            )
        )

    if "shared_board_list" in requested:
        add_sync_tool(
            "shared_board_list",
            "List all notes and published artifacts on the session shared blackboard.",
            {"type": "object", "properties": {}},
            lambda _: json.dumps(shared_board.list_entries(), ensure_ascii=False, indent=2),
        )

    if "shared_board_read" in requested:
        def _read_board(args: dict[str, Any]) -> str:
            key = args["key"]
            kind = args.get("kind", "note")
            if kind == "artifact":
                return shared_board.read_artifact_text(key)
            try:
                return shared_board.read_note(key)
            except FileNotFoundError:
                return shared_board.read_artifact_text(key)

        add_sync_tool(
            "shared_board_read",
            "Read a shared note or text artifact from the session shared blackboard.",
            {
                "type": "object",
                "properties": {
                    "key": {"type": "string", "description": "Note key or artifact filename"},
                    "kind": {"type": "string", "description": "'note' or 'artifact' (default 'note')"},
                },
                "required": ["key"],
            },
            _read_board,
        )

    if "shared_board_write" in requested:
        add_sync_tool(
            "shared_board_write",
            "Publish or update a Markdown collaboration note on the shared blackboard.",
            {
                "type": "object",
                "properties": {
                    "note_key": {"type": "string", "description": "Short key such as 'architecture_plan'"},
                    "content": {"type": "string", "description": "Markdown content"},
                },
                "required": ["note_key", "content"],
            },
            lambda a: f"Published note '{shared_board.write_note(a['note_key'], a['content'], author=agent.id)}'",
        )

    if "publish_artifact" in requested and agent.permission_mode != "readonly":
        add_sync_tool(
            "publish_artifact",
            "Publish a file from your isolated workspace to the shared verification area so verifiers can reproduce it.",
            {
                "type": "object",
                "properties": {
                    "src_rel_path": {"type": "string", "description": "Relative file path in your workspace"},
                    "artifact_name": {"type": "string", "description": "Optional shared filename"},
                },
                "required": ["src_rel_path"],
            },
            lambda a: json.dumps(
                shared_board.publish_artifact(
                    sandbox, a["src_rel_path"], a.get("artifact_name"), author=agent.id
                ),
                ensure_ascii=False,
            ),
        )

    if "copy_artifact" in requested and agent.permission_mode != "readonly":
        add_sync_tool(
            "copy_artifact",
            "Copy a published artifact from the shared verification area into your own isolated workspace (repro/) to run independent verification.",
            {
                "type": "object",
                "properties": {
                    "artifact_name": {"type": "string", "description": "Artifact name from shared_board_list"},
                    "dest_rel_path": {"type": "string", "description": "Optional relative destination inside workspace"},
                },
                "required": ["artifact_name"],
            },
            lambda a: (
                f"Copied artifact to workspace path: "
                f"{shared_board.copy_artifact_to_sandbox(a['artifact_name'], sandbox, a.get('dest_rel_path')).relative_to(sandbox.workspace_dir)}"
            ),
        )

    if "read_skill" in requested:
        def _read_skill(args: dict[str, Any]) -> str:
            skill_id = args["skill_id"]
            skill = skill_registry.get_skill(skill_id)
            if skill is None:
                return f"Skill '{skill_id}' not found."
            content = skill_registry.read_skill_content(skill.id, "SKILL.md")
            files_list = ", ".join(f.rel_path for f in skill.files[:25])
            return f"# Skill: {skill.name} ({skill.id})\nFiles: {files_list}\n\n{content}"

        add_sync_tool(
            "read_skill",
            "Load the full SKILL.md instructions and file index for a skill from the public skill library.",
            {
                "type": "object",
                "properties": {
                    "skill_id": {"type": "string", "description": "Skill ID from your skill catalog"}
                },
                "required": ["skill_id"],
            },
            _read_skill,
        )

    if "read_skill_file" in requested:
        add_sync_tool(
            "read_skill_file",
            "Read a supporting script or reference document inside a public skill directory.",
            {
                "type": "object",
                "properties": {
                    "skill_id": {"type": "string", "description": "Skill ID"},
                    "rel_path": {"type": "string", "description": "Relative file path inside skill directory"},
                },
                "required": ["skill_id", "rel_path"],
            },
            lambda a: skill_registry.read_skill_content(a["skill_id"], a["rel_path"])[:12000],
        )

    if "web_search" in requested:
        add_sync_tool(
            "web_search",
            "Search the web via Tavily API and return markdown excerpts with URLs.",
            {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Search query"},
                    "max_results": {"type": "integer", "description": "Max results (1-5, default 3)"},
                },
                "required": ["query"],
            },
            lambda a: _web_search_sync(a["query"], int(a.get("max_results") or 3)),
        )

    # Approved external Python tools explicitly enabled for this Agent
    for ext_tool in external_source_mgr.list_external_tools():
        if ext_tool.status != "approved":
            continue
        if ext_tool.id not in requested and ext_tool.name not in requested:
            continue

        def _make_ext_caller(record=ext_tool):
            def _call(args: dict[str, Any]) -> str:
                return external_source_mgr.invoke_approved_tool(record, args)
            return _call

        add_sync_tool(
            ext_tool.name,
            f"[External:{ext_tool.source_name}] {ext_tool.description}",
            ext_tool.parameters_schema or {"type": "object", "properties": {}},
            _make_ext_caller(),
        )

    return specs
