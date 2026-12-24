"""Episodic Reflection Memory and Meta-Strategy Statistics Store."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from rsi_cli.core.models import Lesson, StrategyStats


class EpisodicMemory:
    """Stores lessons learned across generations and strategy performance stats."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS lessons (
                    lesson_id TEXT PRIMARY KEY,
                    generation INTEGER NOT NULL,
                    strategy TEXT NOT NULL,
                    outcome TEXT NOT NULL,
                    delta_fitness REAL NOT NULL,
                    summary TEXT NOT NULL,
                    created_at REAL NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS strategy_stats (
                    name TEXT PRIMARY KEY,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    successes INTEGER NOT NULL DEFAULT 0,
                    total_delta REAL NOT NULL DEFAULT 0.0,
                    prompt_hint TEXT NOT NULL DEFAULT ''
                )
                """
            )

    def record_lesson(self, lesson: Lesson) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO lessons (
                    lesson_id, generation, strategy, outcome, delta_fitness, summary, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    lesson.lesson_id,
                    lesson.generation,
                    lesson.strategy,
                    lesson.outcome,
                    lesson.delta_fitness,
                    lesson.summary,
                    lesson.created_at,
                ),
            )

    def recent_lessons(self, limit: int = 8) -> list[Lesson]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM lessons ORDER BY generation DESC, created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [
            Lesson(
                lesson_id=r["lesson_id"],
                generation=r["generation"],
                strategy=r["strategy"],
                outcome=r["outcome"],
                delta_fitness=r["delta_fitness"],
                summary=r["summary"],
                created_at=r["created_at"],
            )
            for r in rows
        ]

    def upsert_strategy(self, stats: StrategyStats) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO strategy_stats (
                    name, attempts, successes, total_delta, prompt_hint
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (
                    stats.name,
                    stats.attempts,
                    stats.successes,
                    stats.total_delta,
                    stats.prompt_hint,
                ),
            )

    def load_strategies(self) -> dict[str, StrategyStats]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM strategy_stats ORDER BY name ASC").fetchall()
        return {
            r["name"]: StrategyStats(
                name=r["name"],
                attempts=r["attempts"],
                successes=r["successes"],
                total_delta=r["total_delta"],
                prompt_hint=r["prompt_hint"],
            )
            for r in rows
        }
