"""SQLite primary persistence store with automatic JSON/Markdown session snapshots."""

from __future__ import annotations

import json
import shutil
import sqlite3
import threading
from pathlib import Path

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

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS external_sources (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS external_tools (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL,
    status TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_bases (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT UNIQUE NOT NULL,
    session_id TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, seq);

CREATE TABLE IF NOT EXISTS tool_traces (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT UNIQUE NOT NULL,
    session_id TEXT NOT NULL,
    message_id TEXT,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_traces_session ON tool_traces(session_id, seq);

CREATE TABLE IF NOT EXISTS verifications (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT UNIQUE NOT NULL,
    session_id TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_verifications_session ON verifications(session_id, seq);
"""


class SQLiteSessionStore(SessionStore):
    def __init__(self, db_path: Path, sessions_dir: Path) -> None:
        self.db_path = Path(db_path)
        self.sessions_dir = Path(sessions_dir)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.sessions_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL;")
            self._conn.executescript(SCHEMA_SQL)
            self._conn.commit()

    @property
    def backend_name(self) -> str:
        return "sqlite"

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def session_dir(self, session_id: str) -> Path:
        return self.sessions_dir / session_id

    # -- Agents --
    def list_agents(self) -> list[AgentProfile]:
        with self._lock:
            rows = self._conn.execute("SELECT data FROM agents ORDER BY id ASC").fetchall()
        return [AgentProfile.model_validate_json(r["data"]) for r in rows]

    def get_agent(self, agent_id: str) -> AgentProfile | None:
        with self._lock:
            row = self._conn.execute("SELECT data FROM agents WHERE id = ?", (agent_id,)).fetchone()
        return AgentProfile.model_validate_json(row["data"]) if row else None

    def upsert_agent(self, agent: AgentProfile) -> AgentProfile:
        agent.updated_at = utc_now_iso()
        with self._lock:
            self._conn.execute(
                "INSERT INTO agents(id, data, updated_at) VALUES(?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
                (agent.id, agent.model_dump_json(), agent.updated_at),
            )
            self._conn.commit()
        return agent

    def delete_agent(self, agent_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM agents WHERE id = ?", (agent_id,))
            self._conn.commit()
            return cur.rowcount > 0

    # -- External Sources --
    def list_sources(self) -> list[ExternalSource]:
        with self._lock:
            rows = self._conn.execute("SELECT data FROM external_sources ORDER BY rowid ASC").fetchall()
        return [ExternalSource.model_validate_json(r["data"]) for r in rows]

    def get_source(self, source_id: str) -> ExternalSource | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT data FROM external_sources WHERE id = ?", (source_id,)
            ).fetchone()
        return ExternalSource.model_validate_json(row["data"]) if row else None

    def upsert_source(self, source: ExternalSource) -> ExternalSource:
        now = utc_now_iso()
        with self._lock:
            self._conn.execute(
                "INSERT INTO external_sources(id, data, updated_at) VALUES(?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
                (source.id, source.model_dump_json(), now),
            )
            self._conn.commit()
        return source

    def delete_source(self, source_id: str) -> bool:
        with self._lock:
            self._conn.execute("DELETE FROM external_tools WHERE source_id = ?", (source_id,))
            cur = self._conn.execute("DELETE FROM external_sources WHERE id = ?", (source_id,))
            self._conn.commit()
            return cur.rowcount > 0

    # -- External Tools --
    def list_external_tools(self) -> list[ExternalToolRecord]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT data FROM external_tools ORDER BY source_id ASC, id ASC"
            ).fetchall()
        return [ExternalToolRecord.model_validate_json(r["data"]) for r in rows]

    def get_external_tool(self, tool_id: str) -> ExternalToolRecord | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT data FROM external_tools WHERE id = ?", (tool_id,)
            ).fetchone()
        return ExternalToolRecord.model_validate_json(row["data"]) if row else None

    def upsert_external_tool(self, tool: ExternalToolRecord) -> ExternalToolRecord:
        tool.updated_at = utc_now_iso()
        with self._lock:
            self._conn.execute(
                "INSERT INTO external_tools(id, source_id, status, data, updated_at) VALUES(?, ?, ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET source_id=excluded.source_id, status=excluded.status, "
                "data=excluded.data, updated_at=excluded.updated_at",
                (tool.id, tool.source_id, tool.status, tool.model_dump_json(), tool.updated_at),
            )
            self._conn.commit()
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
            cur = self._conn.execute(
                "DELETE FROM external_tools WHERE source_id = ?", (source_id,)
            )
            self._conn.commit()
            return cur.rowcount

    # -- Knowledge Bases --
    def list_knowledge_bases(self) -> list[KnowledgeBaseRecord]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT data FROM knowledge_bases ORDER BY rowid ASC"
            ).fetchall()
        return [KnowledgeBaseRecord.model_validate_json(r["data"]) for r in rows]

    def get_knowledge_base(self, kb_id: str) -> KnowledgeBaseRecord | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT data FROM knowledge_bases WHERE id = ?", (kb_id,)
            ).fetchone()
        return KnowledgeBaseRecord.model_validate_json(row["data"]) if row else None

    def upsert_knowledge_base(self, kb: KnowledgeBaseRecord) -> KnowledgeBaseRecord:
        now = utc_now_iso()
        with self._lock:
            self._conn.execute(
                "INSERT INTO knowledge_bases(id, data, updated_at) VALUES(?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
                (kb.id, kb.model_dump_json(), now),
            )
            self._conn.commit()
        return kb

    def delete_knowledge_base(self, kb_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM knowledge_bases WHERE id = ?", (kb_id,))
            self._conn.commit()
            return cur.rowcount > 0

    # -- Sessions --
    def create_session(self, session: SessionRecord) -> SessionRecord:
        now = utc_now_iso()
        session.created_at = session.created_at or now
        session.updated_at = now
        with self._lock:
            self._conn.execute(
                "INSERT INTO sessions(id, status, data, created_at, updated_at) VALUES(?, ?, ?, ?, ?)",
                (session.id, session.status, session.model_dump_json(), session.created_at, session.updated_at),
            )
            self._conn.commit()
        self.export_session_snapshot(session.id)
        return session

    def get_session(self, session_id: str) -> SessionRecord | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT data FROM sessions WHERE id = ?", (session_id,)
            ).fetchone()
        return SessionRecord.model_validate_json(row["data"]) if row else None

    def list_sessions(self) -> list[SessionRecord]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT data FROM sessions ORDER BY updated_at DESC"
            ).fetchall()
        return [SessionRecord.model_validate_json(r["data"]) for r in rows]

    def update_session(self, session: SessionRecord) -> SessionRecord:
        session.updated_at = utc_now_iso()
        with self._lock:
            self._conn.execute(
                "UPDATE sessions SET status = ?, data = ?, updated_at = ? WHERE id = ?",
                (session.status, session.model_dump_json(), session.updated_at, session.id),
            )
            self._conn.commit()
        self.export_session_snapshot(session.id)
        return session

    def delete_session(self, session_id: str) -> bool:
        with self._lock:
            self._conn.execute("DELETE FROM messages WHERE session_id = ?", (session_id,))
            self._conn.execute("DELETE FROM tool_traces WHERE session_id = ?", (session_id,))
            self._conn.execute("DELETE FROM verifications WHERE session_id = ?", (session_id,))
            cur = self._conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            self._conn.commit()
            deleted = cur.rowcount > 0
        sdir = self.session_dir(session_id)
        if sdir.exists():
            shutil.rmtree(sdir, ignore_errors=True)
        return deleted

    # -- Messages, Tool Traces, Verifications --
    def add_message(self, message: SessionMessage) -> SessionMessage:
        with self._lock:
            self._conn.execute(
                "INSERT INTO messages(id, session_id, data, created_at) VALUES(?, ?, ?, ?)",
                (message.id, message.session_id, message.model_dump_json(), message.created_at),
            )
            for trace in message.tool_traces:
                trace.message_id = message.id
                self._conn.execute(
                    "INSERT OR REPLACE INTO tool_traces(id, session_id, message_id, data, created_at) "
                    "VALUES(?, ?, ?, ?, ?)",
                    (trace.id, trace.session_id, message.id, trace.model_dump_json(), trace.created_at),
                )
            self._conn.commit()
        self.export_session_snapshot(message.session_id)
        return message

    def list_messages(self, session_id: str) -> list[SessionMessage]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT data FROM messages WHERE session_id = ? ORDER BY seq ASC",
                (session_id,),
            ).fetchall()
        return [SessionMessage.model_validate_json(r["data"]) for r in rows]

    def add_verification(self, verification: VerificationRecord) -> VerificationRecord:
        with self._lock:
            self._conn.execute(
                "INSERT INTO verifications(id, session_id, data, created_at) VALUES(?, ?, ?, ?)",
                (
                    verification.id,
                    verification.session_id,
                    verification.model_dump_json(),
                    verification.created_at,
                ),
            )
            self._conn.commit()
        self.export_session_snapshot(verification.session_id)
        return verification

    def list_verifications(self, session_id: str) -> list[VerificationRecord]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT data FROM verifications WHERE session_id = ? ORDER BY seq ASC",
                (session_id,),
            ).fetchall()
        return [VerificationRecord.model_validate_json(r["data"]) for r in rows]

    def list_tool_traces(self, session_id: str) -> list[ToolTrace]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT data FROM tool_traces WHERE session_id = ? ORDER BY seq ASC",
                (session_id,),
            ).fetchall()
        return [ToolTrace.model_validate_json(r["data"]) for r in rows]
