"""Command-line interface for RSI-CLI."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from rsi_cli import __version__
from rsi_cli.config import RSIConfig
from rsi_cli.engine.orchestrator import RSIOrchestrator
from rsi_cli.storage.archive import EvolutionaryArchive
from rsi_cli.storage.memory import EpisodicMemory
from rsi_cli.templates.demo_task import BENCHMARK_TEMPLATE, SEED_SOLVER_TEMPLATE


PROVIDER_DEFAULTS = {
    "mock": ("gemini-2.5-pro", "GEMINI_API_KEY"),
    "gemini": ("gemini-2.5-pro", "GEMINI_API_KEY"),
    "openai": ("", "OPENAI_API_KEY"),
    "research": ("", "OPTIMIZER_API_KEY"),
}


def _configure_provider(cfg: RSIConfig, provider: str, model: str | None = None) -> None:
    if provider != cfg.llm.provider:
        default_model, api_key_env = PROVIDER_DEFAULTS[provider]
        cfg.llm.model = default_model
        cfg.llm.api_key_env = api_key_env
        cfg.llm.base_url = ""
        cfg.llm.timeout_sec = 300.0 if provider == "research" else 60.0
    cfg.llm.provider = provider
    if model is not None:
        cfg.llm.model = model


def _scaffold_project(
    project_dir: Path,
    provider: str = "mock",
    model: str | None = None,
    env_file: str | None = None,
) -> Path:
    project_dir.mkdir(parents=True, exist_ok=True)
    cfg = RSIConfig(project_name=project_dir.name)
    _configure_provider(cfg, provider, model)
    cfg.llm.env_file = env_file or ""
    cfg_path = project_dir / "rsi.config.json"
    cfg.save(cfg_path)

    target_path = project_dir / cfg.target_file
    if not target_path.exists():
        target_path.write_text(SEED_SOLVER_TEMPLATE, encoding="utf-8")

    bench_path = project_dir / cfg.benchmark_file
    if not bench_path.exists():
        bench_path.write_text(BENCHMARK_TEMPLATE, encoding="utf-8")

    return cfg_path


def _load_project(project_dir: Path) -> tuple[Path, RSIConfig]:
    root = project_dir.resolve()
    cfg_path = root / "rsi.config.json"
    if not cfg_path.exists():
        raise FileNotFoundError(
            f"No rsi.config.json found in {root}. Run 'rsi init {project_dir}' first."
        )
    return root, RSIConfig.load(cfg_path)


def cmd_init(args: argparse.Namespace) -> int:
    project_dir = Path(args.path).resolve()
    cfg_path = _scaffold_project(
        project_dir, provider=args.provider, model=args.model, env_file=args.env_file
    )
    print(f"Initialized RSI project in {project_dir}")
    print(f"  - Config:    {cfg_path.name}")
    print("  - Target:    target_solver.py")
    print("  - Benchmark: benchmark.py")
    print(f"\nNext step: {sys.executable} -m rsi_cli run {project_dir}")
    return 0


def cmd_run(args: argparse.Namespace) -> int:
    root, cfg = _load_project(Path(args.path))
    if args.generations is not None:
        cfg.budget.max_generations = args.generations
    if args.candidates is not None:
        cfg.budget.candidates_per_generation = args.candidates
    if args.provider is not None:
        _configure_provider(cfg, args.provider, args.model)
    elif args.model is not None:
        cfg.llm.model = args.model
    if args.env_file is not None:
        cfg.llm.env_file = args.env_file
    if args.hitl:
        cfg.safety.require_human_approval = True

    orch = RSIOrchestrator(project_dir=root, config=cfg)
    orch.run()
    return 0


def cmd_status(args: argparse.Namespace) -> int:
    root, cfg = _load_project(Path(args.path))
    ws = root / cfg.workspace_dir
    archive = EvolutionaryArchive(ws / "archive.db")
    memory = EpisodicMemory(ws / "memory.db")

    genomes = archive.list_all()
    incumbent = archive.get_incumbent()
    frontier = archive.get_pareto_frontier()
    strategies = memory.load_strategies()

    print(f"Project: {cfg.project_name} ({root})")
    print(f"Total evaluated genomes: {len(genomes)} | Pareto frontier: {len(frontier)}")
    if incumbent and incumbent.eval_summary:
        ev = incumbent.eval_summary
        print(
            f"Incumbent: {incumbent.genome_id} (gen {incumbent.generation}, {incumbent.strategy})\n"
            f"  train={ev.train_score:.4f}  val={ev.val_score:.4f}  "
            f"holdout={ev.holdout_score:.4f}  latency={ev.avg_latency_ms:.2f}ms  "
            f"complexity={ev.ast_complexity}"
        )
    else:
        print("Incumbent: None yet (run `rsi run` first)")

    if strategies:
        print("\nMeta-Optimizer Strategy Stats:")
        for s in strategies.values():
            print(
                f"  - {s.name:22s} attempts={s.attempts:2d}  "
                f"success_rate={s.success_rate:5.1%}  mean_delta={s.mean_delta:+.4f}"
            )
    return 0


def cmd_lineage(args: argparse.Namespace) -> int:
    root, cfg = _load_project(Path(args.path))
    archive = EvolutionaryArchive(root / cfg.workspace_dir / "archive.db")
    target_id = args.genome_id
    if not target_id:
        incumbent = archive.get_incumbent()
        if not incumbent:
            print("No incumbent found in archive.")
            return 1
        target_id = incumbent.genome_id

    chain = archive.get_lineage(target_id)
    if not chain:
        print(f"Genome '{target_id}' not found.")
        return 1

    print(f"Evolutionary Lineage for {target_id}:")
    for idx, g in enumerate(chain):
        prefix = "  " * idx + ("└─ " if idx > 0 else "")
        ev = g.eval_summary
        score_str = (
            f"val={ev.val_score:.4f} holdout={ev.holdout_score:.4f} lat={ev.avg_latency_ms:.2f}ms"
            if ev
            else "un-evaluated"
        )
        tag = " [PROMOTED]" if g.promoted else ""
        print(f"{prefix}Gen {g.generation:03d} | {g.genome_id} ({g.strategy}){tag} | {score_str}")
        print(f"{'  ' * (idx + 1)}summary: {g.mutation_summary}")
    return 0


def cmd_export(args: argparse.Namespace) -> int:
    root, cfg = _load_project(Path(args.path))
    orch = RSIOrchestrator(project_dir=root, config=cfg)
    out_dir = Path(args.output).resolve() if args.output else (root / "rsi_export")
    best_file, report_md = orch.export_report(out_dir)
    print(f"Exported verified incumbent: {best_file}")
    print(f"Exported audit report:       {report_md}")
    return 0


def cmd_demo(args: argparse.Namespace) -> int:
    demo_dir = Path(args.path).resolve()
    _scaffold_project(demo_dir, provider="mock")
    cfg = RSIConfig.load(demo_dir / "rsi.config.json")
    cfg.budget.max_generations = args.generations
    cfg.budget.candidates_per_generation = 2
    cfg.save(demo_dir / "rsi.config.json")

    orch = RSIOrchestrator(project_dir=demo_dir, config=cfg)
    orch.run()
    best_file, report_md = orch.export_report(demo_dir / "export")
    print(f"\nDemo artifacts exported:\n  - {best_file}\n  - {report_md}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="rsi",
        description="RSI-CLI: Safety-guarded Recursive Self-Improvement Framework",
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    p_init = sub.add_parser("init", help="Scaffold a new RSI project workspace")
    p_init.add_argument("path", nargs="?", default=".", help="Project directory")
    p_init.add_argument(
        "--provider", default="research", choices=["mock", "gemini", "openai", "research"]
    )
    p_init.add_argument("--model", default=None, help="Override the provider's default model")
    p_init.add_argument("--env-file", default=None, help="Path to a research-cli compatible .env")
    p_init.set_defaults(func=cmd_init)

    p_run = sub.add_parser("run", help="Run the recursive self-improvement loop")
    p_run.add_argument("path", nargs="?", default=".", help="Project directory")
    p_run.add_argument("-g", "--generations", type=int, default=None)
    p_run.add_argument("-c", "--candidates", type=int, default=None)
    p_run.add_argument(
        "--provider", choices=["mock", "gemini", "openai", "research"], default=None
    )
    p_run.add_argument("--model", default=None)
    p_run.add_argument("--env-file", default=None, help="Path to a research-cli compatible .env")
    p_run.add_argument("--hitl", action="store_true", help="Require human approval before promotion")
    p_run.set_defaults(func=cmd_run)

    p_status = sub.add_parser("status", help="Inspect archive, incumbent, and meta-optimizer stats")
    p_status.add_argument("path", nargs="?", default=".", help="Project directory")
    p_status.set_defaults(func=cmd_status)

    p_lin = sub.add_parser("lineage", help="Display evolutionary ancestry tree")
    p_lin.add_argument("path", nargs="?", default=".", help="Project directory")
    p_lin.add_argument("--genome-id", default=None, help="Specific genome ID (defaults to incumbent)")
    p_lin.set_defaults(func=cmd_lineage)

    p_exp = sub.add_parser("export", help="Export best verified candidate and audit report")
    p_exp.add_argument("path", nargs="?", default=".", help="Project directory")
    p_exp.add_argument("-o", "--output", default=None, help="Output directory")
    p_exp.set_defaults(func=cmd_export)

    p_demo = sub.add_parser("demo", help="Run a self-contained offline RSI demo")
    p_demo.add_argument("path", nargs="?", default=".rsi_demo", help="Demo workspace directory")
    p_demo.add_argument("-g", "--generations", type=int, default=4)
    p_demo.set_defaults(func=cmd_demo)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
