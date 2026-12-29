"""Abstract SessionStore interface and Markdown/JSON snapshot renderer."""

from __future__ import annotations

import json
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any

from multi_agents.models import (
    AgentProfile,
    ExternalSource,
    ExternalToolRecord,
    KnowledgeBaseRecord,
    SessionMessage,
    SessionRecord,
    ToolApprovalStatus,
    ToolTrace,
    VerificationRecord,
)


def render_session_markdown(
    session: SessionRecord,
    messages: list[SessionMessage],
    verifications: list[VerificationRecord],
    board_files: list[dict[str, Any]] | None = None,
) -> str:
    lines: list[str] = [
        f"# {session.title}",
        "",
        f"- **Session ID**: `{session.id}`",
        f"- **协作模式**: `{session.mode}`",
        f"- **默认运行时**: `{session.default_runtime}`",
        f"- **状态**: `{session.status}`（轮次：{session.current_round}/{session.max_rounds}，共识：{'已达成' if session.consensus_reached else '未达成'}）",
        f"- **参会角色**: {', '.join(session.agent_ids)}",
        f"- **创建时间**: {session.created_at}",
        "",
        "## 任务目标",
        "",
        session.goal,
        "",
    ]

    conclusion = session.conclusion
    if conclusion:
        lines.extend(["## 结论速览", "", conclusion.overview or "未生成结论速览。", ""])

        lines.extend(["## 共识", ""])
        lines.extend([f"- {item}" for item in conclusion.consensus] or ["_未形成明确共识。_"])
        lines.extend(["", "## 分歧", ""])
        lines.extend([f"- {item}" for item in conclusion.disagreements] or ["_未记录未决分歧。_"])

        lines.extend(["", "## 行动项", ""])
        if conclusion.action_items:
            lines.append("| 行动 | 负责角色 | 状态 | 依据 |")
            lines.append("|---|---|---|---|")
            for item in conclusion.action_items:
                owner = item.owner_name or item.owner_agent_id or "待分配"
                owner = f"{owner} (`{item.owner_agent_id}`)" if item.owner_agent_id else owner
                values = [item.title, owner, item.status, item.basis or "见结论速览"]
                escaped = [value.replace("\n", " ").replace("|", "\\|") for value in values]
                lines.append("| " + " | ".join(escaped) + " |")
        else:
            lines.append("_无后续行动项。_")

        lines.extend(["", "## 证据与产物", "", "### 证据", ""])
        if conclusion.evidence:
            for item in conclusion.evidence:
                source = f"（{item.source}）" if item.source else ""
                lines.append(f"- {item.text}{source}")
        else:
            lines.append("_未记录结构化证据。_")

        artifacts: dict[tuple[str, str], dict[str, Any]] = {
            (item.kind, item.name): item.model_dump() for item in conclusion.artifacts
        }
        for item in board_files or []:
            key = (str(item.get("kind") or "artifact"), str(item.get("name") or ""))
            if key[1]:
                artifacts[key] = item
        lines.extend(["", "### 共享产物", ""])
        if artifacts:
            for (kind, name), item in artifacts.items():
                label = "产物" if kind == "artifact" else "笔记"
                author = item.get("author") or "unknown"
                size = int(item.get("size") or 0)
                lines.append(f"- **{label}** `{name}` — @{author}，{size} B")
        else:
            lines.append("_无共享产物。_")
        lines.append("")

        if session.final_summary:
            lines.extend(["## 完整总结", "", session.final_summary, ""])
    elif session.final_summary:
        lines.extend(["## 最终结论", "", session.final_summary, ""])

    if verifications:
        lines.extend(["## 交叉验证矩阵", ""])
        lines.append("| 轮次 | 验证者 | 目标 | 结论 | 置信度 | 摘要 |")
        lines.append("|---|---|---|---|---|---|")
        for v in verifications:
            summary = v.summary.replace("\n", " ").replace("|", "\\|")
            lines.append(
                f"| R{v.round_num} | {v.verifier_name} (`{v.verifier_id}`) | `{v.target_agent}` | **{v.verdict}** | {v.confidence:.2f} | {summary} |"
            )
        lines.append("")
        for v in verifications:
            if v.evidence or v.issues:
                lines.append(f"### 验证详情：{v.verifier_name} → `{v.target_agent}` (R{v.round_num} · {v.verdict})")
                if v.evidence:
                    lines.append("- **实证依据**：")
                    for ev in v.evidence:
                        lines.append(f"  - {ev}")
                if v.issues:
                    lines.append("- **待修复/争议项**：")
                    for issue in v.issues:
                        lines.append(f"  - {issue}")
                lines.append("")

    lines.extend(["## 讨论记录", ""])
    for msg in messages:
        rt_badge = f" · `{msg.runtime_used}`" if msg.runtime_used else ""
        lines.append(
            f"### {msg.sender_avatar} {msg.sender_name} (`{msg.sender_id}`) — Round {msg.round_num} [{msg.phase}]{rt_badge}"
        )
        lines.append(f"*{msg.created_at}*")
        lines.append("")
        lines.append(msg.content)
        lines.append("")
        if msg.tool_traces:
            lines.append("<details><summary>工具调用轨迹</summary>")
            lines.append("")
            for tr in msg.tool_traces:
                status = "OK" if tr.success else "ERR"
                lines.append(f"- `{tr.tool_name}` [{status}, {tr.duration_ms}ms]: `{json.dumps(tr.arguments, ensure_ascii=False)[:200]}`")
            lines.append("")
            lines.append("</details>")
            lines.append("")

    return "\n".join(lines).strip() + "\n"


class SessionStore(ABC):
    """Unified persistence contract implemented by SQLiteSessionStore and JSONSessionStore."""

    @property
    @abstractmethod
    def backend_name(self) -> str:
        ...

    # -- Agents --
    @abstractmethod
    def list_agents(self) -> list[AgentProfile]:
        ...

    @abstractmethod
    def get_agent(self, agent_id: str) -> AgentProfile | None:
        ...

    @abstractmethod
    def upsert_agent(self, agent: AgentProfile) -> AgentProfile:
        ...

    @abstractmethod
    def delete_agent(self, agent_id: str) -> bool:
        ...

    # -- External Sources --
    @abstractmethod
    def list_sources(self) -> list[ExternalSource]:
        ...

    @abstractmethod
    def get_source(self, source_id: str) -> ExternalSource | None:
        ...

    @abstractmethod
    def upsert_source(self, source: ExternalSource) -> ExternalSource:
        ...

    @abstractmethod
    def delete_source(self, source_id: str) -> bool:
        ...

    # -- External Tools --
    @abstractmethod
    def list_external_tools(self) -> list[ExternalToolRecord]:
        ...

    @abstractmethod
    def get_external_tool(self, tool_id: str) -> ExternalToolRecord | None:
        ...

    @abstractmethod
    def upsert_external_tool(self, tool: ExternalToolRecord) -> ExternalToolRecord:
        ...

    @abstractmethod
    def update_external_tool_status(
        self, tool_id: str, status: ToolApprovalStatus
    ) -> ExternalToolRecord | None:
        ...

    @abstractmethod
    def delete_external_tools_by_source(self, source_id: str) -> int:
        ...

    # -- Knowledge Bases --
    @abstractmethod
    def list_knowledge_bases(self) -> list[KnowledgeBaseRecord]:
        ...

    @abstractmethod
    def get_knowledge_base(self, kb_id: str) -> KnowledgeBaseRecord | None:
        ...

    @abstractmethod
    def upsert_knowledge_base(self, kb: KnowledgeBaseRecord) -> KnowledgeBaseRecord:
        ...

    @abstractmethod
    def delete_knowledge_base(self, kb_id: str) -> bool:
        ...

    # -- Sessions --
    @abstractmethod
    def create_session(self, session: SessionRecord) -> SessionRecord:
        ...

    @abstractmethod
    def get_session(self, session_id: str) -> SessionRecord | None:
        ...

    @abstractmethod
    def list_sessions(self) -> list[SessionRecord]:
        ...

    @abstractmethod
    def update_session(self, session: SessionRecord) -> SessionRecord:
        ...

    @abstractmethod
    def delete_session(self, session_id: str) -> bool:
        ...

    # -- Messages, Tool Traces, Verifications --
    @abstractmethod
    def add_message(self, message: SessionMessage) -> SessionMessage:
        ...

    @abstractmethod
    def list_messages(self, session_id: str) -> list[SessionMessage]:
        ...

    @abstractmethod
    def add_verification(self, verification: VerificationRecord) -> VerificationRecord:
        ...

    @abstractmethod
    def list_verifications(self, session_id: str) -> list[VerificationRecord]:
        ...

    @abstractmethod
    def list_tool_traces(self, session_id: str) -> list[ToolTrace]:
        ...

    # -- Snapshots --
    @abstractmethod
    def session_dir(self, session_id: str) -> Path:
        ...

    def export_session_snapshot(self, session_id: str) -> dict[str, Any] | None:
        """Persist human-readable session.json and discussion_report.md in session folder."""
        session = self.get_session(session_id)
        if session is None:
            return None
        messages = self.list_messages(session_id)
        verifications = self.list_verifications(session_id)
        payload = {
            "session": session.model_dump(),
            "messages": [m.model_dump() for m in messages],
            "verifications": [v.model_dump() for v in verifications],
        }
        sdir = self.session_dir(session_id)
        sdir.mkdir(parents=True, exist_ok=True)
        (sdir / "session.json").write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        from multi_agents.sandbox.board import SharedBoard

        board_files = SharedBoard(sdir).list_entries()
        markdown = render_session_markdown(session, messages, verifications, board_files)
        (sdir / "discussion_report.md").write_text(markdown, encoding="utf-8")
        return payload
