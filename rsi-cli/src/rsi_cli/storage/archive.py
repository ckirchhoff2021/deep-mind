"""SQLite-backed Evolutionary Archive with lineage tracking and Pareto selection."""

from __future__ import annotations

import json
import random
import sqlite3
from contextlib import contextmanager
from dataclasses import asdict
from pathlib import Path
from typing import Iterator

from rsi_cli.core.models import CaseResult, EvalSummary, Genome


class EvolutionaryArchive:
    """Persists all evaluated genomes, lineage edges, and Pareto elites."""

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
                CREATE TABLE IF NOT EXISTS genomes (
                    genome_id TEXT PRIMARY KEY,
                    parent_id TEXT,
                    generation INTEGER NOT NULL,
                    code TEXT NOT NULL,
                    strategy TEXT NOT NULL,
                    mutation_summary TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    promoted INTEGER NOT NULL DEFAULT 0,
                    fitness REAL NOT NULL DEFAULT 0.0,
                    train_score REAL NOT NULL DEFAULT 0.0,
                    val_score REAL NOT NULL DEFAULT 0.0,
                    holdout_score REAL NOT NULL DEFAULT 0.0,
                    avg_latency_ms REAL NOT NULL DEFAULT 0.0,
                    ast_complexity INTEGER NOT NULL DEFAULT 0,
                    safety_passed INTEGER NOT NULL DEFAULT 1,
                    eval_json TEXT,
                    metadata_json TEXT
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_genomes_fitness ON genomes(fitness DESC)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_genomes_gen ON genomes(generation ASC)")

    def save(self, genome: Genome) -> None:
        ev = genome.eval_summary
        eval_json = json.dumps(asdict(ev), ensure_ascii=False) if ev else None
        metadata_json = json.dumps(genome.metadata, ensure_ascii=False)
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO genomes (
                    genome_id, parent_id, generation, code, strategy, mutation_summary,
                    created_at, promoted, fitness, train_score, val_score, holdout_score,
                    avg_latency_ms, ast_complexity, safety_passed, eval_json, metadata_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    genome.genome_id,
                    genome.parent_id,
                    genome.generation,
                    genome.code,
                    genome.strategy,
                    genome.mutation_summary,
                    genome.created_at,
                    1 if genome.promoted else 0,
                    ev.fitness if ev else 0.0,
                    ev.train_score if ev else 0.0,
                    ev.val_score if ev else 0.0,
                    ev.holdout_score if ev else 0.0,
                    ev.avg_latency_ms if ev else 0.0,
                    ev.ast_complexity if ev else 0,
                    1 if (ev is None or ev.safety_passed) else 0,
                    eval_json,
                    metadata_json,
                ),
            )

    def _row_to_genome(self, row: sqlite3.Row) -> Genome:
        eval_summary = None
        if row["eval_json"]:
            raw_ev = json.loads(row["eval_json"])
            cases = [CaseResult(**c) for c in raw_ev.pop("cases", [])]
            eval_summary = EvalSummary(**raw_ev, cases=cases)
        return Genome(
            genome_id=row["genome_id"],
            parent_id=row["parent_id"],
            generation=row["generation"],
            code=row["code"],
            strategy=row["strategy"],
            mutation_summary=row["mutation_summary"],
            created_at=row["created_at"],
            eval_summary=eval_summary,
            promoted=bool(row["promoted"]),
            metadata=json.loads(row["metadata_json"]) if row["metadata_json"] else {},
        )

    def get(self, genome_id: str) -> Genome | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM genomes WHERE genome_id = ?", (genome_id,)
            ).fetchone()
        return self._row_to_genome(row) if row else None

    def exists_code(self, code: str) -> bool:
        normalized = code.strip()
        with self._connect() as conn:
            rows = conn.execute("SELECT code FROM genomes").fetchall()
        return any(r["code"].strip() == normalized for r in rows)

    def list_all(self) -> list[Genome]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM genomes ORDER BY generation ASC, created_at ASC"
            ).fetchall()
        return [self._row_to_genome(r) for r in rows]

    def get_incumbent(self) -> Genome | None:
        """Return the highest-fitness promoted (holdout-verified) genome."""
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM genomes
                WHERE promoted = 1 AND safety_passed = 1
                ORDER BY holdout_score DESC, fitness DESC, avg_latency_ms ASC
                LIMIT 1
                """
            ).fetchone()
        return self._row_to_genome(row) if row else None

    def get_pareto_frontier(self) -> list[Genome]:
        """Return non-dominated safe genomes over (holdout_score ↑, -avg_latency_ms ↑, -ast_complexity ↑)."""
        candidates = [
            g
            for g in self.list_all()
            if g.eval_summary and g.eval_summary.safety_passed and not g.eval_summary.error
        ]
        frontier: list[Genome] = []
        for g in candidates:
            ev_g = g.eval_summary
            assert ev_g is not None
            dominated = False
            for other in candidates:
                if other.genome_id == g.genome_id:
                    continue
                ev_o = other.eval_summary
                assert ev_o is not None
                better_or_eq = (
                    ev_o.holdout_score >= ev_g.holdout_score
                    and ev_o.avg_latency_ms <= ev_g.avg_latency_ms
                    and ev_o.ast_complexity <= ev_g.ast_complexity
                )
                strictly_better = (
                    ev_o.holdout_score > ev_g.holdout_score
                    or ev_o.avg_latency_ms < ev_g.avg_latency_ms
                    or ev_o.ast_complexity < ev_g.ast_complexity
                )
                if better_or_eq and strictly_better:
                    dominated = True
                    break
            if not dominated:
                frontier.append(g)
        frontier.sort(
            key=lambda x: (
                x.eval_summary.holdout_score if x.eval_summary else 0.0,
                x.eval_summary.fitness if x.eval_summary else 0.0,
            ),
            reverse=True,
        )
        return frontier

    def select_parent(self, rng: random.Random, elite_ratio: float = 0.5) -> Genome:
        """Select a parent balancing exploitation (incumbent/Pareto) and exploration."""
        safe = [
            g
            for g in self.list_all()
            if g.eval_summary and g.eval_summary.safety_passed
        ]
        if not safe:
            all_g = self.list_all()
            if not all_g:
                raise RuntimeError("Archive is empty; cannot select parent.")
            return all_g[-1]

        incumbent = self.get_incumbent()
        if incumbent and rng.random() < elite_ratio:
            return incumbent

        frontier = self.get_pareto_frontier()
        if frontier and rng.random() < 0.7:
            return rng.choice(frontier)

        # Fitness-weighted tournament selection
        k = min(3, len(safe))
        sample = rng.sample(safe, k)
        return max(sample, key=lambda g: g.eval_summary.fitness if g.eval_summary else -1e9)

    def select_crossover_pair(self, rng: random.Random) -> tuple[Genome, Genome] | None:
        """Select two distinct high-performing parents for crossover."""
        safe = [
            g
            for g in self.list_all()
            if g.eval_summary and g.eval_summary.safety_passed
        ]
        if len(safe) < 2:
            return None
        safe.sort(key=lambda g: g.eval_summary.fitness if g.eval_summary else 0.0, reverse=True)
        pool = safe[: max(2, min(6, len(safe)))]
        first = pool[0]
        second = rng.choice(pool[1:])
        return first, second

    def get_lineage(self, genome_id: str) -> list[Genome]:
        """Return the ancestry chain from seed to the given genome_id."""
        chain: list[Genome] = []
        current = self.get(genome_id)
        seen: set[str] = set()
        while current and current.genome_id not in seen:
            chain.append(current)
            seen.add(current.genome_id)
            current = self.get(current.parent_id) if current.parent_id else None
        chain.reverse()
        return chain
