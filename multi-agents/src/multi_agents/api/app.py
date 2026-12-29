"""FastAPI application factory serving REST APIs, SSE streams, and the zero-build Web Workbench."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from multi_agents.api.routes_agents import router as agents_router
from multi_agents.api.routes_mlx import router as mlx_router
from multi_agents.api.routes_sessions import router as sessions_router
from multi_agents.api.routes_skills import router as skills_router
from multi_agents.container import AppContainer
from multi_agents.models import PlannerPreviewRequest
from multi_agents.skills.tool_loader import BUILTIN_TOOL_METADATA


def create_app(container: AppContainer | None = None) -> FastAPI:
    ctx = container or AppContainer()

    app = FastAPI(
        title="Multi-Agent Collaboration & Cross-Verification Workbench",
        version="0.1.0",
    )
    app.state.container = ctx

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/api/health")
    def health(request: Request) -> dict[str, Any]:
        c: AppContainer = request.app.state.container
        return {
            "status": "ok",
            "version": app.version,
            "storage_backend": c.store.backend_name,
            "default_runtime": c.settings.default_runtime,
            "agents_count": len(c.store.list_agents()),
            "skills_count": len(c.skill_registry.list_skills()),
            "knowledge_bases_count": len(c.kb_manager.list_kbs()),
            "sessions_count": len(c.store.list_sessions()),
        }

    @app.get("/api/system/info")
    def system_info(request: Request) -> dict[str, Any]:
        c: AppContainer = request.app.state.container
        return {
            "storage_backend": c.store.backend_name,
            "default_runtime": c.settings.default_runtime,
            "research_cli_root": str(c.settings.research_cli_root),
            "deep_research_root": str(c.settings.deep_research_root),
            "capabilities_catalog_file": str(c.catalog_mgr.catalog_path),
            "default_python_executable": c.settings.default_python_executable,
            "model_tiers": c.settings.list_model_tiers(),
            "python_envs": c.settings.list_available_python_envs(),
            "team_presets": [t.model_dump() for t in c.team_presets],
            "builtin_tools": BUILTIN_TOOL_METADATA,
            "knowledge_bases": [kb.model_dump() for kb in c.kb_manager.list_kbs()],
            "supported_runtimes": [
                {
                    "id": "native_openai",
                    "name": "Native AsyncOpenAI",
                    "description": "基于 openai.AsyncOpenAI 的轻量异步 ReAct 工具循环 + 原生 SQLite/JSON 持久化",
                },
                {
                    "id": "deepagents",
                    "name": "DeepAgents",
                    "description": "基于 deepagents create_deep_agent 的独立代理图 + LocalShellBackend + SqliteSaver",
                },
            ],
            "collaboration_modes": [
                {"id": "propose_verify", "name": "提案 → 质询与实证核验 → 修订闭环"},
                {"id": "roundtable_debate", "name": "多轮圆桌讨论与交叉辩论"},
                {"id": "free_chat", "name": "自由 @点名 协作群聊"},
                {"id": "deepagents_supervisor", "name": "DeepAgents 原生 Supervisor 委派"},
                {"id": "autonomous_plan", "name": "任务自动拆解 · 动态角色 · 里程碑自治执行"},
                {"id": "topic_discussion", "name": "话题自动拆解 · 开场质询修订 · 分话题收敛"},
            ],
        }

    @app.post("/api/planner/preview")
    async def planner_preview(req: PlannerPreviewRequest, request: Request) -> dict[str, Any]:
        c: AppContainer = request.app.state.container
        all_agents = c.store.list_agents()
        if req.agent_ids:
            selected = {a.id: a for a in all_agents}
            unknown = [aid for aid in req.agent_ids if aid not in selected]
            if unknown:
                raise HTTPException(status_code=400, detail=f"参会角色不存在：{', '.join(unknown)}")
            agents = [selected[aid] for aid in req.agent_ids]
        else:
            agents = all_agents
        if not agents:
            raise HTTPException(status_code=400, detail="至少需要一个可用角色才能生成计划。")
        approved_tools = [t.name for t in c.store.list_external_tools() if t.status == "approved"]
        plan, dynamic_roles = await c.planner.create_plan(
            goal=req.goal,
            existing_agents=agents,
            skills=c.skill_registry.list_skills(),
            knowledge_bases=c.kb_manager.list_kbs(),
            approved_external_tools=approved_tools,
            max_milestones=req.max_milestones,
            max_topics=req.max_topics,
        )
        return {
            "plan": plan.model_dump(),
            "dynamic_roles": [role.model_dump() for role in dynamic_roles],
            "agent_ids": list(dict.fromkeys([a.id for a in agents] + [r.id for r in dynamic_roles])),
        }

    app.include_router(agents_router, prefix="/api/agents", tags=["agents"])
    app.include_router(skills_router, prefix="/api", tags=["skills"])
    app.include_router(mlx_router, prefix="/api/mlx", tags=["mlx"])
    app.include_router(sessions_router, prefix="/api/sessions", tags=["sessions"])

    web_dir = ctx.settings.web_dir
    if web_dir.exists():
        app.mount("/static", StaticFiles(directory=str(web_dir)), name="static")

        @app.get("/", include_in_schema=False)
        def serve_index():
            index_file = web_dir / "index.html"
            if index_file.exists():
                return FileResponse(str(index_file))
            return JSONResponse({"message": "Web workbench index.html not found"}, status_code=404)

    return app
