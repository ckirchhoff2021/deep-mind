"""Pure JSON file-based SessionStore implementation (selectable via MAS_STORAGE_BACKEND=json)."""

from __future__ import annotations

import json
import shutil
import threading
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
    utc_now_iso,
)
from multi_agents.persistence.base import SessionStore


class JSONSessionStore(SessionStore):
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self.sessions_dir = self.data_dir / "sessions"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.sessions_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._agents_file = self.data_dir / "agents.json"
        self._sources_file = self.data_dir / "external_sources.json"
        self._tools_file = self.data_dir / "external_tools.json"
        self._kbs_file = self.data_dir / "knowledge_bases.json"

    @property
    def backend_name(self) -> str:
        return "json"

    def session_dir(self, session_id: str) -> Path:
        return self.sessions_dir / session_id

    def _read_json(self, path: Path, default: Any) -> Any:
        if not path.exists():
            return default
        return json.loads(path.read_text(encoding="utf-8"))

    def _write_json(self, path: Path, data: Any) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)

    # -- Agents --
    def list_agents(self) -> list[AgentProfile]:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._agents_file, {})
            return [AgentProfile.model_validate(raw[k]) for k in sorted(raw.keys())]

    def get_agent(self, agent_id: str) -> AgentProfile | None:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._agents_file, {})
            item = raw.get(agent_id)
            return AgentProfile.model_validate(item) if item else None

    def upsert_agent(self, agent: AgentProfile) -> AgentProfile:
        agent.updated_at = utc_now_iso()
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._agents_file, {})
            raw[agent.id] = agent.model_dump()
            self._write_json(self._agents_file, raw)
        return agent

    def delete_agent(self, agent_id: str) -> bool:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._agents_file, {})
            if agent_id not in raw:
                return False
            del raw[agent_id]
            self._write_json(self._agents_file, raw)
            return True

    # -- External Sources --
    def list_sources(self) -> list[ExternalSource]:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._sources_file, {})
            items = [ExternalSource.model_validate(v) for v in raw.values()]
            return sorted(items, key=lambda x: x.created_at)

    def get_source(self, source_id: str) -> ExternalSource | None:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._sources_file, {})
            item = raw.get(source_id)
            return ExternalSource.model_validate(item) if item else None

    def upsert_source(self, source: ExternalSource) -> ExternalSource:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._sources_file, {})
            raw[source.id] = source.model_dump()
            self._write_json(self._sources_file, raw)
        return source

    def delete_source(self, source_id: str) -> bool:
        with self._lock:
            self.delete_external_tools_by_source(source_id)
            raw: dict[str, Any] = self._read_json(self._sources_file, {})
            if source_id not in raw:
                return False
            del raw[source_id]
            self._write_json(self._sources_file, raw)
            return True

    # -- External Tools --
    def list_external_tools(self) -> list[ExternalToolRecord]:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._tools_file, {})
            items = [ExternalToolRecord.model_validate(v) for v in raw.values()]
            return sorted(items, key=lambda x: (x.source_id, x.name))

    def get_external_tool(self, tool_id: str) -> ExternalToolRecord | None:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._tools_file, {})
            item = raw.get(tool_id)
            return ExternalToolRecord.model_validate(item) if item else None

    def upsert_external_tool(self, tool: ExternalToolRecord) -> ExternalToolRecord:
        tool.updated_at = utc_now_iso()
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._tools_file, {})
            raw[tool.id] = tool.model_dump()
            self._write_json(self._tools_file, raw)
        return tool

    def update_external_tool_status(
        self, tool_id: str, status: ToolApprovalStatus
    ) -> ExternalToolRecord | None:
        existing = self.get_external_tool(tool_id)
        if existing is None:
            return None
        existing.status = status
        if status == "approved":
            existing.approved_at = utc_now_iso()
        return self.upsert_external_tool(existing)

    def delete_external_tools_by_source(self, source_id: str) -> int:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._tools_file, {})
            to_delete = [k for k, v in raw.items() if v.get("source_id") == source_id]
            for key in to_delete:
                del raw[key]
            self._write_json(self._tools_file, raw)
            return len(to_delete)

    # -- Knowledge Bases --
    def list_knowledge_bases(self) -> list[KnowledgeBaseRecord]:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._kbs_file, {})
            items = [KnowledgeBaseRecord.model_validate(v) for v in raw.values()]
            return sorted(items, key=lambda x: x.created_at)

    def get_knowledge_base(self, kb_id: str) -> KnowledgeBaseRecord | None:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._kbs_file, {})
            item = raw.get(kb_id)
            return KnowledgeBaseRecord.model_validate(item) if item else None

    def upsert_knowledge_base(self, kb: KnowledgeBaseRecord) -> KnowledgeBaseRecord:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._kbs_file, {})
            raw[kb.id] = kb.model_dump()
            self._write_json(self._kbs_file, raw)
        return kb

    def delete_knowledge_base(self, kb_id: str) -> bool:
        with self._lock:
            raw: dict[str, Any] = self._read_json(self._kbs_file, {})
            if kb_id not in raw:
                return False
            del raw[kb_id]
            self._write_json(self._kbs_file, raw)
            return True

    # -- Sessions --
    def _session_file(self, session_id: str) -> Path:
        return self.session_dir(session_id) / "session.json"

    def _load_bundle(self, session_id: str) -> dict[str, Any] | None:
        path = self._session_file(session_id)
        if not path.exists():
            return None
        return self._read_json(path, None)

    def _save_bundle(self, session_id: str, bundle: dict[str, Any]) -> None:
        self._write_json(self._session_file(session_id), bundle)
        self.export_session_snapshot(session_id)

    def create_session(self, session: SessionRecord) -> SessionRecord:
        now = utc_now_iso()
        session.created_at = session.created_at or now
        session.updated_at = now
        with self._lock:
            bundle = {
                "session": session.model_dump(),
                "messages": [],
                "verifications": [],
            }
            self._save_bundle(session.id, bundle)
        return session

    def get_session(self, session_id: str) -> SessionRecord | None:
        with self._lock:
            bundle = self._load_bundle(session_id)
            if not bundle or "session" not in bundle:
                return None
            return SessionRecord.model_validate(bundle["session"])

    def list_sessions(self) -> list[SessionRecord]:
        with self._lock:
            sessions: list[SessionRecord] = []
            if not self.sessions_dir.exists():
                return sessions
            for child in self.sessions_dir.iterdir():
                if not child.is_dir():
                    continue
                bundle = self._load_bundle(child.name)
                if bundle and "session" in bundle:
                    sessions.append(SessionRecord.model_validate(bundle["session"]))
            return sorted(sessions, key=lambda s: s.updated_at, reverse=True)

    def update_session(self, session: SessionRecord) -> SessionRecord:
        session.updated_at = utc_now_iso()
        with self._lock:
            bundle = self._load_bundle(session.id) or {
                "session": session.model_dump(),
                "messages": [],
                "verifications": [],
            }
            bundle["session"] = session.model_dump()
            self._save_bundle(session.id, bundle)
        return session

    def delete_session(self, session_id: str) -> bool:
        with self._lock:
            sdir = self.session_dir(session_id)
            if not sdir.exists():
                return False
            shutil.rmtree(sdir, ignore_errors=True)
            return True

    def add_message(self, message: SessionMessage) -> SessionMessage:
        with self._lock:
            bundle = self._load_bundle(message.session_id)
            if bundle is None:
                raise KeyError(f"Session not found: {message.session_id}")
            for trace in message.tool_traces:
                trace.message_id = message.id
            bundle.setdefault("messages", []).append(message.model_dump())
            self._save_bundle(message.session_id, bundle)
        return message

    def list_messages(self, session_id: str) -> list[SessionMessage]:
        with self._lock:
            bundle = self._load_bundle(session_id)
            if not bundle:
                return []
            return [SessionMessage.model_validate(m) for m in bundle.get("messages", [])]

    def add_verification(self, verification: VerificationRecord) -> VerificationRecord:
        with self._lock:
            bundle = self._load_bundle(verification.session_id)
            if bundle is None:
                raise KeyError(f"Session not found: {verification.session_id}")
            bundle.setdefault("verifications", []).append(verification.model_dump())
            self._save_bundle(verification.session_id, bundle)
        return verification

    def list_verifications(self, session_id: str) -> list[VerificationRecord]:
        with self._lock:
            bundle = self._load_bundle(session_id)
            if not bundle:
                return []
            return [VerificationRecord.model_validate(v) for v in bundle.get("verifications", [])]

    def list_tool_traces(self, session_id: str) -> list[ToolTrace]:
        traces: list[ToolTrace] = []
        for msg in self.list_messages(session_id):
            traces.extend(msg.tool_traces)
        return traces
