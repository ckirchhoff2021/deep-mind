// Zero-build Native ES Module Frontend for Multi-Agent Collaboration Workbench
import { escapeHtml as esc, renderMarkdown } from "/static/markdown.js";

const THEME_STORAGE_KEY = "mas_workbench_theme";
const VALID_THEMES = new Set(["midnight", "emerald", "obsidian", "daylight", "paper"]);

const state = {
  systemInfo: null,
  agents: [],
  skills: [],
  sources: [],
  toolsCatalog: { builtin_tools: [], external_tools: [] },
  sessions: [],
  activeSessionId: null,
  activeDetail: null,
  selectedMentions: new Set(),
  eventSource: null,
  streamingBuffers: {},
};

// --- Theme Management ---
function applyTheme(themeName) {
  const safe = VALID_THEMES.has(themeName) ? themeName : "midnight";
  document.documentElement.setAttribute("data-theme", safe);
  localStorage.setItem(THEME_STORAGE_KEY, safe);
  const sel = document.getElementById("themeSelect");
  if (sel && sel.value !== safe) sel.value = safe;
}

function initTheme() {
  const saved = localStorage.getItem(THEME_STORAGE_KEY) || "midnight";
  applyTheme(saved);
  const sel = document.getElementById("themeSelect");
  if (sel) {
    sel.addEventListener("change", () => {
      applyTheme(sel.value);
      toast(`已切换配色主题：${sel.options[sel.selectedIndex].text}`);
    });
  }
}

// --- Helpers ---
async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      msg = data.detail || JSON.stringify(data);
    } catch {
      msg = await res.text();
    }
    throw new Error(msg);
  }
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) return res.json();
  return res.text();
}

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2600);
}

function openModal(title, htmlContent) {
  document.getElementById("modalTitle").textContent = title;
  document.getElementById("modalBody").innerHTML = htmlContent;
  document.getElementById("modalBackdrop").style.display = "flex";
}

function closeModal() {
  document.getElementById("modalBackdrop").style.display = "none";
}

function statusPill(status) {
  const map = {
    running: ["pill-cyan", "运行中"],
    completed: ["pill-green", "已完成"],
    stopped: ["pill-amber", "已停止"],
    failed: ["pill-red", "失败"],
    idle: ["pill", "就绪"],
    paused: ["pill-amber", "暂停"],
  };
  const [cls, label] = map[status] || ["pill", status];
  return `<span class="pill ${cls}">${esc(label)}</span>`;
}

function wireCodeCopyButtons(rootEl) {
  rootEl.querySelectorAll("[data-copy-code]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const codeEl = btn.closest(".md-code-block")?.querySelector("pre code");
      if (!codeEl) return;
      try {
        await navigator.clipboard.writeText(codeEl.textContent || "");
        btn.textContent = "已复制";
        setTimeout(() => (btn.textContent = "复制"), 1500);
      } catch {
        toast("复制失败，请手动选中复制");
      }
    });
  });
}

// --- Bootstrap ---
async function init() {
  initTheme();
  bindStaticEvents();
  try {
    const [info, agents, skills, sources, toolsCatalog, sessions] = await Promise.all([
      api("/api/system/info"),
      api("/api/agents"),
      api("/api/skills"),
      api("/api/sources"),
      api("/api/tools/catalog"),
      api("/api/sessions"),
    ]);
    state.systemInfo = info;
    state.agents = agents;
    state.skills = skills;
    state.sources = sources;
    state.toolsCatalog = toolsCatalog;
    state.sessions = sessions;

    renderSystemHeader();
    renderSessionList();
    renderAgentsView();
    renderSkillsView();
    if (sessions.length > 0) {
      await selectSession(sessions[0].id);
    }
  } catch (err) {
    toast(`初始化失败: ${err.message}`);
  }
}

function bindStaticEvents() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`view-${btn.dataset.view}`).classList.add("active");
    });
  });

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".inspector-content").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`inspector-${btn.dataset.inspector}`).classList.add("active");
    });
  });

  document.querySelectorAll(".subtab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".subtab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".skilltab-pane").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`skilltab-${btn.dataset.skilltab}`).classList.add("active");
    });
  });

  document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  document.getElementById("modalBackdrop").addEventListener("click", (e) => {
    if (e.target.id === "modalBackdrop") closeModal();
  });

  // Workbench actions
  document.getElementById("btnNewSession").addEventListener("click", showNewSessionModal);
  document.getElementById("btnStartSession").addEventListener("click", async () => {
    if (!state.activeSessionId) return;
    await api(`/api/sessions/${state.activeSessionId}/start`, { method: "POST" });
    toast("已启动多 Agent 协作");
    await refreshActiveSession();
  });
  document.getElementById("btnStopSession").addEventListener("click", async () => {
    if (!state.activeSessionId) return;
    await api(`/api/sessions/${state.activeSessionId}/stop`, { method: "POST" });
    toast("已发送停止指令");
    await refreshActiveSession();
  });
  document.getElementById("btnExportMd").addEventListener("click", () => {
    if (!state.activeSessionId) return;
    window.open(`/api/sessions/${state.activeSessionId}/export/markdown`, "_blank");
  });
  document.getElementById("btnExportJson").addEventListener("click", () => {
    if (!state.activeSessionId) return;
    window.open(`/api/sessions/${state.activeSessionId}/export/json`, "_blank");
  });
  document.getElementById("btnDeleteSession").addEventListener("click", async () => {
    if (!state.activeSessionId) return;
    if (!confirm("确认删除该会话及其沙箱工作区？")) return;
    await api(`/api/sessions/${state.activeSessionId}`, { method: "DELETE" });
    closeEventStream();
    state.activeSessionId = null;
    state.activeDetail = null;
    await reloadSessions();
    renderActiveSession();
    toast("会话已删除");
  });

  document.getElementById("interjectForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.activeSessionId) return;
    const input = document.getElementById("interjectInput");
    const content = input.value.trim();
    if (!content) return;
    const resume = document.getElementById("interjectResume").checked;
    await api(`/api/sessions/${state.activeSessionId}/interject`, {
      method: "POST",
      body: JSON.stringify({
        content,
        target_agent_ids: Array.from(state.selectedMentions),
        resume_discussion: resume,
      }),
    });
    input.value = "";
    state.selectedMentions.clear();
    renderMentionChips();
    toast("已发送人类干预指令");
  });

  // Agents actions
  document.getElementById("btnCreateAgent").addEventListener("click", () => showAgentEditorModal(null));
  document.getElementById("btnImportAgents").addEventListener("click", showImportAgentsModal);
  document.getElementById("btnExportAgentsYaml").addEventListener("click", () => {
    window.open("/api/agents/export/yaml", "_blank");
  });
  document.getElementById("btnExportAgentsJson").addEventListener("click", () => {
    window.open("/api/agents/export/json", "_blank");
  });
  document.getElementById("btnResetAgents").addEventListener("click", async () => {
    if (!confirm("确认恢复内置默认角色模板？")) return;
    await api("/api/agents/reset-defaults", { method: "POST" });
    state.agents = await api("/api/agents");
    renderAgentsView();
    toast("已恢复内置角色配置");
  });

  // Skills & External Sources actions
  document.getElementById("btnCreateSkill").addEventListener("click", showCreateSkillModal);
  document.getElementById("btnAddSource").addEventListener("click", showAddSourceModal);
  document.getElementById("btnRefreshSkills").addEventListener("click", async () => {
    await api("/api/skills/refresh", { method: "POST" });
    await reloadSkillsAndSources();
    toast("已重新索引全部技能与外部支持库");
  });
  document.getElementById("skillSearchInput").addEventListener("input", renderSkillsGrid);
  document.getElementById("skillSourceFilter").addEventListener("change", renderSkillsGrid);
}

function renderSystemHeader() {
  const info = state.systemInfo;
  if (!info) return;
  const brain = info.model_tiers.find((t) => t.tier === "brain");
  document.getElementById("systemMeta").textContent =
    `模型: ${brain?.model_name || "未配置"} · 角色: ${state.agents.length} · 公共技能: ${state.skills.length}`;
  document.getElementById("storageBadge").textContent = `Store: ${info.storage_backend.toUpperCase()}`;
  document.getElementById("runtimeBadge").textContent = `Default: ${info.default_runtime}`;
}

// --- Sessions & SSE ---
async function reloadSessions() {
  state.sessions = await api("/api/sessions");
  renderSessionList();
}

function renderSessionList() {
  const container = document.getElementById("sessionList");
  if (!state.sessions.length) {
    container.innerHTML = `<div class="muted" style="padding:12px;">暂无会话，点击上方新建。</div>`;
    return;
  }
  container.innerHTML = state.sessions
    .map(
      (s) => `
      <div class="session-item ${s.id === state.activeSessionId ? "active" : ""}" data-id="${esc(s.id)}">
        <div class="session-item-title">${esc(s.title)}</div>
        <div class="session-item-meta">
          <span>${esc(s.mode)} · R${s.current_round}/${s.max_rounds}</span>
          ${statusPill(s.status)}
        </div>
      </div>`
    )
    .join("");

  container.querySelectorAll(".session-item").forEach((el) => {
    el.addEventListener("click", () => selectSession(el.dataset.id));
  });
}

function closeEventStream() {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  state.streamingBuffers = {};
}

async function selectSession(sessionId) {
  closeEventStream();
  state.activeSessionId = sessionId;
  state.selectedMentions.clear();
  renderSessionList();
  await refreshActiveSession();
  connectEventStream(sessionId);
}

async function refreshActiveSession() {
  if (!state.activeSessionId) return;
  state.activeDetail = await api(`/api/sessions/${state.activeSessionId}`);
  renderActiveSession();
  await reloadSessions();
}

function connectEventStream(sessionId) {
  const es = new EventSource(`/api/sessions/${sessionId}/stream`);
  state.eventSource = es;

  es.onmessage = async (event) => {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }

    if (data.type === "turn_start") {
      state.streamingBuffers[data.agent_id] = {
        agent_id: data.agent_id,
        agent_name: data.agent_name,
        agent_avatar: data.agent_avatar || "🤖",
        runtime: data.runtime,
        round_num: data.round_num,
        phase: data.phase,
        text: "",
      };
      renderStreamingBar(`⚡ Round ${data.round_num} [${data.phase}] ${data.agent_name} (${data.runtime}) 正在思考与执行...`);
      renderTimeline();
    } else if (data.type === "token_delta") {
      const buf = state.streamingBuffers[data.agent_id] || {
        agent_id: data.agent_id,
        agent_name: data.agent_name,
        agent_avatar: "🤖",
        runtime: data.runtime,
        round_num: data.round_num,
        phase: data.phase,
        text: "",
      };
      buf.text += data.delta || "";
      state.streamingBuffers[data.agent_id] = buf;
      renderTimeline();
    } else if (data.type === "tool_call") {
      renderStreamingBar(`🔧 ${data.agent_name} 调用工具 ${data.tool_name} (${data.runtime})...`);
    } else if (data.type === "message") {
      delete state.streamingBuffers[data.message.sender_id];
      if (state.activeDetail && state.activeDetail.session.id === sessionId) {
        const exists = state.activeDetail.messages.some((m) => m.id === data.message.id);
        if (!exists) state.activeDetail.messages.push(data.message);
      }
      renderTimeline();
      refreshActiveSession();
    } else if (data.type === "verification") {
      if (state.activeDetail) {
        state.activeDetail.verifications.push(data.verification);
        renderInspector();
      }
    } else if (data.type === "session_complete" || data.type === "session_error" || data.type === "session_status") {
      if (data.type !== "session_status" || data.status !== "running") {
        state.streamingBuffers = {};
        renderStreamingBar("");
      }
      await refreshActiveSession();
    }
  };
}

function renderStreamingBar(text) {
  const bar = document.getElementById("streamingBar");
  if (!text) {
    bar.style.display = "none";
    return;
  }
  bar.style.display = "block";
  bar.textContent = text;
}

function renderActiveSession() {
  const detail = state.activeDetail;
  const actionsEl = document.getElementById("activeSessionActions");
  const goalEl = document.getElementById("activeGoalBanner");
  const formEl = document.getElementById("interjectForm");

  if (!detail) {
    document.getElementById("activeSessionTitle").textContent = "请选择或新建一个多 Agent 协作会话";
    document.getElementById("activeSessionMeta").innerHTML = "";
    actionsEl.style.display = "none";
    goalEl.style.display = "none";
    formEl.style.display = "none";
    document.getElementById("messageTimeline").innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🤝</div>
        <h3>多 Agent 相互讨论与实证验证</h3>
        <p>点击左上角 <strong>+ 新建讨论</strong> 开始多 Agent 讨论与交叉验证。</p>
      </div>`;
    return;
  }

  const s = detail.session;
  document.getElementById("activeSessionTitle").textContent = s.title;
  document.getElementById("activeSessionMeta").innerHTML = `
    ${statusPill(s.status)}
    <span class="pill pill-accent">模式: ${esc(s.mode)}</span>
    <span class="pill">默认运行时: ${esc(s.default_runtime)}</span>
    <span class="pill">轮次: ${s.current_round}/${s.max_rounds}</span>
    ${s.consensus_reached ? `<span class="pill pill-green">✔ 已达成实证共识</span>` : ""}
    ${s.error_message ? `<span class="pill pill-red">错误: ${esc(s.error_message)}</span>` : ""}
  `;
  actionsEl.style.display = "flex";
  goalEl.style.display = "block";
  goalEl.innerHTML = `<strong>任务目标：</strong>${renderMarkdown(s.goal)}`;
  formEl.style.display = "block";

  renderMentionChips();
  renderTimeline();
  renderInspector();
}

function renderMentionChips() {
  const box = document.getElementById("mentionChips");
  if (!state.activeDetail) {
    box.innerHTML = "";
    return;
  }
  const ids = state.activeDetail.session.agent_ids || [];
  box.innerHTML = ids
    .map((id) => {
      const ag = state.agents.find((a) => a.id === id);
      const selected = state.selectedMentions.has(id);
      return `<button type="button" class="chip ${selected ? "selected" : ""}" data-aid="${esc(id)}">${esc(ag?.avatar || "🤖")} @${esc(id)}</button>`;
    })
    .join("");
  box.querySelectorAll(".chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const aid = btn.dataset.aid;
      if (state.selectedMentions.has(aid)) state.selectedMentions.delete(aid);
      else state.selectedMentions.add(aid);
      renderMentionChips();
    });
  });
}

function renderTimeline() {
  const container = document.getElementById("messageTimeline");
  if (!state.activeDetail) return;

  const msgs = state.activeDetail.messages || [];
  const streamingList = Object.values(state.streamingBuffers);

  if (!msgs.length && !streamingList.length) {
    container.innerHTML = `<div class="empty-state"><p>会话已创建，等待 Agent 开始讨论...</p></div>`;
    return;
  }

  const parts = msgs.map((m) => {
    const tracesHtml = m.tool_traces?.length
      ? `<details class="trace-details">
           <summary>🔧 工具调用与沙箱执行轨迹 (${m.tool_traces.length})</summary>
           ${m.tool_traces
             .map(
               (t) => `<div class="trace-item"><strong>${esc(t.tool_name)}</strong> [${t.success ? "OK" : "ERR"} · ${t.duration_ms}ms]\nArgs: ${esc(JSON.stringify(t.arguments))}\nOut: ${esc((t.output || "").slice(0, 600))}</div>`
             )
             .join("")}
         </details>`
      : "";

    return `
      <article class="msg-card ${m.sender_type === "human" ? "human" : ""}" style="border-left-color:${esc(m.sender_color || "var(--accent)")}">
        <div class="msg-head">
          <div class="msg-sender">
            <span>${esc(m.sender_avatar)}</span>
            <span>${esc(m.sender_name)}</span>
            <span class="pill">@${esc(m.sender_id)}</span>
            <span class="pill pill-accent">R${m.round_num} · ${esc(m.phase)}</span>
            ${m.runtime_used ? `<span class="pill pill-cyan">${esc(m.runtime_used)}</span>` : ""}
            ${m.model_used ? `<span class="pill">${esc(m.model_used)}</span>` : ""}
          </div>
          <span class="muted" style="font-size:11px;">${esc(m.created_at)}</span>
        </div>
        <div class="msg-body md-content">${renderMarkdown(m.content)}</div>
        ${tracesHtml}
      </article>`;
  });

  for (const buf of streamingList) {
    parts.push(`
      <article class="msg-card streaming">
        <div class="msg-head">
          <div class="msg-sender">
            <span>${esc(buf.agent_avatar)}</span>
            <span>${esc(buf.agent_name)}</span>
            <span class="pill pill-cyan">${esc(buf.runtime)} · 实时输出中</span>
          </div>
        </div>
        <div class="msg-body md-content">${renderMarkdown(buf.text || "_正在思考并调用工具..._")}</div>
      </article>`);
  }

  container.innerHTML = parts.join("");
  wireCodeCopyButtons(container);
  container.scrollTop = container.scrollHeight;
}

function renderInspector() {
  if (!state.activeDetail) return;

  // 1. Verifications
  const vBox = document.getElementById("inspector-verifications");
  const vers = state.activeDetail.verifications || [];
  if (!vers.length) {
    vBox.innerHTML = `<div class="muted">暂无交叉验证记录。在讨论进入验证阶段后，各验证官的 PASS / NEEDS_REVISION / DISPUTE 实证结论将展示在此。</div>`;
  } else {
    vBox.innerHTML = vers
      .map((v) => {
        const badgeCls = v.verdict === "PASS" ? "pill-green" : v.verdict === "DISPUTE" ? "pill-red" : "pill-amber";
        return `
          <div class="ver-card ${esc(v.verdict)}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <strong>${esc(v.verifier_name)} → @${esc(v.target_agent)}</strong>
              <span class="pill ${badgeCls}">${esc(v.verdict)} (${Math.round(v.confidence * 100)}%)</span>
            </div>
            <div class="muted" style="margin-top:4px;font-size:12px;">Round ${v.round_num} · ${esc(v.summary)}</div>
            ${v.evidence?.length ? `<ul class="ver-list">${v.evidence.map((e) => `<li>✔ ${esc(e)}</li>`).join("")}</ul>` : ""}
            ${v.issues?.length ? `<ul class="ver-list" style="color:var(--amber-text);">${v.issues.map((i) => `<li>⚠ ${esc(i)}</li>`).join("")}</ul>` : ""}
          </div>`;
      })
      .join("");
  }

  // 2. Shared Board
  const bBox = document.getElementById("inspector-board");
  const files = state.activeDetail.board_files || [];
  if (!files.length) {
    bBox.innerHTML = `<div class="muted">共享黑板暂无笔记或待复现产物。</div>`;
  } else {
    bBox.innerHTML = files
      .map(
        (f) => `
        <div class="board-item">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${f.kind === "artifact" ? "📦" : "📝"} ${esc(f.name)}</strong>
            <button class="btn btn-sm btn-ghost btn-preview-board" data-kind="${esc(f.kind)}" data-name="${esc(f.name)}">查看</button>
          </div>
          <div class="muted" style="font-size:11.5px;">by @${esc(f.author)} · ${f.size} B</div>
        </div>`
      )
      .join("");
    bBox.querySelectorAll(".btn-preview-board").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await api(`/api/sessions/${state.activeSessionId}/board/${btn.dataset.kind}/${encodeURIComponent(btn.dataset.name)}`);
        const isMd = res.name.toLowerCase().endsWith(".md");
        const body = isMd
          ? `<div class="md-viewer-box md-content">${renderMarkdown(res.content)}</div>`
          : `<pre class="code-viewer">${esc(res.content)}</pre>`;
        openModal(`共享黑板 · ${res.name}`, body);
        wireCodeCopyButtons(document.getElementById("modalBody"));
      });
    });
  }

  // 3. Sandboxes
  const sBox = document.getElementById("inspector-sandboxes");
  const sandboxes = state.activeDetail.sandboxes || [];
  sBox.innerHTML = sandboxes
    .map(
      (sb) => `
      <div class="sandbox-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>@${esc(sb.agent_id)}</strong>
          <span class="pill">${esc(sb.permission_mode)}</span>
        </div>
        <div class="muted" style="font-size:11px;margin-top:4px;word-break:break-all;">Workspace: <code>${esc(sb.workspace_dir)}</code></div>
        <div class="muted" style="font-size:11px;margin-top:2px;word-break:break-all;">Python: <code>${esc(sb.python_executable)}</code></div>
        <div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:5px;">
          ${
            sb.files?.length
              ? sb.files
                  .filter((f) => f.type === "file")
                  .map(
                    (f) => `<button class="chip btn-preview-sb" data-aid="${esc(sb.agent_id)}" data-path="${esc(f.path)}">📄 ${esc(f.path)}</button>`
                  )
                  .join("")
              : `<span class="muted" style="font-size:11.5px;">工作区为空</span>`
          }
        </div>
      </div>`
    )
    .join("");

  sBox.querySelectorAll(".btn-preview-sb").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const res = await api(
        `/api/sessions/${state.activeSessionId}/sandboxes/${btn.dataset.aid}/file?rel_path=${encodeURIComponent(btn.dataset.path)}`
      );
      const isMd = res.rel_path.toLowerCase().endsWith(".md");
      const body = isMd
        ? `<div class="md-viewer-box md-content">${renderMarkdown(res.content)}</div>`
        : `<pre class="code-viewer">${esc(res.content)}</pre>`;
      openModal(`沙箱文件 · @${res.agent_id}/${res.rel_path}`, body);
      wireCodeCopyButtons(document.getElementById("modalBody"));
    });
  });
}

// --- New Session Modal ---
function showNewSessionModal() {
  const presets = state.systemInfo?.team_presets || [];
  const modes = state.systemInfo?.collaboration_modes || [];

  const html = `
    <form id="newSessionForm">
      <div class="form-group">
        <label>快速套用团队预设</label>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${presets
            .map(
              (p) => `<button type="button" class="btn btn-sm btn-ghost preset-btn" data-pid="${esc(p.id)}">${esc(p.name)}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="form-group">
        <label>讨论标题（可选，默认取任务首行）</label>
        <input type="text" id="nsTitle" placeholder="例如：高并发任务队列架构方案评审与代码验证" />
      </div>

      <div class="form-group">
        <label>任务目标 / 讨论议题 *</label>
        <textarea id="nsGoal" rows="4" required placeholder="描述你希望多个 Agent 共同讨论、实现并相互验证的任务目标..."></textarea>
      </div>

      <div class="form-grid">
        <div class="form-group">
          <label>协作模式</label>
          <select id="nsMode">
            ${modes.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-group">
          <label>会话默认运行时引擎</label>
          <select id="nsRuntime">
            <option value="native_openai">Native AsyncOpenAI（轻量异步 ReAct + SQLite/JSON）</option>
            <option value="deepagents">DeepAgents（独立 create_deep_agent + SqliteSaver）</option>
          </select>
        </div>
        <div class="form-group">
          <label>最大讨论轮次（护栏）</label>
          <input type="number" id="nsMaxRounds" value="6" min="1" max="30" />
        </div>
        <div class="form-group">
          <label>单轮最大工具步数</label>
          <input type="number" id="nsMaxSteps" value="8" min="1" max="30" />
        </div>
      </div>

      <div class="form-group">
        <label>选择参会 Agent（支持同一会话内按角色覆盖运行时引擎实现混排）</label>
        <div class="stack-list" id="nsAgentSelector" style="max-height:240px;overflow-y:auto;">
          ${state.agents
            .map(
              (a, i) => `
              <div class="participant-row">
                <label class="participant-label" title="${esc(a.description)}">
                  <input type="checkbox" class="ns-agent-cb" value="${esc(a.id)}" ${i < 5 ? "checked" : ""} />
                  <span class="participant-info">${esc(a.avatar)} <strong>${esc(a.name)}</strong> <span class="muted">(@${esc(a.id)} · ${esc(a.stance)} · ${esc(a.permission_mode)})</span></span>
                </label>
                <select class="ns-agent-rt" data-aid="${esc(a.id)}" style="padding:5px 8px;font-size:12px;">
                  <option value="inherit">跟随会话默认</option>
                  <option value="native_openai">native_openai</option>
                  <option value="deepagents">deepagents</option>
                </select>
              </div>`
            )
            .join("")}
        </div>
      </div>

      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
        <button type="button" class="btn btn-ghost" id="nsCancel">取消</button>
        <button type="submit" class="btn btn-primary">创建并启动协作</button>
      </div>
    </form>
  `;

  openModal("新建多 Agent 协作讨论", html);

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const preset = presets.find((p) => p.id === btn.dataset.pid);
      if (!preset) return;
      document.getElementById("nsMode").value = preset.mode;
      document.getElementById("nsRuntime").value = preset.default_runtime;
      document.getElementById("nsMaxRounds").value = preset.max_rounds;
      const set = new Set(preset.agent_ids);
      document.querySelectorAll(".ns-agent-cb").forEach((cb) => {
        cb.checked = set.has(cb.value);
      });
      toast(`已套用预设：${preset.name}`);
    });
  });

  document.getElementById("nsCancel").addEventListener("click", closeModal);
  document.getElementById("newSessionForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const agentIds = Array.from(document.querySelectorAll(".ns-agent-cb:checked")).map((el) => el.value);
    if (!agentIds.length) {
      toast("请至少选择一个参会 Agent");
      return;
    }
    const overrides = {};
    document.querySelectorAll(".ns-agent-rt").forEach((sel) => {
      if (sel.value !== "inherit" && agentIds.includes(sel.dataset.aid)) {
        overrides[sel.dataset.aid] = sel.value;
      }
    });

    try {
      const created = await api("/api/sessions", {
        method: "POST",
        body: JSON.stringify({
          title: document.getElementById("nsTitle").value.trim() || null,
          goal: document.getElementById("nsGoal").value.trim(),
          mode: document.getElementById("nsMode").value,
          default_runtime: document.getElementById("nsRuntime").value,
          agent_ids: agentIds,
          agent_runtime_overrides: overrides,
          max_rounds: parseInt(document.getElementById("nsMaxRounds").value, 10) || 6,
          max_tool_steps: parseInt(document.getElementById("nsMaxSteps").value, 10) || 8,
          auto_start: true,
        }),
      });
      closeModal();
      await reloadSessions();
      await selectSession(created.id);
      toast("会话已启动");
    } catch (err) {
      toast(`创建失败: ${err.message}`);
    }
  });
}

// --- Uniform Aligned Picker Helper (Skills & Tools) ---
function buildPickerHtml({ boxId, searchId, countId, selectAllId, clearId, items, selectedSet, cbClass }) {
  const tilesHtml = items
    .map((item) => {
      const checked = selectedSet.has(item.value) || (item.altValue && selectedSet.has(item.altValue));
      const searchText = `${item.value} ${item.label} ${item.tag} ${item.desc}`.toLowerCase();
      return `
        <label class="picker-tile ${checked ? "checked" : ""}" data-search="${esc(searchText)}" title="${esc(item.label + (item.desc ? " — " + item.desc : ""))}">
          <input type="checkbox" class="${cbClass}" value="${esc(item.value)}" ${checked ? "checked" : ""} />
          <span class="picker-tile-name">${esc(item.label)}</span>
          <span class="picker-tile-tag">${esc(item.tag)}</span>
          <span class="picker-tile-desc">${esc(item.desc || item.value)}</span>
        </label>`;
    })
    .join("");

  return `
    <div class="picker-box" id="${boxId}">
      <div class="picker-toolbar">
        <input type="text" id="${searchId}" placeholder="快速筛选..." />
        <span class="picker-count" id="${countId}">已选 0/${items.length}</span>
        <button type="button" class="btn btn-sm btn-ghost" id="${selectAllId}">全选</button>
        <button type="button" class="btn btn-sm btn-ghost" id="${clearId}">清空</button>
      </div>
      <div class="picker-grid">${tilesHtml}</div>
    </div>`;
}

function wirePickerInteractions({ boxId, searchId, countId, selectAllId, clearId, cbClass }) {
  const box = document.getElementById(boxId);
  if (!box) return;
  const searchEl = document.getElementById(searchId);
  const countEl = document.getElementById(countId);

  const syncState = () => {
    const cbs = Array.from(box.querySelectorAll(`.${cbClass}`));
    let checkedCount = 0;
    cbs.forEach((cb) => {
      const tile = cb.closest(".picker-tile");
      if (tile) tile.classList.toggle("checked", cb.checked);
      if (cb.checked) checkedCount++;
    });
    if (countEl) countEl.textContent = `已选 ${checkedCount}/${cbs.length}`;
  };

  box.addEventListener("change", (e) => {
    if (e.target.classList.contains(cbClass)) syncState();
  });

  if (searchEl) {
    searchEl.addEventListener("input", () => {
      const q = searchEl.value.toLowerCase().trim();
      box.querySelectorAll(".picker-tile").forEach((tile) => {
        const hay = tile.dataset.search || "";
        tile.style.display = !q || hay.includes(q) ? "" : "none";
      });
    });
  }

  document.getElementById(selectAllId)?.addEventListener("click", () => {
    box.querySelectorAll(".picker-tile").forEach((tile) => {
      if (tile.style.display !== "none") {
        const cb = tile.querySelector(`.${cbClass}`);
        if (cb) cb.checked = true;
      }
    });
    syncState();
  });

  document.getElementById(clearId)?.addEventListener("click", () => {
    box.querySelectorAll(`.${cbClass}`).forEach((cb) => (cb.checked = false));
    syncState();
  });

  syncState();
}

// --- Agents View ---
function renderAgentsView() {
  const container = document.getElementById("agentCards");
  container.innerHTML = state.agents
    .map(
      (a) => `
      <div class="card" style="border-top:3.5px solid ${esc(a.color || "var(--accent)")}">
        <div class="card-head">
          <div class="card-title"><span>${esc(a.avatar)}</span><span>${esc(a.name)}</span></div>
          <span class="pill">@${esc(a.id)}</span>
        </div>
        <p class="card-desc">${esc(a.description || a.title || "无描述")}</p>
        <div class="meta-row">
          <span class="pill pill-accent">立场: ${esc(a.stance)}</span>
          <span class="pill pill-cyan">运行时: ${esc(a.runtime)}</span>
          <span class="pill">模型: ${esc(a.model_override || a.model_tier)}</span>
          <span class="pill ${a.permission_mode === "shell_exec" ? "pill-amber" : "pill-green"}">权限: ${esc(a.permission_mode)}</span>
          <span class="pill">技能: ${a.skills?.length || 0} · 工具: ${a.tools?.length || 0}</span>
        </div>
        <div class="card-actions">
          <button class="btn btn-sm btn-secondary btn-edit-agent" data-id="${esc(a.id)}">✏️ 编辑配置</button>
          <button class="btn btn-sm btn-ghost btn-clone-agent" data-id="${esc(a.id)}">📄 克隆</button>
          <button class="btn btn-sm btn-danger btn-del-agent" data-id="${esc(a.id)}">🗑 删除</button>
        </div>
      </div>`
    )
    .join("");

  container.querySelectorAll(".btn-edit-agent").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ag = state.agents.find((x) => x.id === btn.dataset.id);
      showAgentEditorModal(ag);
    });
  });
  container.querySelectorAll(".btn-clone-agent").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/agents/${btn.dataset.id}/clone`, { method: "POST", body: JSON.stringify({}) });
      state.agents = await api("/api/agents");
      renderAgentsView();
      renderSystemHeader();
      toast("角色已克隆");
    });
  });
  container.querySelectorAll(".btn-del-agent").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm(`确认删除角色 @${btn.dataset.id}？`)) return;
      await api(`/api/agents/${btn.dataset.id}`, { method: "DELETE" });
      state.agents = await api("/api/agents");
      renderAgentsView();
      renderSystemHeader();
      toast("角色已删除");
    });
  });
}

function showAgentEditorModal(agent) {
  const isEdit = Boolean(agent);
  const a = agent || {
    id: "",
    name: "",
    title: "",
    stance: "custom",
    avatar: "🤖",
    color: "#6366f1",
    description: "",
    system_prompt: "",
    runtime: "inherit",
    model_tier: "brain",
    model_override: "",
    base_url_override: "",
    temperature: 0.35,
    permission_mode: "workspace_rw",
    python_executable: "",
    skills: [],
    tools: ["workspace_list", "workspace_read", "workspace_write", "shared_board_list", "shared_board_read", "shared_board_write", "read_skill"],
  };

  const tiers = state.systemInfo?.model_tiers || [];
  const pyEnvs = state.systemInfo?.python_envs || [];
  const builtinTools = state.toolsCatalog.builtin_tools || [];
  const approvedExtTools = (state.toolsCatalog.external_tools || []).filter((t) => t.status === "approved");
  const selectedSkills = new Set(a.skills || []);
  const selectedTools = new Set(a.tools || []);

  const skillItems = state.skills.map((sk) => ({
    value: sk.id,
    label: sk.name || sk.id,
    tag: sk.editable ? "内置" : sk.category || "外部",
    desc: sk.description || sk.id,
  }));

  const toolItems = [
    ...builtinTools.map((t) => ({
      value: t.name,
      label: t.name,
      tag: t.permission,
      desc: t.description,
    })),
    ...approvedExtTools.map((t) => ({
      value: t.id,
      altValue: t.name,
      label: `🔌 ${t.name}`,
      tag: "外部已批",
      desc: t.description,
    })),
  ];

  const html = `
    <form id="agentEditorForm">
      <div class="form-grid">
        <div class="form-group">
          <label>角色 ID（英文/下划线）*</label>
          <input type="text" id="agId" value="${esc(a.id)}" ${isEdit ? "readonly" : ""} required placeholder="e.g. security_auditor" />
        </div>
        <div class="form-group">
          <label>显示名称 *</label>
          <input type="text" id="agName" value="${esc(a.name)}" required placeholder="例如：安全审计官" />
        </div>
        <div class="form-group">
          <label>头衔 / Title</label>
          <input type="text" id="agTitle" value="${esc(a.title)}" placeholder="Security Auditor" />
        </div>
        <div class="form-group">
          <label>立场 / Stance</label>
          <select id="agStance">
            ${["proposer", "builder", "researcher", "verifier", "moderator", "custom"]
              .map((st) => `<option value="${st}" ${a.stance === st ? "selected" : ""}>${st}</option>`)
              .join("")}
          </select>
        </div>
        <div class="form-group">
          <label>头像 Emoji & 标识色</label>
          <div style="display:flex;gap:8px;">
            <input type="text" id="agAvatar" value="${esc(a.avatar)}" style="width:76px;text-align:center;" />
            <input type="text" id="agColor" value="${esc(a.color)}" />
          </div>
        </div>
        <div class="form-group">
          <label>默认运行时引擎</label>
          <select id="agRuntime">
            <option value="inherit" ${a.runtime === "inherit" ? "selected" : ""}>inherit（跟随会话默认）</option>
            <option value="native_openai" ${a.runtime === "native_openai" ? "selected" : ""}>native_openai (AsyncOpenAI)</option>
            <option value="deepagents" ${a.runtime === "deepagents" ? "selected" : ""}>deepagents (DeepAgents)</option>
          </select>
        </div>
        <div class="form-group">
          <label>模型档位（复用 research-cli/.env）</label>
          <select id="agTier">
            ${tiers
              .map(
                (t) => `<option value="${esc(t.tier)}" ${a.model_tier === t.tier ? "selected" : ""}>${esc(t.tier)} — ${esc(t.model_name)}</option>`
              )
              .join("")}
          </select>
        </div>
        <div class="form-group">
          <label>沙箱权限级别</label>
          <select id="agPerm">
            <option value="readonly" ${a.permission_mode === "readonly" ? "selected" : ""}>readonly（只读，无写/Shell）</option>
            <option value="workspace_rw" ${a.permission_mode === "workspace_rw" ? "selected" : ""}>workspace_rw（独立沙箱读写，无 Shell）</option>
            <option value="shell_exec" ${a.permission_mode === "shell_exec" ? "selected" : ""}>shell_exec（沙箱读写 + 命令/Python 执行）</option>
          </select>
        </div>
        <div class="form-group">
          <label>绑定 Python 解释器（可选，默认复用 research-cli/.venv）</label>
          <select id="agPython">
            <option value="">默认 (${esc(state.systemInfo?.default_python_executable || "")})</option>
            ${pyEnvs
              .map(
                (env) => `<option value="${esc(env.path)}" ${a.python_executable === env.path ? "selected" : ""}>${esc(env.label)}</option>`
              )
              .join("")}
          </select>
        </div>
        <div class="form-group">
          <label>Temperature</label>
          <input type="number" step="0.05" min="0" max="2" id="agTemp" value="${a.temperature}" />
        </div>
        <div class="form-group">
          <label>自定义 Model 覆盖（可选）</label>
          <input type="text" id="agModelOverride" value="${esc(a.model_override || "")}" placeholder="留空则按档位解析" />
        </div>
        <div class="form-group">
          <label>自定义 Base URL 覆盖（可选）</label>
          <input type="text" id="agBaseUrlOverride" value="${esc(a.base_url_override || "")}" placeholder="例如 http://127.0.0.1:8080/v1" />
        </div>
      </div>

      <div class="form-group">
        <label>角色简介</label>
        <input type="text" id="agDesc" value="${esc(a.description)}" />
      </div>

      <div class="form-group">
        <label>系统提示词（System Prompt）*</label>
        <textarea id="agPrompt" rows="5" required>${esc(a.system_prompt)}</textarea>
      </div>

      <div class="form-group">
        <label>挂载公共技能（来自公共技能库与外部支持库）</label>
        ${buildPickerHtml({
          boxId: "skillPickerBox",
          searchId: "skillPickerSearch",
          countId: "skillPickerCount",
          selectAllId: "skillPickerAll",
          clearId: "skillPickerClear",
          items: skillItems,
          selectedSet: selectedSkills,
          cbClass: "ag-skill-cb",
        })}
      </div>

      <div class="form-group">
        <label>启用工具白名单（含已批准的外部自定义 Python 工具）</label>
        ${buildPickerHtml({
          boxId: "toolPickerBox",
          searchId: "toolPickerSearch",
          countId: "toolPickerCount",
          selectAllId: "toolPickerAll",
          clearId: "toolPickerClear",
          items: toolItems,
          selectedSet: selectedTools,
          cbClass: "ag-tool-cb",
        })}
      </div>

      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
        <button type="button" class="btn btn-ghost" id="agCancel">取消</button>
        <button type="submit" class="btn btn-primary">${isEdit ? "保存修改" : "创建角色"}</button>
      </div>
    </form>
  `;

  openModal(isEdit ? `编辑角色 @${a.id}` : "新建 Agent 角色", html);

  wirePickerInteractions({
    boxId: "skillPickerBox",
    searchId: "skillPickerSearch",
    countId: "skillPickerCount",
    selectAllId: "skillPickerAll",
    clearId: "skillPickerClear",
    cbClass: "ag-skill-cb",
  });
  wirePickerInteractions({
    boxId: "toolPickerBox",
    searchId: "toolPickerSearch",
    countId: "toolPickerCount",
    selectAllId: "toolPickerAll",
    clearId: "toolPickerClear",
    cbClass: "ag-tool-cb",
  });

  document.getElementById("agCancel").addEventListener("click", closeModal);
  document.getElementById("agentEditorForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      id: document.getElementById("agId").value.trim(),
      name: document.getElementById("agName").value.trim(),
      title: document.getElementById("agTitle").value.trim(),
      stance: document.getElementById("agStance").value,
      avatar: document.getElementById("agAvatar").value.trim() || "🤖",
      color: document.getElementById("agColor").value.trim() || "#6366f1",
      description: document.getElementById("agDesc").value.trim(),
      system_prompt: document.getElementById("agPrompt").value.trim(),
      runtime: document.getElementById("agRuntime").value,
      model_tier: document.getElementById("agTier").value,
      model_override: document.getElementById("agModelOverride").value.trim() || null,
      base_url_override: document.getElementById("agBaseUrlOverride").value.trim() || null,
      temperature: parseFloat(document.getElementById("agTemp").value) || 0.35,
      permission_mode: document.getElementById("agPerm").value,
      python_executable: document.getElementById("agPython").value || null,
      skills: Array.from(document.querySelectorAll(".ag-skill-cb:checked")).map((el) => el.value),
      tools: Array.from(document.querySelectorAll(".ag-tool-cb:checked")).map((el) => el.value),
    };
    try {
      if (isEdit) {
        await api(`/api/agents/${encodeURIComponent(a.id)}`, { method: "PUT", body: JSON.stringify(payload) });
      } else {
        await api("/api/agents", { method: "POST", body: JSON.stringify(payload) });
      }
      state.agents = await api("/api/agents");
      renderAgentsView();
      renderSystemHeader();
      closeModal();
      toast("角色配置已保存");
    } catch (err) {
      toast(`保存失败: ${err.message}`);
    }
  });
}

function showImportAgentsModal() {
  openModal(
    "导入 Agent 角色配置 (YAML / JSON)",
    `
    <form id="importAgentsForm">
      <div class="form-group">
        <label>格式</label>
        <select id="impFormat">
          <option value="yaml">YAML</option>
          <option value="json">JSON</option>
        </select>
      </div>
      <div class="form-group">
        <label>粘贴配置内容</label>
        <textarea id="impContent" rows="12" required placeholder="agents:\n  - id: reviewer_custom\n    name: 定制审校员\n    system_prompt: ..."></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="submit" class="btn btn-primary">导入并合并</button>
      </div>
    </form>
    `
  );
  document.getElementById("importAgentsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/agents/import", {
        method: "POST",
        body: JSON.stringify({
          format: document.getElementById("impFormat").value,
          content: document.getElementById("impContent").value,
        }),
      });
      state.agents = await api("/api/agents");
      renderAgentsView();
      closeModal();
      toast(`成功导入 ${res.imported_count} 个角色`);
    } catch (err) {
      toast(`导入失败: ${err.message}`);
    }
  });
}

// --- Skills & External Sources View ---
async function reloadSkillsAndSources() {
  const [skills, sources, toolsCatalog] = await Promise.all([
    api("/api/skills"),
    api("/api/sources"),
    api("/api/tools/catalog"),
  ]);
  state.skills = skills;
  state.sources = sources;
  state.toolsCatalog = toolsCatalog;
  renderSkillsView();
  renderSystemHeader();
}

function renderSkillsView() {
  document.getElementById("skillsCountLabel").textContent = state.skills.length;
  document.getElementById("sourcesCountLabel").textContent = state.sources.length;
  document.getElementById("extToolsCountLabel").textContent = (state.toolsCatalog.external_tools || []).length;

  const sel = document.getElementById("skillSourceFilter");
  const prevVal = sel.value;
  sel.innerHTML =
    `<option value="">全部来源 (${state.skills.length})</option>` +
    state.sources.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.kind)})</option>`).join("");
  sel.value = prevVal;

  renderSkillsGrid();
  renderSourcesList();
  renderExternalToolsList();
}

function renderSkillsGrid() {
  const q = (document.getElementById("skillSearchInput").value || "").toLowerCase().trim();
  const srcFilter = document.getElementById("skillSourceFilter").value;
  const filtered = state.skills.filter((s) => {
    if (srcFilter && s.source_id !== srcFilter) return false;
    if (!q) return true;
    return (
      s.id.toLowerCase().includes(q) ||
      s.name.toLowerCase().includes(q) ||
      (s.description || "").toLowerCase().includes(q) ||
      (s.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const grid = document.getElementById("skillsGrid");
  if (!filtered.length) {
    grid.innerHTML = `<div class="muted">没有匹配的公共技能。</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map(
      (sk) => `
      <div class="card">
        <div class="card-head">
          <div class="card-title">📘 ${esc(sk.name)}</div>
          <span class="pill ${sk.editable ? "pill-green" : "pill-cyan"}">${esc(sk.source_name)}</span>
        </div>
        <div class="meta-row">
          <span class="pill"><code>${esc(sk.id)}</code></span>
          <span class="pill">${esc(sk.category)}</span>
          <span class="pill">${sk.files?.length || 1} 文件</span>
        </div>
        <p class="card-desc">${esc(sk.description || "无描述")}</p>
        <div class="meta-row">
          ${(sk.tags || []).map((t) => `<span class="pill pill-accent">#${esc(t)}</span>`).join("")}
        </div>
        <div class="card-actions">
          <button class="btn btn-sm btn-secondary btn-view-skill" data-sid="${esc(sk.id)}">👁 预览 SKILL.md & 脚本</button>
          ${sk.editable ? `<button class="btn btn-sm btn-danger btn-del-skill" data-sid="${esc(sk.id)}">🗑 删除</button>` : ""}
        </div>
      </div>`
    )
    .join("");

  grid.querySelectorAll(".btn-view-skill").forEach((btn) => {
    btn.addEventListener("click", () => openSkillViewerModal(btn.dataset.sid));
  });
  grid.querySelectorAll(".btn-del-skill").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm(`确认删除本地技能 ${btn.dataset.sid}？`)) return;
      await api(`/api/skills/item?skill_id=${encodeURIComponent(btn.dataset.sid)}`, { method: "DELETE" });
      await reloadSkillsAndSources();
      toast("本地技能已删除");
    });
  });
}

async function openSkillViewerModal(skillId) {
  const sk = state.skills.find((x) => x.id === skillId);
  if (!sk) return;
  const res = await api(`/api/skills/file?skill_id=${encodeURIComponent(skillId)}&rel_path=SKILL.md`);
  let currentRel = "SKILL.md";
  let currentContent = res.content;
  let editMode = false;

  const fileBtns = (sk.files || [])
    .filter((f) => f.is_text)
    .map(
      (f) => `<button type="button" class="chip skill-file-btn ${f.rel_path === "SKILL.md" ? "selected" : ""}" data-rel="${esc(f.rel_path)}">${esc(f.rel_path)}</button>`
    )
    .join("");

  const bodyHtml = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
      <div class="meta-row" style="margin:0;">
        <span class="pill pill-cyan">来源: ${esc(sk.source_name)}</span>
        <span class="pill">目录: <code>${esc(sk.skill_dir)}</code></span>
      </div>
      ${
        sk.editable
          ? `<div class="mode-toggle" id="skillViewModeToggle">
               <button type="button" class="active" data-mode="preview">Markdown 预览</button>
               <button type="button" data-mode="edit">编辑源码</button>
             </div>`
          : ""
      }
    </div>
    <div class="file-tabs">${fileBtns}</div>
    <div id="skillContentHost"></div>
  `;

  openModal(`公共技能 · ${sk.name} (${sk.id})`, bodyHtml);

  const renderHost = () => {
    const host = document.getElementById("skillContentHost");
    if (!host) return;
    const isMd = currentRel.toLowerCase().endsWith(".md");
    if (sk.editable && editMode && currentRel === "SKILL.md") {
      host.innerHTML = `
        <textarea id="skillEditArea" rows="18" style="font-family:var(--font-mono);font-size:12.2px;">${esc(currentContent)}</textarea>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
          <button class="btn btn-primary" id="btnSaveSkillMd">💾 保存 SKILL.md</button>
        </div>`;
      document.getElementById("btnSaveSkillMd")?.addEventListener("click", async () => {
        currentContent = document.getElementById("skillEditArea").value;
        await api(`/api/skills/content?skill_id=${encodeURIComponent(skillId)}`, {
          method: "PUT",
          body: JSON.stringify({ content: currentContent }),
        });
        await reloadSkillsAndSources();
        toast("SKILL.md 已保存");
      });
    } else if (isMd) {
      host.innerHTML = `<div class="md-viewer-box md-content">${renderMarkdown(currentContent)}</div>`;
      wireCodeCopyButtons(host);
    } else {
      host.innerHTML = `<pre class="code-viewer">${esc(currentContent)}</pre>`;
    }
  };

  document.querySelectorAll(".skill-file-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      document.querySelectorAll(".skill-file-btn").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      currentRel = btn.dataset.rel;
      const fRes = await api(
        `/api/skills/file?skill_id=${encodeURIComponent(skillId)}&rel_path=${encodeURIComponent(currentRel)}`
      );
      currentContent = fRes.content;
      if (currentRel !== "SKILL.md") editMode = false;
      renderHost();
    });
  });

  document.querySelectorAll("#skillViewModeToggle button").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#skillViewModeToggle button").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      editMode = btn.dataset.mode === "edit";
      renderHost();
    });
  });

  renderHost();
}

function showCreateSkillModal() {
  openModal(
    "新建本地公共技能",
    `
    <form id="createSkillForm">
      <div class="form-grid">
        <div class="form-group">
          <label>Skill Slug (目录名) *</label>
          <input type="text" id="skSlug" required placeholder="e.g. code-security-audit" />
        </div>
        <div class="form-group">
          <label>技能名称 *</label>
          <input type="text" id="skName" required placeholder="代码安全审计规范" />
        </div>
        <div class="form-group">
          <label>分类</label>
          <input type="text" id="skCategory" value="custom" />
        </div>
        <div class="form-group">
          <label>标签（逗号分隔）</label>
          <input type="text" id="skTags" placeholder="security, review" />
        </div>
      </div>
      <div class="form-group">
        <label>简介</label>
        <input type="text" id="skDesc" placeholder="描述该技能何时触发及核心能力..." />
      </div>
      <div class="form-group">
        <label>SKILL.md 正文 *</label>
        <textarea id="skBody" rows="10" required placeholder="# 执行步骤\n1. ...\n2. ..."></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="submit" class="btn btn-primary">创建技能</button>
      </div>
    </form>
    `
  );
  document.getElementById("createSkillForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/skills", {
        method: "POST",
        body: JSON.stringify({
          slug: document.getElementById("skSlug").value.trim(),
          name: document.getElementById("skName").value.trim(),
          category: document.getElementById("skCategory").value.trim() || "custom",
          tags: document.getElementById("skTags").value.split(",").map((x) => x.trim()).filter(Boolean),
          description: document.getElementById("skDesc").value.trim(),
          body: document.getElementById("skBody").value,
        }),
      });
      await reloadSkillsAndSources();
      closeModal();
      toast("本地技能创建成功");
    } catch (err) {
      toast(`创建失败: ${err.message}`);
    }
  });
}

function renderSourcesList() {
  const list = document.getElementById("sourcesList");
  list.innerHTML = state.sources
    .map(
      (s) => `
      <div class="row-card">
        <div style="flex:1;min-width:260px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong>${esc(s.name)}</strong>
            <span class="pill pill-cyan">${esc(s.kind)}</span>
            <span class="pill ${s.enabled ? "pill-green" : "pill-amber"}">${s.enabled ? "已启用" : "已停用"}</span>
            ${s.is_builtin ? `<span class="pill">内置</span>` : ""}
          </div>
          <div class="muted" style="margin-top:6px;font-size:12px;">路径/地址: <code>${esc(s.location)}</code></div>
          ${s.last_synced_at ? `<div class="muted" style="font-size:11.5px;">最近同步: ${esc(s.last_synced_at)}</div>` : ""}
          ${s.last_error ? `<div style="color:var(--red-text);font-size:12px;margin-top:4px;">⚠ ${esc(s.last_error)}</div>` : ""}
        </div>
        <div class="toolbar-actions">
          <button class="btn btn-sm btn-secondary btn-sync-src" data-id="${esc(s.id)}">⟳ 同步扫描</button>
          <button class="btn btn-sm btn-ghost btn-toggle-src" data-id="${esc(s.id)}" data-enabled="${!s.enabled}">${s.enabled ? "停用" : "启用"}</button>
          ${!s.is_builtin ? `<button class="btn btn-sm btn-danger btn-del-src" data-id="${esc(s.id)}">删除</button>` : ""}
        </div>
      </div>`
    )
    .join("");

  list.querySelectorAll(".btn-sync-src").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/sources/${btn.dataset.id}/sync`, { method: "POST" });
      await reloadSkillsAndSources();
      toast("外部支持库同步完成");
    });
  });
  list.querySelectorAll(".btn-toggle-src").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/sources/${btn.dataset.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: btn.dataset.enabled === "true" }),
      });
      await reloadSkillsAndSources();
    });
  });
  list.querySelectorAll(".btn-del-src").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("确认移除该外部支持库？")) return;
      await api(`/api/sources/${btn.dataset.id}`, { method: "DELETE" });
      await reloadSkillsAndSources();
      toast("外部支持库已移除");
    });
  });
}

function showAddSourceModal() {
  openModal(
    "接入外部技能 / 工具支持库",
    `
    <form id="addSourceForm">
      <div class="form-grid">
        <div class="form-group">
          <label>支持库名称 *</label>
          <input type="text" id="srcName" required placeholder="例如：团队内部技能仓库" />
        </div>
        <div class="form-group">
          <label>接入类型</label>
          <select id="srcKind">
            <option value="local">本地目录（挂载宿主机路径）</option>
            <option value="git">远程 Git 仓库（自动 clone & pull）</option>
          </select>
        </div>
      </div>
      <div class="form-group">
        <label>本地路径或 Git URL *</label>
        <input type="text" id="srcLocation" required placeholder="/path/to/skills 或 https://github.com/org/skills-repo.git" />
      </div>
      <div class="form-group">
        <label>Git 分支（可选，仅 Git 类型生效）</label>
        <input type="text" id="srcBranch" placeholder="main" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="submit" class="btn btn-primary">接入并扫描</button>
      </div>
    </form>
    `
  );
  document.getElementById("addSourceForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/sources", {
        method: "POST",
        body: JSON.stringify({
          name: document.getElementById("srcName").value.trim(),
          kind: document.getElementById("srcKind").value,
          location: document.getElementById("srcLocation").value.trim(),
          branch: document.getElementById("srcBranch").value.trim() || null,
          enabled: true,
        }),
      });
      await reloadSkillsAndSources();
      closeModal();
      toast("已接入外部支持库并完成索引");
    } catch (err) {
      toast(`接入失败: ${err.message}`);
    }
  });
}

function renderExternalToolsList() {
  const list = document.getElementById("externalToolsList");
  const tools = state.toolsCatalog.external_tools || [];
  if (!tools.length) {
    list.innerHTML = `<div class="muted">尚未从外部支持库扫描到自定义 Python 工具（在外部支持库的 <code>tools/*.py</code> 或带 <code>@tool</code> / <code>@mas_tool</code> 装饰器的函数会被静态 AST 自动发现并进入待审核队列）。</div>`;
    return;
  }

  list.innerHTML = tools
    .map((t) => {
      const cls = t.status === "approved" ? "pill-green" : t.status === "disabled" ? "pill-red" : "pill-amber";
      const lbl = t.status === "approved" ? "已批准启用" : t.status === "disabled" ? "已禁用" : "待人工审核";
      return `
        <div class="row-card">
          <div style="flex:1;min-width:280px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong>🛠️ ${esc(t.name)}</strong>
              <span class="pill ${cls}">${lbl}</span>
              <span class="pill">来源: ${esc(t.source_name)}</span>
            </div>
            <p class="card-desc" style="margin-top:4px;">${esc(t.description)}</p>
            <div class="muted" style="font-size:11.5px;margin-top:4px;">文件: <code>${esc(t.file_path)}</code> · 函数: <code>${esc(t.function_name)}</code></div>
            <details class="trace-details">
              <summary>查看 AST 提取源码（审核安全性）</summary>
              <pre class="code-viewer" style="margin-top:6px;">${esc(t.source_code)}</pre>
            </details>
          </div>
          <div class="toolbar-actions">
            ${t.status !== "approved" ? `<button class="btn btn-sm btn-primary btn-tool-status" data-tid="${esc(t.id)}" data-status="approved">✔ 批准启用</button>` : ""}
            ${t.status !== "disabled" ? `<button class="btn btn-sm btn-danger btn-tool-status" data-tid="${esc(t.id)}" data-status="disabled">✕ 禁用</button>` : ""}
          </div>
        </div>`;
    })
    .join("");

  list.querySelectorAll(".btn-tool-status").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/tools/external/status?tool_id=${encodeURIComponent(btn.dataset.tid)}`, {
        method: "POST",
        body: JSON.stringify({ status: btn.dataset.status }),
      });
      await reloadSkillsAndSources();
      toast(btn.dataset.status === "approved" ? "工具已批准启用，可在角色工坊勾选挂载" : "工具已禁用");
    });
  });
}

init();
