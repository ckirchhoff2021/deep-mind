"""Rich CLI & Interactive REPL entrypoint (`mas`) for autonomous multi-agent execution."""

from __future__ import annotations

import argparse
import asyncio
import signal
import sys
from pathlib import Path
from typing import Any

from rich.console import Console
from rich.markdown import Markdown
from rich.panel import Panel
from rich.table import Table

from multi_agents.api.app import create_app
from multi_agents.config import AppSettings
from multi_agents.container import AppContainer
from multi_agents.models import CreateKnowledgeBaseRequest, HumanInterjectRequest, SessionRecord

console = Console()

KNOWN_SUBCOMMANDS = {
    "auto",
    "repl",
    "resume",
    "sessions",
    "inspect",
    "catalog",
    "kb",
    "mlx",
    "serve",
    "run",
    "list-agents",
    "list-skills",
}


def _render_plan_table(session: SessionRecord, c: AppContainer) -> None:
    if not session.plan:
        console.print("[yellow]当前会话尚无里程碑计划。[/yellow]")
        return
    table = Table(title=f"Execution Plan (rev {session.plan.revision}) — {session.id}")
    table.add_column("ID", style="cyan")
    table.add_column("里程碑", style="bold")
    table.add_column("状态")
    table.add_column("执行角色")
    table.add_column("独立验证角色")
    table.add_column("尝试次数")
    status_style = {
        "completed": "[green]COMPLETED[/green]",
        "in_progress": "[cyan]IN_PROGRESS[/cyan]",
        "blocked": "[red]BLOCKED[/red]",
        "pending": "[dim]PENDING[/dim]",
    }
    for m in session.plan.milestones:
        table.add_row(
            m.id,
            m.title,
            status_style.get(m.status, m.status),
            ", ".join(m.assigned_agent_ids),
            ", ".join(m.verifier_agent_ids),
            str(m.attempts),
        )
    console.print(table)
    if session.plan.rationale:
        console.print(f"[dim]规划说明：{session.plan.rationale}[/dim]")


def _render_session_roles(session: SessionRecord, c: AppContainer) -> None:
    dyn_ids = {r.id for r in session.dynamic_roles}
    agent_map = c.orchestrator.get_session_agent_map(session)
    table = Table(title=f"Active Roles ({session.runtime_strategy}) — {session.id}")
    table.add_column("ID", style="cyan")
    table.add_column("角色", style="bold")
    table.add_column("来源")
    table.add_column("立场")
    table.add_column("实际运行时")
    table.add_column("权限")
    table.add_column("技能")
    for aid in session.agent_ids:
        ag = agent_map.get(aid)
        if ag is None:
            continue
        rt = c.orchestrator.resolve_agent_runtime_name(session, ag)
        table.add_row(
            ag.id,
            f"{ag.avatar} {ag.name}",
            "[magenta]动态/定制[/magenta]" if ag.id in dyn_ids else "常驻库",
            ag.stance,
            rt,
            ag.permission_mode,
            ", ".join(ag.skills) or "-",
        )
    console.print(table)


async def _cli_event_printer(ev: dict[str, Any]) -> None:
    etype = ev.get("type")
    if etype == "milestone_start":
        m = ev["milestone"]
        console.print(
            Panel(
                f"[bold]{m['title']}[/bold]\n{m['objective']}\n"
                f"[dim]执行：{', '.join(m['assigned_agent_ids'])} | 验证：{', '.join(m['verifier_agent_ids'])}[/dim]",
                title=f"Milestone [{m['id']}] Started",
                border_style="cyan",
            )
        )
    elif etype == "milestone_complete":
        m = ev["milestone"]
        console.print(f"[bold green]✔ Milestone [{m['id']}] {m['title']} — 验收通过！[/bold green]")
    elif etype == "plan_updated":
        new_role = ev.get("new_role")
        extra = f" | 新增角色: @{new_role['id']} ({new_role['name']})" if new_role else ""
        console.print(f"[bold yellow]↻ 自动重规划 [{ev.get('milestone_id')}]: {ev.get('summary')}{extra}[/bold yellow]")
    elif etype == "turn_start":
        console.print(
            f"\n[bold cyan]>>> Round {ev['round_num']} [{ev['phase']}] "
            f"{ev.get('agent_avatar', '')} {ev['agent_name']} ({ev['runtime']})[/bold cyan]"
        )
    elif etype == "tool_call":
        console.print(f"  [dim]🔧 Tool: {ev['tool_name']}({ev.get('arguments')})[/dim]")
    elif etype == "message":
        msg = ev["message"]
        if msg.get("sender_type") == "human":
            return
        console.print(
            Panel(
                Markdown(msg["content"] or ""),
                title=f"{msg['sender_avatar']} {msg['sender_name']} (@{msg['sender_id']}) · {msg.get('runtime_used') or ''}",
            )
        )
    elif etype == "verification":
        v = ev["verification"]
        color = "green" if v["verdict"] == "PASS" else ("red" if v["verdict"] == "DISPUTE" else "yellow")
        console.print(
            f"  [{color}]🧪 交叉验证 {v['verifier_name']} -> @{v['target_agent']}: "
            f"{v['verdict']} ({v['confidence']:.2f}) — {v['summary']}[/{color}]"
        )
    elif etype == "session_paused":
        console.print(f"\n[bold yellow]⏸ 已暂停：{ev.get('reason')}[/bold yellow]")
    elif etype == "session_error":
        console.print(f"\n[bold red]✖ 执行出错：{ev.get('error')}[/bold red]")


async def _run_with_graceful_sigint(coro, cancel_event: asyncio.Event):
    loop = asyncio.get_running_loop()
    installed = False

    def _on_sigint() -> None:
        if not cancel_event.is_set():
            console.print("\n[yellow]收到 Ctrl+C，正在等待当前步骤优雅落盘 Checkpoint...[/yellow]")
            cancel_event.set()

    try:
        loop.add_signal_handler(signal.SIGINT, _on_sigint)
        installed = True
    except (NotImplementedError, RuntimeError):
        pass

    try:
        return await coro
    finally:
        if installed:
            loop.remove_signal_handler(signal.SIGINT)


def _load_goal_text(goal: str | None, goal_file: str | None) -> str:
    if goal_file:
        path = Path(goal_file).expanduser().resolve()
        if not path.exists():
            raise FileNotFoundError(f"Goal file not found: {goal_file}")
        return path.read_text(encoding="utf-8").strip()
    if goal:
        return goal.strip()
    raise ValueError("Please provide either a goal string or --goal-file.")


async def _cmd_auto_async(args: argparse.Namespace) -> int:
    goal_text = _load_goal_text(args.goal, args.goal_file)
    settings = AppSettings(storage_backend=args.storage)
    c = AppContainer(settings=settings)

    console.print("[bold cyan]正在调用 Meta-Planner 拆解复杂任务并设计阶段角色...[/bold cyan]")
    session = await c.autonomous_runner.prepare_session(
        goal=goal_text,
        runtime_strategy=args.runtime,
        workdir=args.workdir,
        output_dir=args.output_dir,
        apply_verified=args.apply_verified,
        roles_file=args.roles_file,
        max_cycles=args.max_cycles,
        max_tool_steps=args.max_tool_steps,
        max_milestones=args.max_milestones,
    )
    _render_plan_table(session, c)
    _render_session_roles(session, c)

    if args.confirm_plan:
        ans = console.input("[bold]按 Enter 开始执行，输入 n 仅保存计划退出: [/bold]").strip().lower()
        if ans == "n":
            console.print(f"计划已保存，后续可执行: [green]mas resume {session.id}[/green]")
            return 0

    cancel = asyncio.Event()
    final = await _run_with_graceful_sigint(
        c.autonomous_runner.execute_session(
            session.id,
            max_cycles=args.max_cycles,
            max_minutes=args.max_minutes,
            stall_threshold=args.stall_threshold,
            cancel_event=cancel,
            on_event=_cli_event_printer,
        ),
        cancel,
    )
    _print_final_banner(final, c)
    return 0 if final.status in {"completed", "paused"} else 1


async def _cmd_resume_async(args: argparse.Namespace) -> int:
    settings = AppSettings(storage_backend=args.storage)
    c = AppContainer(settings=settings)
    session = c.store.get_session(args.session_id)
    if session is None:
        console.print(f"[red]未找到会话：{args.session_id}[/red]")
        return 1

    _render_plan_table(session, c)
    cancel = asyncio.Event()
    final = await _run_with_graceful_sigint(
        c.autonomous_runner.execute_session(
            session.id,
            max_cycles=args.max_cycles,
            max_minutes=args.max_minutes,
            cancel_event=cancel,
            on_event=_cli_event_printer,
        ),
        cancel,
    )
    _print_final_banner(final, c)
    return 0 if final.status in {"completed", "paused"} else 1


def _print_final_banner(session: SessionRecord, c: AppContainer) -> None:
    sdir = c.store.session_dir(session.id)
    lines = [
        f"Session ID: [cyan]{session.id}[/cyan]",
        f"Status: [bold]{session.status}[/bold] | Consensus: {session.consensus_reached} | Rounds: {session.current_round}",
        f"Deliverables Dir: {sdir / 'deliverables'}",
    ]
    if session.output_dir:
        lines.append(f"Mirrored Output Dir: {session.output_dir}")
    if session.status == "paused":
        lines.append(f"Resume Command: [green]mas resume {session.id}[/green]")
    if session.deliverables:
        lines.append("Files: " + ", ".join(session.deliverables[:12]))
    console.print(
        Panel(
            "\n".join(lines),
            title="Autonomous Run Summary",
            border_style="green" if session.status == "completed" else "yellow",
        )
    )


async def handle_repl_command(
    raw_line: str,
    *,
    container: AppContainer,
    active_session_id: str | None,
    runtime_strategy: str,
    workdir: str | None,
    roles_file: str | None,
    output_dir: str | None,
    max_cycles: int,
    max_minutes: float,
    auto_execute: bool = True,
) -> tuple[str | None, bool, str]:
    """Process one REPL input line. Returns (active_session_id, should_exit, feedback_text)."""
    line = raw_line.strip()
    if not line:
        return active_session_id, False, ""

    if line in {"/exit", "/quit", "exit", "quit"}:
        return active_session_id, True, "已退出交互终端。"

    if line == "/help":
        help_text = (
            "可用斜杠命令：\n"
            "  <直接输入任务描述>      由 Meta-Planner 拆解里程碑、动态设计角色并持续执行\n"
            "  /plan                   查看当前任务的里程碑进度与验收标准\n"
            "  /roles                  查看当前参会角色（常驻 vs 动态角色与所用运行时）\n"
            "  /add-role <描述>        动态设计并追加一个新专项角色到当前任务\n"
            "  /save-role <agent_id>   将动态生成的临时角色收藏保存到常驻角色库\n"
            "  /steer <指令>           发送人类干预指导并继续推进当前任务\n"
            "  /resume                 继续执行暂停或未完成的里程碑\n"
            "  /deliverables           列出已验证通过的交付产物\n"
            "  /apply                  将已验证通过的共享产物同步写回 --workdir\n"
            "  /kb <关键词>            直接检索外接知识库（含 deep-research）\n"
            "  /catalog                刷新并查看统一能力清单文件（configs/capabilities_catalog.yaml）\n"
            "  /status                 查看当前会话状态摘要\n"
            "  /exit                   退出终端"
        )
        console.print(Panel(help_text, title="mas REPL Help"))
        return active_session_id, False, help_text

    if line.startswith("/catalog"):
        data = container.sync_capabilities_catalog()
        msg = (
            f"统一能力清单已同步至：{container.catalog_mgr.catalog_path}\n"
            f"技能: {data['summary']['skills_count']} | 内置工具: {data['summary']['builtin_tools_count']} | "
            f"外部工具: {data['summary']['external_tools_count']} | 知识库: {data['summary']['knowledge_bases_count']}"
        )
        console.print(Panel(msg, title="Capabilities Catalog"))
        return active_session_id, False, msg

    if line.startswith("/kb"):
        query = line[3:].strip()
        if not query:
            docs = container.kb_manager.list_docs()
            msg = f"已索引知识库文档共 {len(docs)} 篇：\n" + "\n".join(
                f"- [{d.kb_id}] {d.rel_path} — {d.title}" for d in docs[:25]
            )
            console.print(Panel(msg, title="Knowledge Base Docs"))
            return active_session_id, False, msg
        hits = container.kb_manager.search(query, top_k=5)
        if not hits:
            msg = f"知识库中未检索到与 '{query}' 相关的文档。"
            console.print(f"[yellow]{msg}[/yellow]")
            return active_session_id, False, msg
        lines = [
            f"- [{h['kb_id']}] {h['rel_path']} ({h['title']}, score={h['score']})\n  {(h['snippets'][0] if h['snippets'] else '')}"
            for h in hits
        ]
        msg = "\n".join(lines)
        console.print(Panel(msg, title=f"KB Search: {query}"))
        return active_session_id, False, msg

    # Commands requiring an active session
    if line.startswith("/"):
        if not active_session_id:
            msg = "当前没有活跃任务，请直接输入一个复杂任务目标或通过 --session-id 载入会话。"
            console.print(f"[yellow]{msg}[/yellow]")
            return active_session_id, False, msg

        session = container.store.get_session(active_session_id)
        if session is None:
            return None, False, "会话不存在。"

        if line == "/plan":
            _render_plan_table(session, container)
            return active_session_id, False, "rendered plan"

        if line == "/roles":
            _render_session_roles(session, container)
            return active_session_id, False, "rendered roles"

        if line == "/status":
            _print_final_banner(session, container)
            return active_session_id, False, session.status

        if line.startswith("/add-role "):
            desc = line[len("/add-role ") :].strip()
            role = await container.autonomous_runner.add_dynamic_role_to_session(session.id, desc)
            msg = f"已动态设计并加入角色：@{role.id} ({role.name} · stance={role.stance} · perm={role.permission_mode})"
            console.print(f"[green]{msg}[/green]")
            return active_session_id, False, msg

        if line.startswith("/save-role "):
            aid = line[len("/save-role ") :].strip().lstrip("@")
            saved = container.autonomous_runner.promote_dynamic_role(session.id, aid)
            msg = f"已将动态角色 @{saved.id} ({saved.name}) 永久保存到常驻角色库。"
            console.print(f"[green]{msg}[/green]")
            return active_session_id, False, msg

        if line == "/deliverables":
            msg = "已归档交付物：\n" + ("\n".join(f"- {d}" for d in session.deliverables) or "暂无")
            console.print(Panel(msg, title="Deliverables"))
            return active_session_id, False, msg

        if line == "/apply":
            applied = container.autonomous_runner.apply_session_deliverables(session.id)
            msg = f"已将 {len(applied)} 个验收集结产物同步写回 {session.workdir}：" + ", ".join(applied)
            console.print(f"[green]{msg}[/green]")
            return active_session_id, False, msg

        if line.startswith("/steer "):
            text = line[len("/steer ") :].strip()
            await container.orchestrator.interject_human(
                session.id,
                HumanInterjectRequest(content=text, resume_discussion=False),
            )
            if auto_execute:
                cancel = asyncio.Event()
                final = await _run_with_graceful_sigint(
                    container.autonomous_runner.execute_session(
                        session.id,
                        max_cycles=max_cycles,
                        max_minutes=max_minutes,
                        cancel_event=cancel,
                        on_event=_cli_event_printer,
                    ),
                    cancel,
                )
                _print_final_banner(final, container)
            return active_session_id, False, "steered"

        if line == "/resume":
            if auto_execute:
                cancel = asyncio.Event()
                final = await _run_with_graceful_sigint(
                    container.autonomous_runner.execute_session(
                        session.id,
                        max_cycles=max_cycles,
                        max_minutes=max_minutes,
                        cancel_event=cancel,
                        on_event=_cli_event_printer,
                    ),
                    cancel,
                )
                _print_final_banner(final, container)
            return active_session_id, False, "resumed"

        msg = f"未知命令：{line}（输入 /help 查看帮助）"
        console.print(f"[yellow]{msg}[/yellow]")
        return active_session_id, False, msg

    # Plain natural language input -> create a new planned autonomous session and run it!
    console.print("[bold cyan]正在拆解复杂任务并设计专属阶段角色...[/bold cyan]")
    session = await container.autonomous_runner.prepare_session(
        goal=line,
        runtime_strategy=runtime_strategy,  # type: ignore[arg-type]
        workdir=workdir,
        output_dir=output_dir,
        roles_file=roles_file,
        max_cycles=max_cycles,
    )
    _render_plan_table(session, container)
    _render_session_roles(session, container)

    if auto_execute:
        cancel = asyncio.Event()
        final = await _run_with_graceful_sigint(
            container.autonomous_runner.execute_session(
                session.id,
                max_cycles=max_cycles,
                max_minutes=max_minutes,
                cancel_event=cancel,
                on_event=_cli_event_printer,
            ),
            cancel,
        )
        _print_final_banner(final, container)
    return session.id, False, session.id


async def _cmd_repl_async(args: argparse.Namespace) -> int:
    settings = AppSettings(storage_backend=args.storage)
    c = AppContainer(settings=settings)
    active_sid: str | None = args.session_id

    console.print(
        Panel.fit(
            f"[bold cyan]mas — 自治多 Agent 长任务终端[/bold cyan]\n"
            f"Runtime: [magenta]{args.runtime}[/magenta] | Workdir: [green]{args.workdir or '独立沙箱'}[/green]\n"
            f"Knowledge Bases: {len(c.kb_manager.list_kbs())} | Public Skills: {len(c.skill_registry.list_skills())}\n"
            f"直接输入复杂任务即可自动拆解里程碑、动态设计角色并持续验收执行；输入 [bold]/help[/bold] 查看斜杠命令。",
            title="Interactive REPL",
        )
    )

    while True:
        try:
            prompt_prefix = f"[bold cyan]mas({active_sid or 'new'})>[/bold cyan] "
            raw = console.input(prompt_prefix)
        except (EOFError, KeyboardInterrupt):
            console.print("\n已退出。")
            return 0

        try:
            active_sid, should_exit, _ = await handle_repl_command(
                raw,
                container=c,
                active_session_id=active_sid,
                runtime_strategy=args.runtime,
                workdir=args.workdir,
                roles_file=args.roles_file,
                output_dir=args.output_dir,
                max_cycles=args.max_cycles,
                max_minutes=args.max_minutes,
                auto_execute=True,
            )
            if should_exit:
                return 0
        except Exception as exc:
            console.print(f"[red]命令执行出错：{exc}[/red]")


def _cmd_sessions(args: argparse.Namespace) -> int:
    c = AppContainer(AppSettings(storage_backend=args.storage))
    table = Table(title="Multi-Agent Sessions")
    table.add_column("Session ID", style="cyan")
    table.add_column("标题", max_width=40)
    table.add_column("模式")
    table.add_column("运行时")
    table.add_column("状态")
    table.add_column("进度")
    for s in c.store.list_sessions():
        ms_info = ""
        if s.plan:
            done_ms = sum(1 for m in s.plan.milestones if m.status == "completed")
            ms_info = f"MS {done_ms}/{len(s.plan.milestones)} · R{s.current_round}"
        else:
            ms_info = f"R{s.current_round}/{s.max_rounds}"
        table.add_row(s.id, s.title, s.mode, s.runtime_strategy, s.status, ms_info)
    console.print(table)
    return 0


def _cmd_inspect(args: argparse.Namespace) -> int:
    c = AppContainer(AppSettings(storage_backend=args.storage))
    s = c.store.get_session(args.session_id)
    if s is None:
        console.print(f"[red]未找到会话：{args.session_id}[/red]")
        return 1
    _print_final_banner(s, c)
    _render_plan_table(s, c)
    _render_session_roles(s, c)
    return 0


def _cmd_catalog(args: argparse.Namespace) -> int:
    c = AppContainer(AppSettings(storage_backend=args.storage))
    data = c.sync_capabilities_catalog()
    path = c.catalog_mgr.catalog_path
    console.print(
        Panel(
            f"统一能力清单文件：[green]{path}[/green]\n"
            f"- 公共技能：{data['summary']['skills_count']}\n"
            f"- 内置工具：{data['summary']['builtin_tools_count']}\n"
            f"- 外部工具：{data['summary']['external_tools_count']}\n"
            f"- 外接知识库：{data['summary']['knowledge_bases_count']}",
            title="Unified Capabilities Catalog",
        )
    )
    if args.show:
        console.print(path.read_text(encoding="utf-8"))
    return 0


def _cmd_kb(args: argparse.Namespace) -> int:
    c = AppContainer(AppSettings(storage_backend=args.storage))
    if args.add_name and args.add_path:
        kb = c.kb_manager.add_kb(
            CreateKnowledgeBaseRequest(
                name=args.add_name,
                location=args.add_path,
                description=args.add_desc or "",
            )
        )
        c.sync_capabilities_catalog()
        console.print(f"[green]已接入外部知识库：{kb.id} ({kb.name})，共索引 {kb.doc_count} 篇文档。[/green]")
        return 0

    if args.search:
        hits = c.kb_manager.search(args.search, top_k=args.top_k)
        table = Table(title=f"Knowledge Base Search: {args.search}")
        table.add_column("KB", style="cyan")
        table.add_column("文档路径")
        table.add_column("标题", style="bold")
        table.add_column("相关度")
        table.add_column("摘录", max_width=55)
        for h in hits:
            table.add_row(
                h["kb_id"],
                h["rel_path"],
                h["title"],
                str(h["score"]),
                h["snippets"][0] if h["snippets"] else "",
            )
        console.print(table)
        return 0

    table = Table(title="Connected External Knowledge Bases")
    table.add_column("KB ID", style="cyan")
    table.add_column("名称", style="bold")
    table.add_column("文档数")
    table.add_column("路径")
    for kb in c.kb_manager.list_kbs():
        table.add_row(kb.id, kb.name, str(kb.doc_count), kb.location)
    console.print(table)
    return 0


def _cmd_mlx(args: argparse.Namespace) -> int:
    c = AppContainer(AppSettings(storage_backend=args.storage))
    if args.action == "start":
        st = c.mlx_manager.start(
            args.variant,
            backend=args.backend,
            port=args.port,
            thinking=args.thinking,
            mtp=not args.no_mtp,
        )
        console.print(
            f"[green]已拉起本地 MLX 模型 {st['display_name']}（{st['backend']}）[/green]\n"
            f"Endpoint: [cyan]{st['base_url']}[/cyan] | 状态: {st['state']} | PID: {st['pid']}"
        )
        return 0
    if args.action == "stop":
        st = c.mlx_manager.stop(args.variant)
        console.print(f"[yellow]已停止本地 MLX 模型 {st['display_name']}（当前状态：{st['state']}）[/yellow]")
        return 0

    table = Table(title="Local Apple Silicon MLX Models (Qwen3.5)")
    table.add_column("Variant", style="cyan")
    table.add_column("Model", style="bold")
    table.add_column("Tier")
    table.add_column("Status")
    table.add_column("Endpoint")
    table.add_column("Memory / Speed")
    for m in c.mlx_manager.list_status():
        color = "green" if m["state"] == "running" else ("yellow" if m["state"] == "starting" else "dim")
        table.add_row(
            m["variant"],
            m["display_name"],
            m["tier_name"],
            f"[{color}]{m['state']}[/{color}]",
            m["base_url"],
            f"{m['peak_memory']} · {m['speed_hint']}",
        )
    console.print(table)
    return 0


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
            f"Skills: {len(container.skill_registry.list_skills())} | "
            f"Knowledge Bases: {len(container.kb_manager.list_kbs())}",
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
        runtime_strategy=args.runtime,
        agent_ids=agent_ids,
        max_rounds=args.max_rounds,
    )
    c.store.create_session(session)
    queue = c.orchestrator.subscribe(session.id)

    async def _printer() -> None:
        while True:
            ev = await queue.get()
            await _cli_event_printer(ev)
            if ev.get("type") in {"session_complete", "session_error"}:
                break

    printer_task = asyncio.create_task(_printer())
    final_session = await c.orchestrator.run_session(session.id)
    await asyncio.wait_for(printer_task, timeout=5.0)
    _print_final_banner(final_session, c)
    return 0 if final_session.status == "completed" else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="mas",
        description="Autonomous Multi-Agent Collaboration & Cross-Verification CLI",
    )
    parser.add_argument(
        "--storage",
        choices=["sqlite", "json"],
        default="sqlite",
        help="Session persistence backend (default: sqlite)",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    # Autonomous continuous execution
    p_auto = sub.add_parser("auto", help="Autonomous milestone-driven continuous execution with dynamic roles")
    p_auto.add_argument("goal", nargs="?", default=None, help="Complex task goal")
    p_auto.add_argument("--goal-file", default=None, help="Read task goal from a Markdown/text file")
    p_auto.add_argument("--runtime", choices=["hybrid", "native_openai", "deepagents"], default="hybrid")
    p_auto.add_argument("--workdir", default=None, help="Read-only mounted target project directory")
    p_auto.add_argument("--output-dir", default=None, help="Mirror verified deliverables to this directory")
    p_auto.add_argument("--apply-verified", action="store_true", help="Copy verified shared artifacts back to --workdir after PASS")
    p_auto.add_argument("--roles-file", default=None, help="Load custom project roles YAML/JSON file")
    p_auto.add_argument("--max-cycles", type=int, default=30, help="Max execution/verification cycles (0 = unlimited)")
    p_auto.add_argument("--max-minutes", type=float, default=60.0, help="Max wall-clock minutes (0 = unlimited)")
    p_auto.add_argument("--max-tool-steps", type=int, default=10)
    p_auto.add_argument("--max-milestones", type=int, default=5)
    p_auto.add_argument("--stall-threshold", type=int, default=3)
    p_auto.add_argument("--confirm-plan", action="store_true", help="Pause after planning for confirmation")

    # Interactive REPL
    p_repl = sub.add_parser("repl", help="Interactive terminal REPL with /plan, /roles, /add-role, /steer, /kb")
    p_repl.add_argument("--runtime", choices=["hybrid", "native_openai", "deepagents"], default="hybrid")
    p_repl.add_argument("--workdir", default=None)
    p_repl.add_argument("--output-dir", default=None)
    p_repl.add_argument("--roles-file", default=None)
    p_repl.add_argument("--session-id", default=None, help="Attach to an existing session inside REPL")
    p_repl.add_argument("--max-cycles", type=int, default=30)
    p_repl.add_argument("--max-minutes", type=float, default=60.0)

    # Resume checkpoint
    p_res = sub.add_parser("resume", help="Resume a paused/stopped autonomous session from its exact milestone")
    p_res.add_argument("session_id")
    p_res.add_argument("--max-cycles", type=int, default=30)
    p_res.add_argument("--max-minutes", type=float, default=60.0)

    sub.add_parser("sessions", help="List all recorded sessions and milestone progress")

    p_ins = sub.add_parser("inspect", help="Inspect milestones, dynamic roles, and deliverables of a session")
    p_ins.add_argument("session_id")

    p_cat = sub.add_parser("catalog", help="Refresh and inspect the unified configs/capabilities_catalog.yaml file")
    p_cat.add_argument("--show", action="store_true", help="Print the full YAML catalog to stdout")

    p_kb = sub.add_parser("kb", help="List, search, or connect external local knowledge bases")
    p_kb.add_argument("--search", "-s", default=None, help="Search across connected knowledge bases")
    p_kb.add_argument("--top-k", type=int, default=5)
    p_kb.add_argument("--add-name", default=None, help="Name for a new external knowledge base")
    p_kb.add_argument("--add-path", default=None, help="Local directory path for a new external knowledge base")
    p_kb.add_argument("--add-desc", default="")

    # Local MLX 4B/9B model manager
    p_mlx = sub.add_parser("mlx", help="Manage local Apple Silicon MLX Qwen3.5 (4B / 9B) inference servers")
    p_mlx.add_argument("action", choices=["status", "start", "stop"], default="status", nargs="?")
    p_mlx.add_argument("variant", choices=["4b", "9b"], default="4b", nargs="?")
    p_mlx.add_argument("--backend", choices=["optiq", "mlx-lm"], default="optiq")
    p_mlx.add_argument("--port", type=int, default=None)
    p_mlx.add_argument("--thinking", action="store_true")
    p_mlx.add_argument("--no-mtp", action="store_true")

    # Web server
    p_serve = sub.add_parser("serve", help="Start FastAPI server and Web Workbench")
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8788)
    p_serve.add_argument("--runtime", choices=["native_openai", "deepagents"], default="native_openai")

    # Classic fixed-round discussion
    p_run = sub.add_parser("run", help="Run a classic multi-agent discussion session")
    p_run.add_argument("--goal", "-g", required=True)
    p_run.add_argument(
        "--mode",
        choices=["propose_verify", "roundtable_debate", "free_chat", "deepagents_supervisor"],
        default="propose_verify",
    )
    p_run.add_argument("--runtime", choices=["native_openai", "deepagents"], default="native_openai")
    p_run.add_argument("--agents", default="")
    p_run.add_argument("--max-rounds", type=int, default=4)

    sub.add_parser("list-agents", help="List configured agent roles")

    p_skills = sub.add_parser("list-skills", help="List discovered public skills")
    p_skills.add_argument("--query", "-q", default=None)

    return parser


def _print_chinese_help() -> None:
    table = Table(title="mas — 自治多 Agent 协作与交叉验证 CLI 基础命令速查")
    table.add_column("命令", style="cyan", no_wrap=True)
    table.add_column("作用说明")
    table.add_column("示例", style="dim")

    rows = [
        ("mas auto <任务>", "无人值守持续执行（自动拆里程碑 + 动态设计角色 + 交叉验证）", 'mas auto "设计任务队列" --runtime hybrid'),
        ("mas repl", "交互式终端（支持 /plan /roles /add-role /steer /kb /catalog）", "mas repl --workdir . --runtime hybrid"),
        ("mas resume <id>", "从暂停/Ctrl+C 中断的里程碑无损续跑", "mas resume sess-xxxxxxxxxx"),
        ("mas sessions", "查看全部历史会话与里程碑进度", "mas sessions"),
        ("mas inspect <id>", "查看指定会话的里程碑、动态角色与交付物", "mas inspect sess-xxxxxxxxxx"),
        ("mas list-agents", "列出当前常驻 Agent 角色", "mas list-agents"),
        ("mas list-skills", "列出全部公共技能（含 research-cli/skills）", "mas list-skills -q verify"),
        ("mas catalog", "刷新并查看统一能力清单（技能+工具+知识库）", "mas catalog --show"),
        ("mas kb", "查看、检索或接入本地外部知识库", 'mas kb --search "KV-Cache"'),
        ("mas mlx", "管理本地 Qwen3.5 MLX 模型（4B / 9B 一键启停）", "mas mlx start 4b / mas mlx status"),
        ("mas run", "经典固定轮次多 Agent 讨论", 'mas run -g "讨论方案" --mode roundtable_debate'),
        ("mas serve", "启动 FastAPI + Web 可视化工作台", "mas serve --port 8788"),
        ("mas help [子命令]", "查看总帮助或某个子命令的详细参数", "mas help auto"),
    ]
    for cmd, desc, ex in rows:
        table.add_row(cmd, desc, ex)
    console.print(table)
    console.print(
        "[dim]提示：直接输入 `mas \"复杂任务描述\"` 会快捷等同于 `mas auto \"复杂任务描述\"`；"
        "全局参数 `--storage json` 可切换为纯 JSON 文件存储。[/dim]"
    )


def main(argv: list[str] | None = None) -> int:
    raw_argv = list(sys.argv[1:] if argv is None else argv)

    # Handle bare `mas` and `mas help [subcommand]` cleanly without invoking Meta-Planner
    if not raw_argv:
        _print_chinese_help()
        return 0
    if raw_argv[0] in {"help", "usage", "commands"}:
        if len(raw_argv) > 1 and raw_argv[1] in KNOWN_SUBCOMMANDS:
            raw_argv = [raw_argv[1], "--help"]
        else:
            _print_chinese_help()
            return 0

    # Shortcut: `mas "my complex task"` -> `mas auto "my complex task"`
    if raw_argv and not raw_argv[0].startswith("-") and raw_argv[0] not in KNOWN_SUBCOMMANDS:
        raw_argv = ["auto", *raw_argv]

    parser = build_parser()
    args = parser.parse_args(raw_argv)

    if args.command == "auto":
        return asyncio.run(_cmd_auto_async(args))
    if args.command == "repl":
        return asyncio.run(_cmd_repl_async(args))
    if args.command == "resume":
        return asyncio.run(_cmd_resume_async(args))
    if args.command == "sessions":
        return _cmd_sessions(args)
    if args.command == "inspect":
        return _cmd_inspect(args)
    if args.command == "catalog":
        return _cmd_catalog(args)
    if args.command == "kb":
        return _cmd_kb(args)
    if args.command == "mlx":
        return _cmd_mlx(args)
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
