"""Rich CLI entrypoint for serving the workbench, running discussions, and inspecting assets."""

from __future__ import annotations

import argparse
import asyncio
import sys

from rich.console import Console
from rich.panel import Panel
from rich.table import Table

from multi_agents.api.app import create_app
from multi_agents.config import AppSettings
from multi_agents.container import AppContainer
from multi_agents.models import SessionRecord

console = Console()


def _cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    settings = AppSettings(
        storage_backend=args.storage,
        default_runtime=args.runtime,
        host=args.host,
        port=args.port,
    )
    container = AppContainer(settings=settings)
    app = create_app(container)
    console.print(
        Panel.fit(
            f"[bold cyan]Multi-Agent Collaboration Workbench[/bold cyan]\n"
            f"URL: [green]http://{args.host}:{args.port}[/green]\n"
            f"Storage: [yellow]{container.store.backend_name}[/yellow] | "
            f"Default Runtime: [magenta]{settings.default_runtime}[/magenta]\n"
            f"Agents: {len(container.store.list_agents())} | "
            f"Public Skills: {len(container.skill_registry.list_skills())}",
            title="Server Starting",
        )
    )
    uvicorn.run(app, host=args.host, port=args.port)
    return 0


def _cmd_list_agents(args: argparse.Namespace) -> int:
    c = AppContainer(AppSettings(storage_backend=args.storage))
    table = Table(title="Configured Agent Roles")
    table.add_column("ID", style="cyan")
    table.add_column("Name", style="bold")
    table.add_column("Stance")
    table.add_column("Runtime")
    table.add_column("Model Tier")
    table.add_column("Permission")
    table.add_column("Skills")
    for ag in c.store.list_agents():
        table.add_row(
            ag.id,
            f"{ag.avatar} {ag.name}",
            ag.stance,
            ag.runtime,
            ag.model_tier,
            ag.permission_mode,
            ", ".join(ag.skills) or "-",
        )
    console.print(table)
    return 0


def _cmd_list_skills(args: argparse.Namespace) -> int:
    c = AppContainer(AppSettings(storage_backend=args.storage))
    table = Table(title="Public Skill Library")
    table.add_column("Skill ID", style="cyan")
    table.add_column("Name", style="bold")
    table.add_column("Source")
    table.add_column("Category")
    table.add_column("Description", max_width=55)
    for sk in c.skill_registry.list_skills(query=args.query):
        table.add_row(sk.id, sk.name, sk.source_name, sk.category, sk.description)
    console.print(table)
    return 0


async def _run_discussion_async(args: argparse.Namespace) -> int:
    settings = AppSettings(storage_backend=args.storage, default_runtime=args.runtime)
    c = AppContainer(settings=settings)
    agent_ids = [x.strip() for x in args.agents.split(",") if x.strip()] if args.agents else [
        "architect",
        "engineer",
        "critic",
        "verifier",
        "moderator",
    ]
    session = SessionRecord(
        title=args.goal[:60],
        goal=args.goal,
        mode=args.mode,
        default_runtime=args.runtime,
        agent_ids=agent_ids,
        max_rounds=args.max_rounds,
    )
    c.store.create_session(session)
    queue = c.orchestrator.subscribe(session.id)

    async def _printer() -> None:
        while True:
            ev = await queue.get()
            etype = ev.get("type")
            if etype == "turn_start":
                console.print(
                    f"\n[bold cyan]>>> Round {ev['round_num']} [{ev['phase']}] "
                    f"{ev.get('agent_avatar', '')} {ev['agent_name']} ({ev['runtime']})[/bold cyan]"
                )
            elif etype == "tool_call":
                console.print(f"  [dim]🔧 Tool: {ev['tool_name']}({ev.get('arguments')})[/dim]")
            elif etype == "message":
                msg = ev["message"]
                console.print(Panel(msg["content"], title=f"{msg['sender_avatar']} {msg['sender_name']}"))
            elif etype == "verification":
                v = ev["verification"]
                color = "green" if v["verdict"] == "PASS" else "yellow"
                console.print(
                    f"  [{color}]✔ Verification {v['verifier_name']} -> {v['target_agent']}: "
                    f"{v['verdict']} ({v['confidence']:.2f}) — {v['summary']}[/{color}]"
                )
            elif etype in {"session_complete", "session_error"}:
                break

    printer_task = asyncio.create_task(_printer())
    final_session = await c.orchestrator.run_session(session.id)
    await asyncio.wait_for(printer_task, timeout=5.0)

    console.print(
        Panel(
            f"Session ID: {final_session.id}\n"
            f"Status: {final_session.status} | Consensus: {final_session.consensus_reached}\n"
            f"Snapshot: {c.store.session_dir(final_session.id)}",
            title="Done",
            border_style="green" if final_session.status == "completed" else "red",
        )
    )
    return 0 if final_session.status == "completed" else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="multi-agents",
        description="Multi-Agent Collaboration & Cross-Verification System CLI",
    )
    parser.add_argument(
        "--storage",
        choices=["sqlite", "json"],
        default="sqlite",
        help="Session persistence backend (default: sqlite)",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_serve = sub.add_parser("serve", help="Start FastAPI server and Web Workbench")
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8765)
    p_serve.add_argument("--runtime", choices=["native_openai", "deepagents"], default="native_openai")

    p_run = sub.add_parser("run", help="Run a multi-agent discussion from CLI")
    p_run.add_argument("--goal", "-g", required=True, help="Task goal for the multi-agent team")
    p_run.add_argument(
        "--mode",
        choices=["propose_verify", "roundtable_debate", "free_chat", "deepagents_supervisor"],
        default="propose_verify",
    )
    p_run.add_argument("--runtime", choices=["native_openai", "deepagents"], default="native_openai")
    p_run.add_argument("--agents", default="", help="Comma-separated agent IDs")
    p_run.add_argument("--max-rounds", type=int, default=4)

    sub.add_parser("list-agents", help="List configured agent roles")

    p_skills = sub.add_parser("list-skills", help="List discovered public skills")
    p_skills.add_argument("--query", "-q", default=None)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "serve":
        return _cmd_serve(args)
    if args.command == "list-agents":
        return _cmd_list_agents(args)
    if args.command == "list-skills":
        return _cmd_list_skills(args)
    if args.command == "run":
        return asyncio.run(_run_discussion_async(args))
    return 1


if __name__ == "__main__":
    sys.exit(main())
