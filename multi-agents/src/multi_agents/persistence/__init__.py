"""Persistence package supporting SQLite (primary + JSON snapshots) and pure JSON backends."""

from .base import SessionStore, render_session_markdown
from .json_store import JSONSessionStore
from .sqlite_store import SQLiteSessionStore


def create_store(settings) -> SessionStore:
    if settings.storage_backend == "json":
        return JSONSessionStore(settings.data_dir)
    return SQLiteSessionStore(settings.sqlite_db_path, settings.sessions_dir)


__all__ = [
    "SessionStore",
    "SQLiteSessionStore",
    "JSONSessionStore",
    "create_store",
    "render_session_markdown",
]
