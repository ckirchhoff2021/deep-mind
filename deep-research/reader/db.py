"""SQLite 持久化层：存储文档元信息、摘要缓存、问答历史、划词标记与笔记。"""

from __future__ import annotations

import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from .config import DATA_DIR, DB_PATH

ALLOWED_COLORS = {"yellow", "green", "blue", "pink"}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


class ReaderDB:
    def __init__(self, db_path: Path = DB_PATH) -> None:
        self.db_path = db_path
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        self.init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS doc_meta (
                    doc_id TEXT PRIMARY KEY,
                    last_opened_at TEXT,
                    scroll_ratio REAL DEFAULT 0.0,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS summaries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    doc_id TEXT NOT NULL,
                    model_id TEXT NOT NULL,
                    model_name TEXT NOT NULL,
                    content TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_summaries_doc ON summaries(doc_id, updated_at DESC);

                CREATE TABLE IF NOT EXISTS chat_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    doc_id TEXT NOT NULL,
                    role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
                    content TEXT NOT NULL,
                    quote_text TEXT DEFAULT '',
                    model_id TEXT DEFAULT '',
                    model_name TEXT DEFAULT '',
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_chat_doc ON chat_messages(doc_id, id ASC);

                CREATE TABLE IF NOT EXISTS highlights (
                    id TEXT PRIMARY KEY,
                    doc_id TEXT NOT NULL,
                    quote TEXT NOT NULL,
                    prefix TEXT DEFAULT '',
                    suffix TEXT DEFAULT '',
                    occurrence INTEGER DEFAULT 0,
                    color TEXT NOT NULL DEFAULT 'yellow',
                    note TEXT DEFAULT '',
                    heading_hint TEXT DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_highlights_doc ON highlights(doc_id, created_at ASC);

                CREATE TABLE IF NOT EXISTS notes (
                    id TEXT PRIMARY KEY,
                    doc_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    content TEXT NOT NULL,
                    source_type TEXT NOT NULL DEFAULT 'manual',
                    tags TEXT DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_notes_doc ON notes(doc_id, updated_at DESC);
                """
            )

    # ---------- 文档状态与统计 ----------
    def touch_doc(self, doc_id: str) -> None:
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO doc_meta (doc_id, last_opened_at, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(doc_id) DO UPDATE SET last_opened_at = excluded.last_opened_at, updated_at = excluded.updated_at
                """,
                (doc_id, now, now),
            )

    def update_doc_progress(self, doc_id: str, scroll_ratio: float) -> float:
        clamped = max(0.0, min(1.0, float(scroll_ratio)))
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO doc_meta (doc_id, last_opened_at, scroll_ratio, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(doc_id) DO UPDATE SET
                    scroll_ratio = excluded.scroll_ratio,
                    last_opened_at = COALESCE(doc_meta.last_opened_at, excluded.last_opened_at),
                    updated_at = excluded.updated_at
                """,
                (doc_id, now, clamped, now),
            )
        return clamped

    def get_doc_meta(self, doc_id: str) -> dict[str, Any]:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT last_opened_at, scroll_ratio FROM doc_meta WHERE doc_id = ?",
                (doc_id,),
            ).fetchone()
        if not row:
            return {"last_opened_at": None, "scroll_ratio": 0.0}
        return {"last_opened_at": row["last_opened_at"], "scroll_ratio": float(row["scroll_ratio"] or 0.0)}

    def get_doc_stats_map(self) -> dict[str, dict[str, Any]]:
        stats: dict[str, dict[str, Any]] = {}
        with self.connect() as conn:
            for row in conn.execute("SELECT doc_id, last_opened_at, scroll_ratio FROM doc_meta"):
                stats.setdefault(row["doc_id"], {})["last_opened_at"] = row["last_opened_at"]
                stats[row["doc_id"]]["scroll_ratio"] = float(row["scroll_ratio"] or 0.0)
            for table, key in [
                ("highlights", "highlight_count"),
                ("notes", "note_count"),
                ("summaries", "has_summary"),
                ("chat_messages", "chat_count"),
            ]:
                for row in conn.execute(f"SELECT doc_id, COUNT(*) AS cnt FROM {table} GROUP BY doc_id"):
                    entry = stats.setdefault(row["doc_id"], {})
                    entry[key] = bool(row["cnt"]) if key == "has_summary" else int(row["cnt"])
        return stats

    def get_doc_counts(self, doc_id: str) -> dict[str, Any]:
        with self.connect() as conn:
            h_cnt = conn.execute("SELECT COUNT(*) FROM highlights WHERE doc_id = ?", (doc_id,)).fetchone()[0]
            n_cnt = conn.execute("SELECT COUNT(*) FROM notes WHERE doc_id = ?", (doc_id,)).fetchone()[0]
            s_cnt = conn.execute("SELECT COUNT(*) FROM summaries WHERE doc_id = ?", (doc_id,)).fetchone()[0]
            c_cnt = conn.execute("SELECT COUNT(*) FROM chat_messages WHERE doc_id = ?", (doc_id,)).fetchone()[0]
        meta = self.get_doc_meta(doc_id)
        return {
            "highlight_count": int(h_cnt),
            "note_count": int(n_cnt),
            "has_summary": bool(s_cnt),
            "chat_count": int(c_cnt),
            "scroll_ratio": meta["scroll_ratio"],
            "last_opened_at": meta["last_opened_at"],
        }

    # ---------- 摘要 ----------
    def get_latest_summary(self, doc_id: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM summaries WHERE doc_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1",
                (doc_id,),
            ).fetchone()
        return dict(row) if row else None

    def save_summary(self, doc_id: str, model_id: str, model_name: str, content: str) -> dict[str, Any]:
        now = utc_now_iso()
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO summaries (doc_id, model_id, model_name, content, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (doc_id, model_id, model_name, content, now, now),
            )
            row = conn.execute("SELECT * FROM summaries WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)

    # ---------- 问答消息 ----------
    def list_chat_messages(self, doc_id: str) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM chat_messages WHERE doc_id = ? ORDER BY id ASC",
                (doc_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def add_chat_message(
        self,
        doc_id: str,
        role: str,
        content: str,
        quote_text: str = "",
        model_id: str = "",
        model_name: str = "",
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO chat_messages (doc_id, role, content, quote_text, model_id, model_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (doc_id, role, content, quote_text, model_id, model_name, now),
            )
            row = conn.execute("SELECT * FROM chat_messages WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)

    def clear_chat_messages(self, doc_id: str) -> int:
        with self.connect() as conn:
            cur = conn.execute("DELETE FROM chat_messages WHERE doc_id = ?", (doc_id,))
        return int(cur.rowcount)

    # ---------- 高亮标记 ----------
    def list_highlights(self, doc_id: str) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM highlights WHERE doc_id = ? ORDER BY created_at ASC",
                (doc_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def create_highlight(
        self,
        doc_id: str,
        quote: str,
        prefix: str = "",
        suffix: str = "",
        occurrence: int = 0,
        color: str = "yellow",
        note: str = "",
        heading_hint: str = "",
    ) -> dict[str, Any]:
        hid = uuid.uuid4().hex[:12]
        safe_color = color if color in ALLOWED_COLORS else "yellow"
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO highlights (id, doc_id, quote, prefix, suffix, occurrence, color, note, heading_hint, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (hid, doc_id, quote, prefix, suffix, max(0, int(occurrence)), safe_color, note, heading_hint, now, now),
            )
            row = conn.execute("SELECT * FROM highlights WHERE id = ?", (hid,)).fetchone()
        return dict(row)

    def update_highlight(
        self, highlight_id: str, color: str | None = None, note: str | None = None
    ) -> dict[str, Any] | None:
        with self.connect() as conn:
            existing = conn.execute("SELECT * FROM highlights WHERE id = ?", (highlight_id,)).fetchone()
            if not existing:
                return None
            new_color = color if (color and color in ALLOWED_COLORS) else existing["color"]
            new_note = existing["note"] if note is None else note
            now = utc_now_iso()
            conn.execute(
                "UPDATE highlights SET color = ?, note = ?, updated_at = ? WHERE id = ?",
                (new_color, new_note, now, highlight_id),
            )
            row = conn.execute("SELECT * FROM highlights WHERE id = ?", (highlight_id,)).fetchone()
        return dict(row)

    def delete_highlight(self, highlight_id: str) -> bool:
        with self.connect() as conn:
            cur = conn.execute("DELETE FROM highlights WHERE id = ?", (highlight_id,))
        return cur.rowcount > 0

    # ---------- 笔记 ----------
    def list_notes(self, doc_id: str | None = None, query: str = "") -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if doc_id:
            clauses.append("doc_id = ?")
            params.append(doc_id)
        if query.strip():
            like = f"%{query.strip()}%"
            clauses.append("(title LIKE ? OR content LIKE ? OR tags LIKE ? OR doc_id LIKE ?)")
            params.extend([like, like, like, like])
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM notes {where_sql} ORDER BY updated_at DESC",
                params,
            ).fetchall()
        return [dict(r) for r in rows]

    def get_note(self, note_id: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
        return dict(row) if row else None

    def create_note(
        self,
        doc_id: str,
        title: str,
        content: str,
        source_type: str = "manual",
        tags: str = "",
    ) -> dict[str, Any]:
        nid = uuid.uuid4().hex[:12]
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO notes (id, doc_id, title, content, source_type, tags, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (nid, doc_id, title.strip() or "未命名笔记", content, source_type, tags.strip(), now, now),
            )
            row = conn.execute("SELECT * FROM notes WHERE id = ?", (nid,)).fetchone()
        return dict(row)

    def update_note(
        self,
        note_id: str,
        title: str | None = None,
        content: str | None = None,
        tags: str | None = None,
    ) -> dict[str, Any] | None:
        with self.connect() as conn:
            existing = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
            if not existing:
                return None
            new_title = (title.strip() or "未命名笔记") if title is not None else existing["title"]
            new_content = existing["content"] if content is None else content
            new_tags = existing["tags"] if tags is None else tags.strip()
            now = utc_now_iso()
            conn.execute(
                "UPDATE notes SET title = ?, content = ?, tags = ?, updated_at = ? WHERE id = ?",
                (new_title, new_content, new_tags, now, note_id),
            )
            row = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
        return dict(row)

    def delete_note(self, note_id: str) -> bool:
        with self.connect() as conn:
            cur = conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))
        return cur.rowcount > 0

    def list_all_highlights_with_notes(self, query: str = "") -> list[dict[str, Any]]:
        if query.strip():
            like = f"%{query.strip()}%"
            sql = """
                SELECT * FROM highlights
                WHERE quote LIKE ? OR note LIKE ? OR doc_id LIKE ? OR heading_hint LIKE ?
                ORDER BY updated_at DESC
            """
            params: list[Any] = [like, like, like, like]
        else:
            sql = "SELECT * FROM highlights ORDER BY updated_at DESC"
            params = []
        with self.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [dict(r) for r in rows]
