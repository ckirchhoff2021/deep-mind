"""Main Recursive Self-Improvement Orchestrator."""

from __future__ import annotations

import difflib
import json
import random
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from rsi_cli.config import RSIConfig
from rsi_cli.core.exceptions import BudgetExceededError
from rsi_cli.core.models import Genome, Lesson
from rsi_cli.engine.critic import DiagnosticCritic
from rsi_cli.engine.meta import MetaOptimizer
from rsi_cli.engine.mutator import CodeMutator
from rsi_cli.evaluation.evaluator import BenchmarkEvaluator
from rsi_cli.llm.providers import LLMProvider, build_provider
from rsi_cli.safety.guardrails import ApprovalHook, BudgetTracker, default_hitl_gate
from rsi_cli.storage.archive import EvolutionaryArchive
from rsi_cli.storage.memory import EpisodicMemory


@dataclass
class RunReport:
    """Summary of an RSI execution session."""

    generations_completed: int
    total_candidates: int
    promotions: int
    stop_reason: str
    initial_holdout: float
    best_holdout: float
    best_genome_id: str


class RSIOrchestrator:
    """Coordinates the full closed-loop Recursive Self-Improvement lifecycle."""

    def __init__(
        self,
        project_dir: Path,
        config: RSIConfig,
        provider: LLMProvider | None = None,
        approval_hook: ApprovalHook | None = None,
        logger: Callable[[str], None] | None = None,
    ) -> None:
        self.project_dir = project_dir.resolve()
        self.config = config
        self.workspace_dir = self.project_dir / config.workspace_dir
        self.workspace_dir.mkdir(parents=True, exist_ok=True)

        self.archive = EvolutionaryArchive(self.workspace_dir / "archive.db")
        self.memory = EpisodicMemory(self.workspace_dir / "memory.db")
        self.evaluator = BenchmarkEvaluator(config, self.project_dir / config.benchmark_file)
        self.provider = provider or build_provider(config.llm)
        self.critic = DiagnosticCritic(self.provider)
        self.mutator = CodeMutator(self.provider, entry_function=config.entry_function)
        self.meta = MetaOptimizer(
            self.memory, exploration_weight=config.selection.exploration_weight
        )
        self.approval_hook = approval_hook or default_hitl_gate
        self.log = logger or print
        self.rng = random.Random(config.seed)

    def _bootstrap_seed(self) -> Genome:
        existing = self.archive.get_incumbent()
        if existing is not None:
            return existing

        target_path = self.project_dir / self.config.target_file
        if not target_path.exists():
            raise FileNotFoundError(f"Seed target file not found: {target_path}")

        seed_code = target_path.read_text(encoding="utf-8")
        seed = Genome.create(
            code=seed_code,
            generation=0,
            parent_id=None,
            strategy="seed",
            mutation_summary="Initial baseline implementation",
        )
        seed.eval_summary = self.evaluator.evaluate(seed.code)
        seed.promoted = bool(seed.eval_summary.safety_passed and not seed.eval_summary.error)
        self.archive.save(seed)
        ev = seed.eval_summary
        self.log(
            f"[Gen 000 | SEED] {seed.genome_id} | train={ev.train_score:.4f} "
            f"val={ev.val_score:.4f} holdout={ev.holdout_score:.4f} "
            f"lat={ev.avg_latency_ms:.2f}ms fitness={ev.fitness:.4f}"
        )
        return seed

    def run(self) -> RunReport:
        budget = BudgetTracker(self.config.budget)
        incumbent = self._bootstrap_seed()
        initial_holdout = incumbent.eval_summary.holdout_score if incumbent.eval_summary else 0.0

        all_existing = self.archive.list_all()
        start_gen = max((g.generation for g in all_existing), default=0) + 1
        promotions = 0
        stop_reason = "Completed max_generations"

        try:
            for offset in range(self.config.budget.max_generations):
                gen = start_gen + offset
                budget.check_budget()
                gen_improved = False

                self.log(f"\n--- Generation {gen:03d} (Incumbent: {incumbent.genome_id}) ---")
                for cand_idx in range(self.config.budget.candidates_per_generation):
                    budget.check_budget()

                    parent = self.archive.select_parent(
                        self.rng, elite_ratio=self.config.selection.elite_ratio
                    )
                    allow_crossover = len(self.archive.list_all()) >= 2
                    strategy = self.meta.select_strategy(self.rng, allow_crossover=allow_crossover)
                    second_parent = None
                    if strategy.name == "crossover":
                        pair = self.archive.select_crossover_pair(self.rng)
                        if pair:
                            parent, second_parent = pair

                    lessons = self.memory.recent_lessons(limit=8)

                    # 1. Critic diagnoses parent weaknesses
                    budget.llm_calls += 1
                    hypothesis = self.critic.analyze(parent, strategy.name, lessons)

                    # 2. Mutator synthesizes candidate genome
                    budget.check_budget()
                    budget.llm_calls += 1
                    candidate = self.mutator.mutate(
                        parent=parent,
                        generation=gen,
                        hypothesis=hypothesis,
                        strategy=strategy,
                        lessons=lessons,
                        second_parent=second_parent,
                    )

                    # Skip exact duplicate code already in archive
                    if self.archive.exists_code(candidate.code):
                        self.log(
                            f"  [{cand_idx + 1}] {strategy.name}: duplicate candidate skipped"
                        )
                        self.meta.record_outcome(strategy.name, delta_fitness=-0.01, promoted=False)
                        continue

                    # 3. Sandboxed multi-split evaluation + static safety audit
                    budget.evaluations_run += 1
                    ev = self.evaluator.evaluate(candidate.code)
                    candidate.eval_summary = ev

                    parent_fit = parent.eval_summary.fitness if parent.eval_summary else 0.0
                    delta_fit = ev.fitness - parent_fit

                    # 4. Holdout Gatekeeper + optional Human-in-the-Loop approval
                    promoted, gate_reason = self.evaluator.should_promote(candidate, incumbent)
                    if promoted and self.config.safety.require_human_approval:
                        diff_preview = "".join(
                            difflib.unified_diff(
                                incumbent.code.splitlines(keepends=True),
                                candidate.code.splitlines(keepends=True),
                                fromfile=incumbent.genome_id,
                                tofile=candidate.genome_id,
                            )
                        )
                        if not self.approval_hook(
                            candidate.genome_id, candidate.mutation_summary, diff_preview
                        ):
                            promoted = False
                            gate_reason = "Rejected by human-in-the-loop gate"

                    candidate.promoted = promoted
                    self.archive.save(candidate)

                    # 5. Update Episodic Memory & Recursive Meta-Optimizer
                    if not ev.safety_passed:
                        outcome = "safety_blocked"
                    elif promoted:
                        outcome = "improved"
                    elif delta_fit > 0.0:
                        outcome = "neutral"
                    else:
                        outcome = "regressed"

                    self.memory.record_lesson(
                        Lesson(
                            lesson_id=f"ls_{candidate.genome_id}_{cand_idx}",
                            generation=gen,
                            strategy=strategy.name,
                            outcome=outcome,
                            delta_fitness=delta_fit,
                            summary=f"{candidate.mutation_summary} -> {gate_reason}",
                        )
                    )
                    self.meta.record_outcome(
                        strategy_name=strategy.name,
                        delta_fitness=delta_fit,
                        promoted=promoted,
                        safety_blocked=not ev.safety_passed,
                    )

                    status_tag = "PROMOTED" if promoted else ("BLOCKED" if not ev.safety_passed else "ARCHIVED")
                    self.log(
                        f"  [{cand_idx + 1}] {candidate.genome_id} ({strategy.name}) [{status_tag}] "
                        f"train={ev.train_score:.4f} val={ev.val_score:.4f} "
                        f"holdout={ev.holdout_score:.4f} lat={ev.avg_latency_ms:.2f}ms | {gate_reason}"
                    )

                    if promoted:
                        incumbent = candidate
                        promotions += 1
                        gen_improved = True
                        # Snapshot incumbent into workspace
                        (self.workspace_dir / "best_candidate.py").write_text(
                            incumbent.code, encoding="utf-8"
                        )

                budget.generations_run += 1
                if gen_improved:
                    budget.stagnant_generations = 0
                else:
                    budget.stagnant_generations += 1
                    if budget.should_stop_stagnation():
                        stop_reason = (
                            f"Early stop: no holdout improvement for "
                            f"{self.config.budget.stagnation_patience} generations"
                        )
                        break
        except BudgetExceededError as exc:
            stop_reason = str(exc)

        best = self.archive.get_incumbent() or incumbent
        best_holdout = best.eval_summary.holdout_score if best.eval_summary else 0.0
        report = RunReport(
            generations_completed=budget.generations_run,
            total_candidates=len(self.archive.list_all()),
            promotions=promotions,
            stop_reason=stop_reason,
            initial_holdout=initial_holdout,
            best_holdout=best_holdout,
            best_genome_id=best.genome_id,
        )
        self.log(
            f"\n=== RSI Run Finished ===\n"
            f"Reason: {report.stop_reason}\n"
            f"Best Genome: {report.best_genome_id} | Holdout: {report.initial_holdout:.4f} -> {report.best_holdout:.4f} "
            f"(+{report.best_holdout - report.initial_holdout:.4f}) | Promotions: {report.promotions}"
        )
        return report

    def export_report(self, output_dir: Path) -> tuple[Path, Path]:
        """Export the best verified candidate and a full Markdown + JSON audit report."""
        output_dir.mkdir(parents=True, exist_ok=True)
        best = self.archive.get_incumbent()
        if best is None:
            raise RuntimeError("No promoted incumbent found in archive.")

        best_file = output_dir / self.config.target_file
        best_file.write_text(best.code, encoding="utf-8")

        lineage = self.archive.get_lineage(best.genome_id)
        frontier = self.archive.get_pareto_frontier()
        strategies = self.memory.load_strategies()

        lines = [
            f"# RSI Audit Report — {self.config.project_name}",
            "",
            f"- **Best Genome**: `{best.genome_id}` (Generation {best.generation})",
            f"- **Strategy**: `{best.strategy}`",
            f"- **Summary**: {best.mutation_summary}",
        ]
        if best.eval_summary:
            ev = best.eval_summary
            lines.extend(
                [
                    f"- **Scores**: Train `{ev.train_score:.4f}` | Val `{ev.val_score:.4f}` | Holdout `{ev.holdout_score:.4f}`",
                    f"- **Efficiency**: Avg Latency `{ev.avg_latency_ms:.2f} ms` | AST Complexity `{ev.ast_complexity}` | Lines `{ev.code_lines}`",
                ]
            )

        lines.extend(["", "## Winning Lineage", "", "| Gen | Genome ID | Strategy | Val | Holdout | Latency (ms) | Summary |", "|---:|---|---|---:|---:|---:|---|"])
        for g in lineage:
            ev = g.eval_summary
            lines.append(
                f"| {g.generation} | `{g.genome_id}` | `{g.strategy}` | "
                f"{ev.val_score if ev else 0:.4f} | {ev.holdout_score if ev else 0:.4f} | "
                f"{ev.avg_latency_ms if ev else 0:.2f} | {g.mutation_summary} |"
            )

        lines.extend(["", "## Meta-Optimizer Strategy Performance", "", "| Strategy | Attempts | Successes | Success Rate | Mean ΔFitness |", "|---|---:|---:|---:|---:|"])
        for s in strategies.values():
            lines.append(
                f"| `{s.name}` | {s.attempts} | {s.successes} | {s.success_rate:.1%} | {s.mean_delta:+.4f} |"
            )

        lines.extend(["", f"## Pareto Frontier ({len(frontier)} non-dominated genomes)", ""])
        for g in frontier[:10]:
            ev = g.eval_summary
            lines.append(
                f"- `{g.genome_id}`: holdout={ev.holdout_score if ev else 0:.4f}, "
                f"latency={ev.avg_latency_ms if ev else 0:.2f}ms, complexity={ev.ast_complexity if ev else 0}"
            )

        report_md = output_dir / "rsi_audit_report.md"
        report_md.write_text("\n".join(lines) + "\n", encoding="utf-8")

        report_json = output_dir / "rsi_audit_report.json"
        report_json.write_text(
            json.dumps(
                {
                    "project": self.config.project_name,
                    "best_genome_id": best.genome_id,
                    "lineage": [g.genome_id for g in lineage],
                    "pareto_frontier": [g.genome_id for g in frontier],
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        return best_file, report_md
