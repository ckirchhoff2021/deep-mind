// Zero-build Native ES Module Frontend for Multi-Agent Collaboration Workbench
import { escapeHtml as esc, renderMarkdown } from "/static/markdown.js";

const THEME_STORAGE_KEY = "mas_workbench_theme";
const VALID_THEMES = new Set(["midnight", "emerald", "obsidian", "daylight", "paper"]);

const TOOL_CATEGORY_META = {
  sandbox: { icon: "📦", label: "独立沙箱与命令执行" },
  collaboration: { icon: "🤝", label: "多 Agent 协作与跨沙箱复现" },
  skills: { icon: "📘", label: "公共技能按需加载" },
  knowledge: { icon: "🧠", label: "外接知识库检索与阅读" },
  project: { icon: "📂", label: "目标工作区只读检索 (--workdir)" },
  research: { icon: "🌐", label: "联网实时调研" },
};

const SKILL_CATEGORY_ICONS = {
  research_writing: "📝",
  video_media: "🎬",
  audio_speech: "🎙️",
  ai_data: "🧮",
  qa_governance: "🧪",
  docs_showcase: "🎨",
  custom: "🧩",
  general: "📘",
};

const state = {
  systemInfo: null,
  agents: [],
  skills: [],
  sources: [],
  toolsCatalog: { builtin_tools: [], external_tools: [] },
  knowledge: { knowledge_bases: [], docs: [] },
  mlxModels: [],
  mlxPollTimer: null,
  sessions: [],
  activeSessionId: null,
  activeDetail: null,
  selectedMentions: new Set(),
  selectedSkillCategory: "all",
  selectedToolCategory: "all",
  eventSource: null,
  streamingBuffers: {},
  streamingRenderTimer: null,
  collapsedTopics: new Set(),
  plannerDraft: null,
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

function openModal(title, htmlContent, { wide = false } = {}) {
  document.getElementById("modalTitle").textContent = title;
  document.getElementById("modalBody").innerHTML = htmlContent;
  document.getElementById("modalCard").classList.toggle("modal-wide", wide);
  document.getElementById("modalBackdrop").style.display = "flex";
}

function closeModal() {
  document.getElementById("modalBackdrop").style.display = "none";
  document.getElementById("modalCard").classList.remove("modal-wide");
  if (state.mlxPollTimer) {
    clearInterval(state.mlxPollTimer);
    state.mlxPollTimer = null;
  }
}

function statusPill(status) {
  const map = {
    running: ["pill-cyan", "运行中"],
    completed: ["pill-green", "已完成"],
    stopped: ["pill-amber", "已停止"],
    failed: ["pill-red", "失败"],
    idle: ["pill", "就绪"],
    paused: ["pill-amber", "暂停"],
    pending: ["pill", "待处理"],
    in_progress: ["pill-cyan", "进行中"],
    blocked: ["pill-red", "受阻"],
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

async function fetchActiveSessionMarkdown() {
  if (!state.activeSessionId) throw new Error("请先选择会话");
  return api(`/api/sessions/${state.activeSessionId}/export/markdown`);
}

async function copyActiveSessionMarkdown() {
  try {
    const markdown = await fetchActiveSessionMarkdown();
    await navigator.clipboard.writeText(markdown);
    toast("已复制与导出文件一致的 Markdown");
  } catch (err) {
    toast(`复制失败: ${err.message}`);
  }
}

async function downloadActiveSessionMarkdown() {
  try {
    const markdown = await fetchActiveSessionMarkdown();
    const title = state.activeDetail?.session?.title || "discussion_report";
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${title.replace(/[\\/:*?"<>|]/g, "_")}.md`;
    link.click();
    URL.revokeObjectURL(url);
    toast("Markdown 报告已导出");
  } catch (err) {
    toast(`导出失败: ${err.message}`);
  }
}

async function previewBoardEntry(kind, name) {
  const res = await api(
    `/api/sessions/${state.activeSessionId}/board/${encodeURIComponent(kind)}/${encodeURIComponent(name)}`
  );
  const isMd = res.name.toLowerCase().endsWith(".md");
  const body = isMd
    ? `<div class="md-viewer-box md-content">${renderMarkdown(res.content)}</div>`
    : `<pre class="code-viewer">${esc(res.content)}</pre>`;
  openModal(`共享黑板 · ${res.name}`, body);
  wireCodeCopyButtons(document.getElementById("modalBody"));
}

// --- Bootstrap ---
async function init() {
  initTheme();
  bindStaticEvents();
  try {
    const [info, agents, skills, sources, toolsCatalog, knowledge, mlxStatus, sessions] = await Promise.all([
      api("/api/system/info"),
      api("/api/agents"),
      api("/api/skills"),
      api("/api/sources"),
      api("/api/tools/catalog"),
      api("/api/knowledge"),
      api("/api/mlx/status").catch(() => ({ models: [] })),
      api("/api/sessions"),
    ]);
    state.systemInfo = info;
    state.agents = agents;
    state.skills = skills;
    state.sources = sources;
    state.toolsCatalog = toolsCatalog;
    state.knowledge = knowledge;
    state.mlxModels = mlxStatus.models || [];
    state.sessions = sessions;

    renderSystemHeader();
    renderMlxHeaderPill();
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

  document.getElementById("btnOpenMlx")?.addEventListener("click", showMlxModal);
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
  document.getElementById("btnCopyMd").addEventListener("click", copyActiveSessionMarkdown);
  document.getElementById("btnExportMd").addEventListener("click", downloadActiveSessionMarkdown);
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
  document.getElementById("btnAddKb")?.addEventListener("click", showAddKbModal);
  document.getElementById("btnViewCatalog")?.addEventListener("click", showCapabilitiesCatalogModal);
  document.getElementById("btnSearchKb")?.addEventListener("click", runKbSearch);
  document.getElementById("kbSearchInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runKbSearch();
    }
  });
  document.getElementById("btnRefreshSkills").addEventListener("click", async () => {
    await Promise.all([
      api("/api/skills/refresh", { method: "POST" }),
      api("/api/knowledge/refresh", { method: "POST" }),
    ]);
    await reloadSkillsAndSources();
    toast("已重新索引全部技能、外部源与知识库，并同步 capabilities_catalog.yaml");
  });
  document.getElementById("skillSearchInput").addEventListener("input", renderSkillsGrid);
  document.getElementById("skillSourceFilter").addEventListener("change", renderSkillsGrid);
  document.getElementById("toolSearchInput")?.addEventListener("input", renderToolsLibrary);
  document.getElementById("toolPermFilter")?.addEventListener("change", renderToolsLibrary);
}

function renderSystemHeader() {
  const info = state.systemInfo;
  if (!info) return;
  const brain = info.model_tiers.find((t) => t.tier === "brain");
  const kbDocTotal = (state.knowledge.docs || []).length;
  document.getElementById("systemMeta").textContent =
    `模型: ${brain?.model_name || "未配置"} · 角色: ${state.agents.length} · 技能: ${state.skills.length} · 知识库文档: ${kbDocTotal}`;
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

function scheduleStreamingRender() {
  if (state.streamingRenderTimer) return;
  state.streamingRenderTimer = setTimeout(() => {
    state.streamingRenderTimer = null;
    updateStreamingBubblesOnly();
  }, 120);
}

function updateStreamingBubblesOnly() {
  const container = document.getElementById("messageTimeline");
  if (!container) return;
  const hosts = container.querySelectorAll("[data-streaming-host]");
  if (!hosts.length) {
    renderTimeline();
    return;
  }
  const streamingList = Object.values(state.streamingBuffers);
  hosts.forEach((host) => {
    const topicId = host.dataset.streamingHost || null;
    host.innerHTML = streamingList
      .filter((buf) => (buf.topic_id || null) === topicId)
      .map(streamingCardHtml)
      .join("");
  });
  if (container.scrollHeight - container.scrollTop - container.clientHeight < 180) {
    container.scrollTop = container.scrollHeight;
  }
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
        topic_id: data.topic_id || null,
        text: "",
      };
      renderStreamingBar(`⚡ Round ${data.round_num} [${data.phase}] ${data.agent_name} (${data.runtime}) 正在思考与执行...`);
      scheduleStreamingRender();
    } else if (data.type === "token_delta") {
      const buf = state.streamingBuffers[data.agent_id] || {
        agent_id: data.agent_id,
        agent_name: data.agent_name,
        agent_avatar: "🤖",
        runtime: data.runtime,
        round_num: data.round_num,
        phase: data.phase,
        topic_id: data.topic_id || null,
        text: "",
      };
      buf.text += data.delta || "";
      state.streamingBuffers[data.agent_id] = buf;
      scheduleStreamingRender();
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
    } else if (["milestone_start", "milestone_complete", "plan_updated"].includes(data.type)) {
      const label = data.milestone?.title || (data.type === "plan_updated" ? "计划已动态调整" : "计划执行中");
      renderStreamingBar(`🗺️ ${label}`);
      await refreshActiveSession();
    } else if (["topic_start", "topic_complete"].includes(data.type)) {
      renderStreamingBar(`💬 话题：${data.topic?.title || data.topic_id || "讨论中"}`);
      await refreshActiveSession();
    } else if (["session_complete", "session_error", "session_status", "session_paused"].includes(data.type)) {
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
  const conclusionEl = document.getElementById("activeConclusion");
  const formEl = document.getElementById("interjectForm");

  if (!detail) {
    document.getElementById("activeSessionTitle").textContent = "请选择或新建一个多 Agent 协作会话";
    document.getElementById("activeSessionMeta").innerHTML = "";
    actionsEl.style.display = "none";
    goalEl.style.display = "none";
    conclusionEl.innerHTML = "";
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

  renderConclusionCard();
  renderMentionChips();
  renderTimeline();
  renderInspector();
}

function renderConclusionCard() {
  const host = document.getElementById("activeConclusion");
  const session = state.activeDetail?.session;
  if (!session) {
    host.innerHTML = "";
    return;
  }
  const conclusion = session.conclusion || (session.final_summary
    ? { overview: session.final_summary, consensus: [], disagreements: [], action_items: [], evidence: [], artifacts: [] }
    : null);
  if (!conclusion) {
    host.innerHTML = "";
    return;
  }

  const artifactMap = new Map();
  (conclusion.artifacts || []).forEach((item) => artifactMap.set(`${item.kind}:${item.name}`, item));
  (state.activeDetail.board_files || []).forEach((item) => artifactMap.set(`${item.kind}:${item.name}`, item));
  const artifacts = Array.from(artifactMap.values());
  const listHtml = (items, emptyText) => items?.length
    ? `<ul class="conclusion-list">${items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`
    : `<div class="muted">${esc(emptyText)}</div>`;
  const statusClass = { completed: "pill-green", blocked: "pill-red", in_progress: "pill-cyan" };

  host.innerHTML = `
    <section class="conclusion-card">
      <div class="conclusion-head">
        <div>
          <h3>✅ 结论速览</h3>
          <p>已归纳讨论结果，不再以最后一条发言代替总结。</p>
        </div>
        <div class="conclusion-actions">
          <button class="btn btn-sm btn-secondary" id="conclusionCopyMd">📋 复制 Markdown</button>
          <button class="btn btn-sm btn-ghost" id="conclusionDownloadMd">⬇ 导出同构 MD</button>
        </div>
      </div>
      <div class="conclusion-overview md-content">${renderMarkdown(conclusion.overview || "未生成结论速览")}</div>
      <div class="conclusion-columns">
        <section><h4>共识</h4>${listHtml(conclusion.consensus, "未形成明确共识")}</section>
        <section><h4>分歧 / 风险</h4>${listHtml(conclusion.disagreements, "未记录未决分歧")}</section>
      </div>
      <section class="conclusion-section">
        <h4>行动项</h4>
        ${conclusion.action_items?.length ? `<div class="action-item-list">${conclusion.action_items.map((item) => `
          <div class="action-item">
            <div class="action-item-title"><strong>${esc(item.title)}</strong><span class="pill ${statusClass[item.status] || "pill-amber"}">${esc(item.status)}</span></div>
            <div class="action-item-meta">负责：${esc(item.owner_name || item.owner_agent_id || "待分配")}${item.owner_agent_id ? ` (@${esc(item.owner_agent_id)})` : ""}</div>
            <div class="action-item-basis">依据：${esc(item.basis || "见结论速览")}</div>
          </div>`).join("")}</div>` : `<div class="muted">无后续行动项</div>`}
      </section>
      <div class="conclusion-columns">
        <section>
          <h4>证据</h4>
          ${conclusion.evidence?.length ? `<ul class="conclusion-list evidence-list">${conclusion.evidence.map((item) => `<li>${esc(item.text)}${item.source ? `<span class="muted"> — ${esc(item.source)}</span>` : ""}</li>`).join("")}</ul>` : `<div class="muted">未记录结构化证据</div>`}
        </section>
        <section>
          <h4>共享产物</h4>
          ${artifacts.length ? `<div class="conclusion-artifacts">${artifacts.map((item) => `
            <button class="chip conclusion-artifact" data-kind="${esc(item.kind)}" data-name="${esc(item.name)}">${item.kind === "artifact" ? "📦" : "📝"} ${esc(item.name)}</button>`).join("")}</div>` : `<div class="muted">无共享产物</div>`}
        </section>
      </div>
      ${session.final_summary && session.final_summary !== conclusion.overview ? `<details class="full-summary"><summary>查看完整总结</summary><div class="md-content">${renderMarkdown(session.final_summary)}</div></details>` : ""}
    </section>`;

  document.getElementById("conclusionCopyMd").addEventListener("click", copyActiveSessionMarkdown);
  document.getElementById("conclusionDownloadMd").addEventListener("click", downloadActiveSessionMarkdown);
  host.querySelectorAll(".conclusion-artifact").forEach((btn) => {
    btn.addEventListener("click", () => previewBoardEntry(btn.dataset.kind, btn.dataset.name));
  });
  wireCodeCopyButtons(host);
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
      const ag = state.agents.find((a) => a.id === id)
        || state.activeDetail.session.dynamic_roles?.find((a) => a.id === id);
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

function messageCardHtml(m) {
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
}

function streamingCardHtml(buf) {
  return `
    <article class="msg-card streaming" data-stream-agent="${esc(buf.agent_id)}">
      <div class="msg-head">
        <div class="msg-sender">
          <span>${esc(buf.agent_avatar)}</span>
          <span>${esc(buf.agent_name)}</span>
          <span class="pill pill-cyan">${esc(buf.runtime)} · 实时输出中</span>
        </div>
      </div>
      <div class="msg-body md-content">${renderMarkdown(buf.text || "_正在思考并调用工具..._")}</div>
    </article>`;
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

  const planTopics = state.activeDetail.session.plan?.topics || [];
  const groupedMsgs = new Map();
  msgs.forEach((msg) => {
    const topicId = msg.metadata?.topic_id;
    if (!topicId) return;
    if (!groupedMsgs.has(topicId)) groupedMsgs.set(topicId, []);
    groupedMsgs.get(topicId).push(msg);
  });
  const topicIds = Array.from(new Set([
    ...planTopics.map((topic) => topic.id),
    ...groupedMsgs.keys(),
    ...streamingList.map((buf) => buf.topic_id).filter(Boolean),
  ]));
  const generalMsgs = msgs.filter((msg) => !msg.metadata?.topic_id);

  const topicParts = topicIds.map((topicId) => {
    const topic = planTopics.find((item) => item.id === topicId) || {
      id: topicId, title: topicId, status: "in_progress", summary: "",
    };
    const topicMsgs = groupedMsgs.get(topicId) || [];
    const topicStreaming = streamingList.filter((buf) => buf.topic_id === topicId);
    const isOpen = !state.collapsedTopics.has(topicId);
    return `
      <details class="topic-group" data-topic-id="${esc(topicId)}" ${isOpen ? "open" : ""}>
        <summary>
          <span>话题 ${esc(topic.id)} · ${esc(topic.title)}</span>
          <span>${statusPill(topic.status)}<span class="pill">${topicMsgs.length} 条</span></span>
        </summary>
        <div class="topic-messages">
          ${topic.summary ? `<div class="topic-summary md-content"><strong>话题小结</strong>${renderMarkdown(topic.summary)}</div>` : ""}
          ${topicMsgs.map(messageCardHtml).join("")}
          <div data-streaming-host="${esc(topicId)}">${topicStreaming.map(streamingCardHtml).join("")}</div>
        </div>
      </details>`;
  });

  const generalStreaming = streamingList.filter((buf) => !buf.topic_id);
  container.innerHTML = topicParts.join("")
    + generalMsgs.map(messageCardHtml).join("")
    + `<div id="streamingBubblesHost" data-streaming-host="">${generalStreaming.map(streamingCardHtml).join("")}</div>`;
  container.querySelectorAll(".topic-group").forEach((details) => {
    details.addEventListener("toggle", () => {
      if (details.open) state.collapsedTopics.delete(details.dataset.topicId);
      else state.collapsedTopics.add(details.dataset.topicId);
    });
  });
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

  // 2. Confirmed execution plan and dynamic roles
  const pBox = document.getElementById("inspector-plan");
  const session = state.activeDetail.session;
  const plan = session.plan;
  if (!plan) {
    pBox.innerHTML = `<div class="muted">当前模式使用固定角色，没有自治执行计划。新建「任务自动拆解」会话后可在此跟踪里程碑。</div>`;
  } else {
    pBox.innerHTML = `
      ${plan.rationale ? `<div class="plan-card"><h4>拆解依据</h4><p>${esc(plan.rationale)}</p></div>` : ""}
      ${(plan.milestones || []).map((item) => `
        <div class="plan-card">
          <h4>${esc(item.id)} · ${esc(item.title)} ${statusPill(item.status)}</h4>
          <p>${esc(item.objective)}</p>
          ${item.acceptance_criteria?.length ? `<ul>${item.acceptance_criteria.map((criterion) => `<li>${esc(criterion)}</li>`).join("")}</ul>` : ""}
          <div><span class="pill">执行: ${esc((item.assigned_agent_ids || []).join(", ") || "待分配")}</span><span class="pill">验证: ${esc((item.verifier_agent_ids || []).join(", ") || "待分配")}</span></div>
          ${item.expected_deliverables?.length ? `<p>产物：${esc(item.expected_deliverables.join(", "))}</p>` : ""}
          ${item.summary ? `<p>进展：${esc(item.summary)}</p>` : ""}
        </div>`).join("")}
      ${(plan.topics || []).map((item) => `
        <div class="plan-card">
          <h4>话题 ${esc(item.id)} · ${esc(item.title)} ${statusPill(item.status)}</h4>
          <p>${esc(item.focus)}</p>
          ${item.summary ? `<div class="md-content">${renderMarkdown(item.summary)}</div>` : ""}
        </div>`).join("")}
      ${session.dynamic_roles?.length ? `<div class="plan-card"><h4>动态角色</h4>${session.dynamic_roles.map((role) => {
        const resident = state.agents.some((agent) => agent.id === role.id);
        return `<div class="planner-item-head"><span>${esc(role.avatar)} ${esc(role.name)} (@${esc(role.id)})</span>${resident ? `<span class="pill pill-green">已常驻</span>` : `<button class="btn btn-sm btn-secondary btn-promote-role" data-role-id="${esc(role.id)}">保存常驻</button>`}</div>`;
      }).join("")}</div>` : ""}`;
    pBox.querySelectorAll(".btn-promote-role").forEach((btn) => btn.addEventListener("click", async () => {
      try {
        await api(`/api/sessions/${session.id}/dynamic-roles/${encodeURIComponent(btn.dataset.roleId)}/promote`, { method: "POST" });
        state.agents = await api("/api/agents");
        renderAgentsView();
        renderInspector();
        toast("动态角色已保存为常驻角色");
      } catch (err) {
        toast(`保存角色失败: ${err.message}`);
      }
    }));
  }

  // 3. Shared Board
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
      btn.addEventListener("click", () => previewBoardEntry(btn.dataset.kind, btn.dataset.name));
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
function showNewSessionModal(initial = null) {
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
        <button type="submit" class="btn btn-primary" id="nsSubmit">创建并启动协作</button>
      </div>
    </form>
  `;

  openModal("新建多 Agent 协作讨论", html, { wide: true });

  if (initial) {
    document.getElementById("nsTitle").value = initial.title || "";
    document.getElementById("nsGoal").value = initial.goal || "";
    document.getElementById("nsMode").value = initial.mode;
    document.getElementById("nsRuntime").value = initial.default_runtime;
    document.getElementById("nsMaxRounds").value = initial.max_rounds;
    document.getElementById("nsMaxSteps").value = initial.max_tool_steps;
    const selected = new Set(initial.agent_ids || []);
    document.querySelectorAll(".ns-agent-cb").forEach((cb) => { cb.checked = selected.has(cb.value); });
    document.querySelectorAll(".ns-agent-rt").forEach((sel) => {
      sel.value = initial.agent_runtime_overrides?.[sel.dataset.aid] || "inherit";
    });
  }
  const syncModeUI = () => {
    const mode = document.getElementById("nsMode").value;
    const planned = mode === "autonomous_plan" || mode === "topic_discussion";
    document.getElementById("nsSubmit").textContent = planned ? "下一步：预览并确认计划" : "创建并启动协作";
    if (mode === "topic_discussion") {
      const rounds = document.getElementById("nsMaxRounds");
      if (Number(rounds.value) < 8) rounds.value = 12;
    }
  };
  document.getElementById("nsMode").addEventListener("change", syncModeUI);
  syncModeUI();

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
      syncModeUI();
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

    const payload = {
      title: document.getElementById("nsTitle").value.trim() || null,
      goal: document.getElementById("nsGoal").value.trim(),
      mode: document.getElementById("nsMode").value,
      default_runtime: document.getElementById("nsRuntime").value,
      agent_ids: agentIds,
      agent_runtime_overrides: overrides,
      max_rounds: parseInt(document.getElementById("nsMaxRounds").value, 10) || 6,
      max_tool_steps: parseInt(document.getElementById("nsMaxSteps").value, 10) || 8,
      auto_start: true,
    };
    if (payload.mode === "autonomous_plan" || payload.mode === "topic_discussion") {
      await previewSessionPlan(payload);
    } else {
      await createSessionAndOpen(payload);
    }
  });
}

async function createSessionAndOpen(payload) {
  try {
    const created = await api("/api/sessions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    closeModal();
    state.plannerDraft = null;
    state.agents = await api("/api/agents");
    renderAgentsView();
    renderSystemHeader();
    await reloadSessions();
    await selectSession(created.id);
    toast("会话已启动");
  } catch (err) {
    toast(`创建失败: ${err.message}`);
  }
}

async function previewSessionPlan(payload) {
  openModal("正在生成计划预览", `<div class="empty-state"><div class="empty-icon">🧠</div><p>正在拆解任务、生成话题与动态角色，请稍候...</p></div>`);
  try {
    const preview = await api("/api/planner/preview", {
      method: "POST",
      body: JSON.stringify({
        goal: payload.goal,
        mode: payload.mode,
        agent_ids: payload.agent_ids,
        max_milestones: 5,
        max_topics: 4,
      }),
    });
    state.plannerDraft = {
      request: payload,
      plan: preview.plan,
      dynamic_roles: preview.dynamic_roles || [],
      save_dynamic_roles: true,
    };
    renderPlannerPreview();
  } catch (err) {
    toast(`计划预览失败: ${err.message}`);
    showNewSessionModal(payload);
  }
}

function renderPlannerPreview() {
  const draft = state.plannerDraft;
  if (!draft) return;
  const isTopicMode = draft.request.mode === "topic_discussion";
  const stanceOptions = ["proposer", "builder", "researcher", "verifier", "moderator", "custom"];
  const runtimeOptions = ["inherit", "native_openai", "deepagents"];
  const permissionOptions = ["readonly", "workspace_rw", "shell_exec"];
  const selectOptions = (items, selected) => items.map((item) =>
    `<option value="${item}" ${item === selected ? "selected" : ""}>${item}</option>`).join("");
  const splitCsv = (value) => value.split(/[,，\n]/).map((item) => item.trim()).filter(Boolean);

  const rolesHtml = draft.dynamic_roles.map((role, index) => `
    <div class="planner-item" data-role-index="${index}">
      <div class="planner-item-head"><strong>🧩 ${esc(role.name || role.id)}</strong><button type="button" class="btn btn-sm btn-danger" data-remove-role="${index}">删除</button></div>
      <div class="planner-grid">
        <div class="form-group"><label>角色 ID</label><input class="role-id" type="text" required value="${esc(role.id)}" /></div>
        <div class="form-group"><label>名称</label><input class="role-name" type="text" required value="${esc(role.name)}" /></div>
        <div class="form-group"><label>头衔</label><input class="role-title" type="text" value="${esc(role.title || "")}" /></div>
        <div class="form-group"><label>立场</label><select class="role-stance">${selectOptions(stanceOptions, role.stance)}</select></div>
        <div class="form-group"><label>运行时</label><select class="role-runtime">${selectOptions(runtimeOptions, role.runtime)}</select></div>
        <div class="form-group"><label>权限</label><select class="role-permission">${selectOptions(permissionOptions, role.permission_mode)}</select></div>
        <div class="form-group span-2"><label>角色说明</label><input class="role-description" type="text" value="${esc(role.description || "")}" /></div>
        <div class="form-group span-2"><label>系统提示词</label><textarea class="role-system" rows="3" required>${esc(role.system_prompt)}</textarea></div>
        <div class="form-group"><label>技能 ID（逗号分隔）</label><input class="role-skills" type="text" value="${esc((role.skills || []).join(", "))}" /></div>
        <div class="form-group"><label>工具 ID（逗号分隔）</label><input class="role-tools" type="text" value="${esc((role.tools || []).join(", "))}" /></div>
      </div>
    </div>`).join("");

  const milestonesHtml = (draft.plan.milestones || []).map((item, index) => `
    <div class="planner-item" data-milestone-index="${index}">
      <div class="planner-item-head"><strong>${esc(item.id)} · ${esc(item.title)}</strong><button type="button" class="btn btn-sm btn-danger" data-remove-milestone="${index}">删除</button></div>
      <div class="planner-grid">
        <div class="form-group"><label>里程碑标题</label><input class="ms-title" type="text" required value="${esc(item.title)}" /></div>
        <div class="form-group"><label>预期产物（逗号分隔）</label><input class="ms-deliverables" type="text" value="${esc((item.expected_deliverables || []).join(", "))}" /></div>
        <div class="form-group span-2"><label>目标</label><textarea class="ms-objective" rows="2" required>${esc(item.objective)}</textarea></div>
        <div class="form-group span-2"><label>验收标准（每行一条）</label><textarea class="ms-acceptance" rows="2">${esc((item.acceptance_criteria || []).join("\n"))}</textarea></div>
        <div class="form-group"><label>执行角色 ID</label><input class="ms-assigned" type="text" value="${esc((item.assigned_agent_ids || []).join(", "))}" /></div>
        <div class="form-group"><label>验证角色 ID</label><input class="ms-verifiers" type="text" value="${esc((item.verifier_agent_ids || []).join(", "))}" /></div>
      </div>
    </div>`).join("");

  const topicsHtml = (draft.plan.topics || []).map((item, index) => `
    <div class="planner-item" data-topic-index="${index}">
      <div class="planner-item-head"><strong>${esc(item.id)} · ${esc(item.title)}</strong><button type="button" class="btn btn-sm btn-danger" data-remove-topic="${index}">删除</button></div>
      <div class="planner-grid">
        <div class="form-group"><label>话题标题</label><input class="topic-title" type="text" required value="${esc(item.title)}" /></div>
        <div class="form-group"><label>参与角色 ID（留空则全体）</label><input class="topic-participants" type="text" value="${esc((item.participant_agent_ids || []).join(", "))}" /></div>
        <div class="form-group span-2"><label>讨论焦点</label><textarea class="topic-focus" rows="3" required>${esc(item.focus)}</textarea></div>
      </div>
    </div>`).join("");

  const html = `
    <form id="plannerForm">
      <div class="planner-step-note"><strong>第 2 步：预览确认。</strong>这里只是草稿，尚未创建会话。你可以修改、增删或换一批；确认后才开始运行。</div>
      <section class="planner-section">
        <h4>任务与拆解依据</h4>
        <div class="form-group"><label>任务目标</label><textarea id="plannerGoal" rows="3" required>${esc(draft.request.goal)}</textarea></div>
        <div class="form-group"><label>拆解依据</label><textarea id="plannerRationale" rows="2">${esc(draft.plan.rationale || "")}</textarea></div>
        <div class="form-hint">已选常驻角色：${esc((draft.request.agent_ids || []).join(", "))}</div>
      </section>
      <section class="planner-section">
        <div class="planner-item-head"><h4>${isTopicMode ? "话题拆解" : "里程碑计划"}</h4><button type="button" class="btn btn-sm btn-secondary" id="plannerAddItem">+ ${isTopicMode ? "添加话题" : "添加里程碑"}</button></div>
        <div id="plannerItems">${isTopicMode ? topicsHtml : milestonesHtml}</div>
      </section>
      <section class="planner-section">
        <div class="planner-item-head"><h4>动态角色 (${draft.dynamic_roles.length})</h4><button type="button" class="btn btn-sm btn-secondary" id="plannerAddRole">+ 添加角色</button></div>
        <div id="plannerRoles">${rolesHtml || `<div class="muted">本次未生成动态角色，将使用已选常驻角色。</div>`}</div>
      </section>
      <label class="checkbox-inline"><input type="checkbox" id="plannerSaveRoles" ${draft.save_dynamic_roles ? "checked" : ""} /> 确认后将动态角色保存到角色工坊，便于后续复用</label>
      <div class="planner-footer">
        <div class="planner-footer-actions"><button type="button" class="btn btn-ghost" id="plannerBack">← 返回修改任务</button><button type="button" class="btn btn-secondary" id="plannerRegenerate">↻ 换一批</button></div>
        <button type="submit" class="btn btn-primary">确认计划并启动</button>
      </div>
    </form>`;
  openModal(isTopicMode ? "确认话题讨论计划" : "确认自治执行计划", html, { wide: true });

  const syncDraft = () => {
    draft.request.goal = document.getElementById("plannerGoal").value.trim();
    draft.plan.goal = draft.request.goal;
    draft.plan.rationale = document.getElementById("plannerRationale").value.trim();
    draft.save_dynamic_roles = document.getElementById("plannerSaveRoles").checked;
    document.querySelectorAll("[data-role-index]").forEach((el) => {
      const index = Number(el.dataset.roleIndex);
      const previous = draft.dynamic_roles[index];
      draft.dynamic_roles[index] = {
        ...previous,
        id: el.querySelector(".role-id").value.trim(),
        name: el.querySelector(".role-name").value.trim(),
        title: el.querySelector(".role-title").value.trim(),
        stance: el.querySelector(".role-stance").value,
        runtime: el.querySelector(".role-runtime").value,
        permission_mode: el.querySelector(".role-permission").value,
        description: el.querySelector(".role-description").value.trim(),
        system_prompt: el.querySelector(".role-system").value.trim(),
        skills: splitCsv(el.querySelector(".role-skills").value),
        tools: splitCsv(el.querySelector(".role-tools").value),
      };
    });
    document.querySelectorAll("[data-milestone-index]").forEach((el) => {
      const item = draft.plan.milestones[Number(el.dataset.milestoneIndex)];
      item.title = el.querySelector(".ms-title").value.trim();
      item.objective = el.querySelector(".ms-objective").value.trim();
      item.acceptance_criteria = splitCsv(el.querySelector(".ms-acceptance").value);
      item.assigned_agent_ids = splitCsv(el.querySelector(".ms-assigned").value);
      item.verifier_agent_ids = splitCsv(el.querySelector(".ms-verifiers").value);
      item.expected_deliverables = splitCsv(el.querySelector(".ms-deliverables").value);
    });
    document.querySelectorAll("[data-topic-index]").forEach((el) => {
      const item = draft.plan.topics[Number(el.dataset.topicIndex)];
      item.title = el.querySelector(".topic-title").value.trim();
      item.focus = el.querySelector(".topic-focus").value.trim();
      item.participant_agent_ids = splitCsv(el.querySelector(".topic-participants").value);
    });
  };
  const mutateDraft = (callback) => {
    syncDraft();
    callback();
    renderPlannerPreview();
  };

  document.getElementById("plannerBack").addEventListener("click", () => {
    syncDraft();
    showNewSessionModal(draft.request);
  });
  document.getElementById("plannerRegenerate").addEventListener("click", () => previewSessionPlan(draft.request));
  document.getElementById("plannerAddRole").addEventListener("click", () => mutateDraft(() => {
    let index = draft.dynamic_roles.length + 1;
    while (draft.dynamic_roles.some((role) => role.id === `custom-${index}`)) index += 1;
    draft.dynamic_roles.push({
      id: `custom-${index}`, name: `自定义角色 ${index}`, title: "", stance: "custom",
      avatar: "🧩", color: "#6366f1", description: "", system_prompt: "请基于任务目标提供专业观点并回应其他角色。",
      runtime: "inherit", model_tier: "brain", permission_mode: "workspace_rw",
      skills: [], tools: ["workspace_write", "publish_artifact", "shared_board_write"],
    });
  }));
  document.querySelectorAll("[data-remove-role]").forEach((btn) => btn.addEventListener("click", () => mutateDraft(() => {
    draft.dynamic_roles.splice(Number(btn.dataset.removeRole), 1);
  })));
  document.getElementById("plannerAddItem").addEventListener("click", () => mutateDraft(() => {
    if (isTopicMode) {
      draft.plan.topics ||= [];
      draft.plan.topics.push({ id: `t${draft.plan.topics.length + 1}`, title: "新讨论话题", focus: draft.request.goal, participant_agent_ids: [], status: "pending", summary: "" });
    } else {
      const owner = draft.dynamic_roles[0]?.id || draft.request.agent_ids[0] || "architect";
      draft.plan.milestones.push({ id: `m${draft.plan.milestones.length + 1}`, title: "新里程碑", objective: draft.request.goal, acceptance_criteria: [], assigned_agent_ids: [owner], verifier_agent_ids: draft.request.agent_ids.includes("critic") ? ["critic"] : [], expected_deliverables: [], status: "pending" });
    }
  }));
  document.querySelectorAll("[data-remove-milestone]").forEach((btn) => btn.addEventListener("click", () => mutateDraft(() => {
    draft.plan.milestones.splice(Number(btn.dataset.removeMilestone), 1);
  })));
  document.querySelectorAll("[data-remove-topic]").forEach((btn) => btn.addEventListener("click", () => mutateDraft(() => {
    draft.plan.topics.splice(Number(btn.dataset.removeTopic), 1);
  })));
  document.getElementById("plannerForm").addEventListener("submit", (event) => {
    event.preventDefault();
    syncDraft();
    createSessionAndOpen({
      ...draft.request,
      plan: draft.plan,
      dynamic_roles: draft.dynamic_roles,
      save_dynamic_roles: draft.save_dynamic_roles,
      auto_start: true,
    });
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
          <div class="card-title" title="${esc(a.name)}"><span class="card-title-icon">${esc(a.avatar)}</span><span class="card-title-text">${esc(a.name)}</span></div>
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
    tag: sk.category_label || sk.category || "通用",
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
  const [skills, sources, toolsCatalog, knowledge] = await Promise.all([
    api("/api/skills"),
    api("/api/sources"),
    api("/api/tools/catalog"),
    api("/api/knowledge"),
  ]);
  state.skills = skills;
  state.sources = sources;
  state.toolsCatalog = toolsCatalog;
  state.knowledge = knowledge;
  renderSkillsView();
  renderSystemHeader();
}

function renderSkillsView() {
  document.getElementById("skillsCountLabel").textContent = state.skills.length;
  document.getElementById("sourcesCountLabel").textContent = state.sources.length;
  const builtinCount = (state.toolsCatalog.builtin_tools || []).length;
  const extCount = (state.toolsCatalog.external_tools || []).length;
  const toolsTotalEl = document.getElementById("toolsCountLabel");
  if (toolsTotalEl) toolsTotalEl.textContent = builtinCount + extCount;
  document.getElementById("extToolsCountLabel").textContent = extCount;
  const kbCountEl = document.getElementById("kbCountLabel");
  if (kbCountEl) kbCountEl.textContent = (state.knowledge.knowledge_bases || []).length;

  const sel = document.getElementById("skillSourceFilter");
  const prevVal = sel.value;
  sel.innerHTML =
    `<option value="">全部来源 (${state.skills.length})</option>` +
    state.sources.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.kind)})</option>`).join("");
  sel.value = prevVal;

  renderSkillCategoryChips();
  renderSkillsGrid();
  renderToolCategoryChips();
  renderToolsLibrary();
  renderSourcesList();
  renderExternalToolsList();
  renderKnowledgeBasesList();
}

function renderSkillCategoryChips() {
  const box = document.getElementById("skillCategoryChips");
  if (!box) return;
  const counts = new Map();
  const labels = new Map();
  for (const sk of state.skills) {
    const key = sk.category || "general";
    counts.set(key, (counts.get(key) || 0) + 1);
    labels.set(key, sk.category_label || key);
  }
  const orderedKeys = Array.from(counts.keys()).sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0));
  const chips = [
    `<button type="button" class="chip ${state.selectedSkillCategory === "all" ? "selected" : ""}" data-cat="all">全部技能 (${state.skills.length})</button>`,
    ...orderedKeys.map(
      (k) =>
        `<button type="button" class="chip ${state.selectedSkillCategory === k ? "selected" : ""}" data-cat="${esc(k)}">${SKILL_CATEGORY_ICONS[k] || "📘"} ${esc(labels.get(k))} (${counts.get(k)})</button>`
    ),
  ];
  box.innerHTML = chips.join("");
  box.querySelectorAll(".chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedSkillCategory = btn.dataset.cat;
      renderSkillCategoryChips();
      renderSkillsGrid();
    });
  });
}

function renderSkillsGrid() {
  const q = (document.getElementById("skillSearchInput").value || "").toLowerCase().trim();
  const srcFilter = document.getElementById("skillSourceFilter").value;
  const catFilter = state.selectedSkillCategory;

  const filtered = state.skills.filter((s) => {
    if (srcFilter && s.source_id !== srcFilter) return false;
    if (catFilter && catFilter !== "all" && s.category !== catFilter) return false;
    if (!q) return true;
    return (
      s.id.toLowerCase().includes(q) ||
      s.name.toLowerCase().includes(q) ||
      (s.category_label || "").toLowerCase().includes(q) ||
      (s.description || "").toLowerCase().includes(q) ||
      (s.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const grid = document.getElementById("skillsGrid");
  if (!filtered.length) {
    grid.innerHTML = `<div class="muted">没有匹配的公共技能。</div>`;
    return;
  }

  // Group skills cleanly by domain category
  const groups = new Map();
  for (const sk of filtered) {
    const key = sk.category || "general";
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        label: sk.category_label || key,
        items: [],
      });
    }
    groups.get(key).items.push(sk);
  }

  const orderedGroups = Array.from(groups.values()).sort((a, b) => b.items.length - a.items.length);

  grid.innerHTML = orderedGroups
    .map(
      (g) => `
      <div class="cat-group">
        <div class="cat-group-header">
          <div class="cat-group-title">
            <span>${SKILL_CATEGORY_ICONS[g.key] || "📘"}</span>
            <span>${esc(g.label)}</span>
            <span class="pill pill-accent">${g.items.length}</span>
          </div>
          <span class="muted" style="font-size:11.5px;">category: <code>${esc(g.key)}</code></span>
        </div>
        <div class="cards-grid">
          ${g.items
            .map(
              (sk) => `
              <div class="card">
                <div class="card-head">
                  <div class="card-title" title="${esc(sk.name)}"><span class="card-title-icon">${SKILL_CATEGORY_ICONS[sk.category] || "📘"}</span><span class="card-title-text">${esc(sk.name)}</span></div>
                  <span class="pill ${sk.editable ? "pill-green" : "pill-cyan"}">${esc(sk.editable ? "本地内置" : "research-cli")}</span>
                </div>
                <div class="meta-row">
                  <span class="pill" title="${esc(sk.id)}"><code>${esc(sk.id)}</code></span>
                  <span class="pill">${sk.files?.length || 1} 文件</span>
                </div>
                <p class="card-desc">${esc(sk.description || "无描述")}</p>
                ${
                  sk.tags?.length
                    ? `<div class="meta-row">${sk.tags.map((t) => `<span class="pill pill-accent">#${esc(t)}</span>`).join("")}</div>`
                    : ""
                }
                <div class="card-actions">
                  <button class="btn btn-sm btn-secondary btn-view-skill" data-sid="${esc(sk.id)}">👁 预览 SKILL.md & 脚本</button>
                  ${sk.editable ? `<button class="btn btn-sm btn-danger btn-del-skill" data-sid="${esc(sk.id)}">🗑 删除</button>` : ""}
                </div>
              </div>`
            )
            .join("")}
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

function renderToolCategoryChips() {
  const box = document.getElementById("toolCategoryChips");
  if (!box) return;
  const tools = state.toolsCatalog.builtin_tools || [];
  const counts = new Map();
  for (const t of tools) {
    counts.set(t.category, (counts.get(t.category) || 0) + 1);
  }
  const keys = Object.keys(TOOL_CATEGORY_META).filter((k) => counts.has(k));
  box.innerHTML = [
    `<button type="button" class="chip ${state.selectedToolCategory === "all" ? "selected" : ""}" data-tcat="all">全部内置工具 (${tools.length})</button>`,
    ...keys.map((k) => {
      const m = TOOL_CATEGORY_META[k];
      return `<button type="button" class="chip ${state.selectedToolCategory === k ? "selected" : ""}" data-tcat="${esc(k)}">${m.icon} ${esc(m.label)} (${counts.get(k)})</button>`;
    }),
  ].join("");

  box.querySelectorAll(".chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedToolCategory = btn.dataset.tcat;
      renderToolCategoryChips();
      renderToolsLibrary();
    });
  });
}

function renderToolsLibrary() {
  const host = document.getElementById("builtinToolsLibrary");
  if (!host) return;
  const q = (document.getElementById("toolSearchInput")?.value || "").toLowerCase().trim();
  const permFilter = document.getElementById("toolPermFilter")?.value || "";
  const catFilter = state.selectedToolCategory;
  const tools = state.toolsCatalog.builtin_tools || [];

  const filtered = tools.filter((t) => {
    if (catFilter !== "all" && t.category !== catFilter) return false;
    if (permFilter && t.permission !== permFilter) return false;
    if (!q) return true;
    const catLabel = TOOL_CATEGORY_META[t.category]?.label || t.category;
    return (
      t.name.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q) ||
      t.category.toLowerCase().includes(q) ||
      catLabel.toLowerCase().includes(q) ||
      t.permission.toLowerCase().includes(q)
    );
  });

  if (!filtered.length) {
    host.innerHTML = `<div class="muted">没有匹配的内置工具。</div>`;
    return;
  }

  // Compute which agents currently bind each tool
  const toolToAgents = new Map();
  for (const ag of state.agents) {
    for (const tname of ag.tools || []) {
      if (!toolToAgents.has(tname)) toolToAgents.set(tname, []);
      toolToAgents.get(tname).push(ag);
    }
  }

  const groups = new Map();
  for (const t of filtered) {
    if (!groups.has(t.category)) groups.set(t.category, []);
    groups.get(t.category).push(t);
  }

  const permBadge = (perm) => {
    if (perm === "shell_exec") return `<span class="pill pill-amber">shell_exec</span>`;
    if (perm === "workspace_rw") return `<span class="pill pill-cyan">workspace_rw</span>`;
    return `<span class="pill pill-green">readonly</span>`;
  };

  host.innerHTML = Array.from(groups.entries())
    .map(([catKey, items]) => {
      const meta = TOOL_CATEGORY_META[catKey] || { icon: "🛠️", label: catKey };
      return `
        <div class="cat-group">
          <div class="cat-group-header">
            <div class="cat-group-title">
              <span>${meta.icon}</span>
              <span>${esc(meta.label)}</span>
              <span class="pill pill-accent">${items.length}</span>
            </div>
            <span class="muted" style="font-size:11.5px;">category: <code>${esc(catKey)}</code></span>
          </div>
          <div class="cards-grid">
            ${items
              .map((t) => {
                const bound = toolToAgents.get(t.name) || [];
                return `
                  <div class="card">
                    <div class="card-head">
                      <div class="card-title" title="${esc(t.name)}"><span class="card-title-icon">🛠️</span><span class="card-title-text"><code>${esc(t.name)}</code></span></div>
                      ${permBadge(t.permission)}
                    </div>
                    <p class="card-desc">${esc(t.description)}</p>
                    <div class="meta-row" style="margin-top:auto;">
                      ${
                        bound.length
                          ? bound.map((ag) => `<span class="pill">${esc(ag.avatar)} @${esc(ag.id)}</span>`).join("")
                          : `<span class="muted" style="font-size:11.5px;">按需挂载（如 --workdir 模式自动启用）</span>`
                      }
                    </div>
                  </div>`;
              })
              .join("")}
          </div>
        </div>`;
    })
    .join("");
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

// --- External Knowledge Bases (Card Grid) & Visual Capabilities Catalog & Local MLX ---
function formatKbSize(bytes) {
  if (!bytes) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.round(bytes / 1024)} KB`;
}

function renderKnowledgeBasesList() {
  const box = document.getElementById("kbList");
  if (!box) return;
  const kbs = state.knowledge.knowledge_bases || [];
  const docs = state.knowledge.docs || [];
  if (!kbs.length) {
    box.innerHTML = `<div class="muted">暂无外接知识库，点击上方「+ 接入本地知识库」挂载本地 Markdown/HTML 文档目录。</div>`;
    return;
  }

  box.innerHTML = kbs
    .map((kb) => {
      const kbDocs = docs.filter((d) => d.kb_id === kb.id && (d.format === "html" || d.format === "htm"));
      const displayDocs = kbDocs.length ? kbDocs : docs.filter((d) => d.kb_id === kb.id);
      const docCardsHtml = displayDocs.length
        ? `<div class="cards-grid">
             ${displayDocs
               .map((d) => {
                 const isHtml = d.format === "html" || d.format === "htm";
                 const fmtBadge = isHtml ? "pill-cyan" : "pill-accent";
                 const headingsHtml = (d.headings || []).slice(0, 3).length
                   ? `<ul class="kb-headings-preview">${d.headings
                       .slice(0, 3)
                       .map((h) => `<li title="${esc(h)}">${esc(h)}</li>`)
                       .join("")}</ul>`
                   : `<p class="card-desc">点击按原样渲染查看完整 HTML 报告（保留原始排版、SVG 图表与交互）。</p>`;
                 return `
                   <div class="card">
                     <div class="card-head">
                       <div class="card-title" title="${esc(d.title)}">
                         <span class="card-title-icon">${isHtml ? "📑" : "📝"}</span>
                         <span class="card-title-text">${esc(d.title)}</span>
                       </div>
                       <span class="pill ${fmtBadge}">${esc(d.format.toUpperCase())}</span>
                     </div>
                     <div class="meta-row">
                       <span class="pill" title="${esc(d.rel_path)}"><code>${esc(d.rel_path)}</code></span>
                       <span class="pill">${formatKbSize(d.size)}</span>
                     </div>
                     ${headingsHtml}
                     <div class="card-actions">
                       <button class="btn btn-sm btn-secondary btn-open-kb-doc" data-kbid="${esc(d.kb_id)}" data-rel="${esc(d.rel_path)}" data-title="${esc(d.title)}" data-fmt="${esc(d.format)}">📖 原样阅读报告</button>
                       ${isHtml ? `<a class="btn btn-sm btn-ghost" style="text-decoration:none;" href="/api/knowledge/raw?kb_id=${encodeURIComponent(d.kb_id)}&rel_path=${encodeURIComponent(d.rel_path)}" target="_blank" rel="noopener">↗ 新标签全屏</a>` : ""}
                     </div>
                   </div>`;
               })
               .join("")}
           </div>`
        : `<div class="muted" style="padding:8px 0;">当前知识库暂无 HTML 报告（请检查目录路径或点击刷新索引）。</div>`;

      return `
        <div class="cat-group">
          <div class="kb-source-banner">
            <div style="flex:1;min-width:260px;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong style="font-size:15px;">🧠 ${esc(kb.name)}</strong>
                <span class="pill pill-cyan"><code>${esc(kb.id)}</code></span>
                <span class="pill ${kb.enabled ? "pill-green" : "pill-amber"}">${kb.enabled ? `已索引 ${kb.doc_count} 篇文档` : "已停用"}</span>
                ${kb.is_builtin ? `<span class="pill">默认接入</span>` : ""}
              </div>
              <p class="card-desc" style="margin-top:5px;">${esc(kb.description || "")}</p>
              <div class="muted" style="font-size:11.5px;margin-top:4px;">路径：<code>${esc(kb.location)}</code></div>
              ${kb.last_error ? `<div style="color:var(--red-text);font-size:12px;margin-top:4px;">⚠ ${esc(kb.last_error)}</div>` : ""}
            </div>
            <div class="toolbar-actions">
              <button class="btn btn-sm btn-ghost btn-toggle-kb" data-id="${esc(kb.id)}" data-enabled="${!kb.enabled}">${kb.enabled ? "停用" : "启用"}</button>
              ${!kb.is_builtin ? `<button class="btn btn-sm btn-danger btn-del-kb" data-id="${esc(kb.id)}">移除</button>` : ""}
            </div>
          </div>
          ${docCardsHtml}
        </div>`;
    })
    .join("");

  box.querySelectorAll(".btn-toggle-kb").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/knowledge/${btn.dataset.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: btn.dataset.enabled === "true" }),
      });
      await reloadSkillsAndSources();
    });
  });
  box.querySelectorAll(".btn-del-kb").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("确认移除该外接知识库？")) return;
      await api(`/api/knowledge/${btn.dataset.id}`, { method: "DELETE" });
      await reloadSkillsAndSources();
      toast("外接知识库已移除");
    });
  });
  box.querySelectorAll(".btn-open-kb-doc").forEach((btn) => {
    btn.addEventListener("click", () =>
      openKbDocModal(btn.dataset.kbid, btn.dataset.rel, btn.dataset.title, btn.dataset.fmt)
    );
  });
}

async function runKbSearch() {
  const q = (document.getElementById("kbSearchInput")?.value || "").trim();
  const resBox = document.getElementById("kbSearchResults");
  if (!q || !resBox) return;
  const hits = await api(`/api/knowledge/search?q=${encodeURIComponent(q)}&top_k=8`);
  if (!hits.length) {
    resBox.innerHTML = `<div class="muted">未检索到与 "${esc(q)}" 相关的知识库文档。</div>`;
    return;
  }
  resBox.innerHTML = `
    <div class="cat-group-header" style="margin-bottom:8px;">
      <div class="cat-group-title"><span>🔍 检索命中结果</span><span class="pill pill-green">${hits.length} 篇</span></div>
      <button type="button" class="btn btn-sm btn-ghost" id="btnClearKbSearch">清空结果</button>
    </div>
    <div class="cards-grid">
      ${hits
        .map(
          (h) => `
          <div class="card" style="border-left:3.5px solid var(--green);">
            <div class="card-head">
              <div class="card-title" title="${esc(h.title)}"><span class="card-title-icon">📄</span><span class="card-title-text">${esc(h.title)}</span></div>
              <span class="pill pill-green">相关度 ${h.score}</span>
            </div>
            <div class="meta-row">
              <span class="pill pill-cyan">${esc(h.kb_id)}</span>
              <span class="pill"><code>${esc(h.rel_path)}</code></span>
            </div>
            ${(h.snippets || []).slice(0, 2).map((s) => `<p class="card-desc">… ${esc(s)} …</p>`).join("")}
            <div class="card-actions">
              <button class="btn btn-sm btn-secondary btn-hit-doc" data-kbid="${esc(h.kb_id)}" data-rel="${esc(h.rel_path)}" data-title="${esc(h.title)}">📖 原样阅读报告</button>
            </div>
          </div>`
        )
        .join("")}
    </div>`;
  document.getElementById("btnClearKbSearch")?.addEventListener("click", () => {
    resBox.innerHTML = "";
  });
  resBox.querySelectorAll(".btn-hit-doc").forEach((btn) => {
    btn.addEventListener("click", () => openKbDocModal(btn.dataset.kbid, btn.dataset.rel, btn.dataset.title));
  });
}

async function openKbDocModal(kbId, relPath, title = "", fmt = "") {
  const isHtml =
    fmt === "html" || fmt === "htm" || relPath.toLowerCase().endsWith(".html") || relPath.toLowerCase().endsWith(".htm");
  if (isHtml) {
    const rawUrl = `/api/knowledge/raw?kb_id=${encodeURIComponent(kbId)}&rel_path=${encodeURIComponent(relPath)}`;
    openModal(
      `📑 ${title || relPath}`,
      `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
         <div class="meta-row" style="margin:0;">
           <span class="pill pill-cyan">${esc(kbId)}</span>
           <span class="pill"><code>${esc(relPath)}</code></span>
           <span class="pill pill-green">原样 HTML 渲染</span>
         </div>
         <a class="btn btn-sm btn-secondary" style="text-decoration:none;" href="${rawUrl}" target="_blank" rel="noopener">↗ 新标签页全屏打开</a>
       </div>
       <iframe class="kb-iframe" src="${rawUrl}" title="${esc(title || relPath)}"></iframe>`,
      { wide: true }
    );
    return;
  }

  const doc = await api(`/api/knowledge/doc?kb_id=${encodeURIComponent(kbId)}&rel_path=${encodeURIComponent(relPath)}&max_chars=18000`);
  openModal(
    `知识库文档 · ${doc.title} (${doc.rel_path})`,
    `<div class="meta-row" style="margin-bottom:10px;">
       <span class="pill pill-cyan">${esc(doc.kb_name)}</span>
       <span class="pill">已提取正文 ${doc.returned_chars} / ${doc.total_chars} 字符</span>
     </div>
     <div class="md-viewer-box md-content">${renderMarkdown(doc.content)}</div>`
  );
  wireCodeCopyButtons(document.getElementById("modalBody"));
}

function showAddKbModal() {
  openModal(
    "接入外部本地知识库",
    `
    <form id="addKbForm">
      <div class="form-group">
        <label>知识库名称 *</label>
        <input type="text" id="kbName" required placeholder="例如：个人科研笔记库" />
      </div>
      <div class="form-group">
        <label>本地目录绝对路径 *</label>
        <input type="text" id="kbLocation" required placeholder="/Users/chenxiang/Downloads/Git/deep-mind/deep-research" />
      </div>
      <div class="form-group">
        <label>简介（可选）</label>
        <input type="text" id="kbDesc" placeholder="描述包含哪些领域的 HTML / Markdown / 文档资料..." />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="submit" class="btn btn-primary">接入并建立索引</button>
      </div>
    </form>`
  );
  document.getElementById("addKbForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/knowledge", {
        method: "POST",
        body: JSON.stringify({
          name: document.getElementById("kbName").value.trim(),
          location: document.getElementById("kbLocation").value.trim(),
          description: document.getElementById("kbDesc").value.trim(),
          enabled: true,
        }),
      });
      await reloadSkillsAndSources();
      closeModal();
      toast("外部知识库接入成功");
    } catch (err) {
      toast(`接入失败: ${err.message}`);
    }
  });
}

async function showCapabilitiesCatalogModal() {
  const [catData, yamlText] = await Promise.all([api("/api/catalog"), api("/api/catalog/yaml")]);
  const s = catData.summary || {};
  let activeTab = "skills";

  const html = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
      <div class="muted">同步文件：<code>${esc(catData.catalog_file || "configs/capabilities_catalog.yaml")}</code></div>
      <div class="toolbar-actions">
        <button type="button" class="btn btn-sm btn-secondary" id="btnCopyCatalogYaml">📋 复制 YAML</button>
        <button type="button" class="btn btn-sm btn-ghost" id="btnDownloadCatalogYaml">⬇ 下载 YAML</button>
      </div>
    </div>

    <div class="kpi-strip">
      <div class="kpi-card"><div class="kpi-num">${s.skills_count ?? 0}</div><div class="kpi-label">公共技能（6大类）</div></div>
      <div class="kpi-card"><div class="kpi-num">${s.builtin_tools_count ?? 0}</div><div class="kpi-label">内置工具能力</div></div>
      <div class="kpi-card"><div class="kpi-num">${s.external_tools_count ?? 0}</div><div class="kpi-label">外部 Python 工具</div></div>
      <div class="kpi-card"><div class="kpi-num">${s.knowledge_bases_count ?? 0}</div><div class="kpi-label">外接知识库</div></div>
    </div>

    <div class="mode-toggle" id="catalogModalTabs" style="margin-bottom:12px;">
      <button type="button" class="active" data-ctab="skills">📚 技能清单 (${(catData.skills || []).length})</button>
      <button type="button" data-ctab="tools">🛠️ 工具清单 (${(catData.builtin_tools || []).length})</button>
      <button type="button" data-ctab="kbs">🧠 知识库 (${(catData.knowledge_bases || []).length})</button>
      <button type="button" data-ctab="yaml">📄 原始 YAML</button>
    </div>

    <div id="catalogModalHost"></div>
  `;

  openModal("统一能力清单 · Capabilities Catalog", html);

  const renderTab = () => {
    const host = document.getElementById("catalogModalHost");
    if (!host) return;
    if (activeTab === "skills") {
      host.innerHTML = `
        <div class="catalog-table-wrap">
          <table class="catalog-table">
            <thead><tr><th>Skill ID（配置复制用）</th><th>分类</th><th>来源</th><th>简介</th></tr></thead>
            <tbody>
              ${(catData.skills || [])
                .map(
                  (sk) => `<tr>
                    <td><code>${esc(sk.id)}</code></td>
                    <td><span class="pill pill-accent">${esc(sk.category_label || sk.category)}</span></td>
                    <td><span class="pill">${esc(sk.source)}</span></td>
                    <td>${esc((sk.description || "").slice(0, 120))}</td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`;
    } else if (activeTab === "tools") {
      host.innerHTML = `
        <div class="catalog-table-wrap">
          <table class="catalog-table">
            <thead><tr><th>工具名称</th><th>分类</th><th>权限</th><th>用途说明</th></tr></thead>
            <tbody>
              ${(catData.builtin_tools || [])
                .map(
                  (t) => `<tr>
                    <td><code>${esc(t.name)}</code></td>
                    <td><span class="pill">${esc(TOOL_CATEGORY_META[t.category]?.label || t.category)}</span></td>
                    <td><span class="pill ${t.permission === "shell_exec" ? "pill-amber" : t.permission === "workspace_rw" ? "pill-cyan" : "pill-green"}">${esc(t.permission)}</span></td>
                    <td>${esc(t.description)}</td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`;
    } else if (activeTab === "kbs") {
      host.innerHTML = `
        <div class="catalog-table-wrap">
          <table class="catalog-table">
            <thead><tr><th>KB ID</th><th>名称</th><th>文档数</th><th>目录路径</th></tr></thead>
            <tbody>
              ${(catData.knowledge_bases || [])
                .map(
                  (kb) => `<tr>
                    <td><code>${esc(kb.id)}</code></td>
                    <td><strong>${esc(kb.name)}</strong></td>
                    <td><span class="pill pill-green">${kb.doc_count}</span></td>
                    <td><code>${esc(kb.location)}</code></td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`;
    } else {
      host.innerHTML = `<pre class="code-viewer">${esc(yamlText)}</pre>`;
    }
  };

  document.querySelectorAll("#catalogModalTabs button").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#catalogModalTabs button").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.ctab;
      renderTab();
    });
  });

  document.getElementById("btnCopyCatalogYaml")?.addEventListener("click", async () => {
    await navigator.clipboard.writeText(yamlText);
    toast("已复制完整 capabilities_catalog.yaml 到剪贴板");
  });
  document.getElementById("btnDownloadCatalogYaml")?.addEventListener("click", () => {
    window.open("/api/catalog/yaml", "_blank");
  });

  renderTab();
}

// --- Local Apple Silicon MLX (4B / 9B) One-Click Launcher ---
function renderMlxHeaderPill() {
  const dot = document.getElementById("mlxStatusDot");
  const label = document.getElementById("mlxBtnLabel");
  if (!dot || !label) return;
  const running = state.mlxModels.filter((m) => m.state === "running");
  const starting = state.mlxModels.filter((m) => m.state === "starting");
  dot.classList.remove("running", "starting");
  if (running.length) {
    dot.classList.add("running");
    label.textContent = `⚡ MLX ${running.map((m) => m.variant.toUpperCase()).join("+")} 运行中`;
  } else if (starting.length) {
    dot.classList.add("starting");
    label.textContent = `⚡ MLX ${starting[0].variant.toUpperCase()} 启动中...`;
  } else {
    label.textContent = "⚡ 本地 MLX (4B/9B)";
  }
}

async function refreshMlxStatus() {
  const res = await api("/api/mlx/status");
  state.mlxModels = res.models || [];
  renderMlxHeaderPill();
  return state.mlxModels;
}

function showMlxModal() {
  // Open immediately (0ms) with cached state, then silently refresh in background
  openModal("⚡ 本地 Apple Silicon MLX 推理服务（Qwen3.5 4B / 9B 一键拉起）", `<div id="mlxModalBody"></div>`);
  renderMlxModalBody();

  refreshMlxStatus()
    .then(() => {
      if (document.getElementById("mlxModalBody")) renderMlxModalBody();
    })
    .catch(() => {});

  state.mlxPollTimer = setInterval(async () => {
    try {
      await refreshMlxStatus();
      if (document.getElementById("mlxModalBody")) {
        renderMlxModalBody();
      }
    } catch {
      // ignore transient poll errors
    }
  }, 2500);
}

function renderMlxModalBody() {
  const host = document.getElementById("mlxModalBody");
  if (!host) return;
  const models = state.mlxModels || [];

  host.innerHTML = `
    <p class="muted" style="margin-bottom:12px;">
      直接复用 <code>research-cli/checkpoints/</code> 与 <code>.venv-optiq</code> 一键拉起本地大模型；支持 <strong>4B（端口 8103）</strong> 与 <strong>9B（端口 8105）</strong> 独立或同时运行，拉起后在「Agent 角色工坊」选择模型档位 <code>local_4b</code> / <code>local_9b</code> 即可离线协作。
    </p>
    <div class="mlx-grid">
      ${models
        .map((m) => {
          const statePill =
            m.state === "running"
              ? `<span class="pill pill-green">● 运行中</span>`
              : m.state === "starting"
              ? `<span class="pill pill-amber">◐ 加载权重中...</span>`
              : m.state === "failed"
              ? `<span class="pill pill-red">✖ 启动失败</span>`
              : `<span class="pill">○ 未启动</span>`;

          return `
            <div class="mlx-card ${esc(m.state)}">
              <div class="card-head">
                <div class="card-title" title="${esc(m.display_name)}">
                  <span class="card-title-icon">🍎</span>
                  <span class="card-title-text">${esc(m.display_name)}</span>
                </div>
                ${statePill}
              </div>

              <div class="mlx-metrics">
                <div class="mlx-metric"><div class="mlx-metric-label">磁盘体积</div><div class="mlx-metric-val">${esc(m.disk_size)}</div></div>
                <div class="mlx-metric"><div class="mlx-metric-label">峰值内存</div><div class="mlx-metric-val">${esc(m.peak_memory)}</div></div>
                <div class="mlx-metric"><div class="mlx-metric-label">参考速度</div><div class="mlx-metric-val">${esc(m.speed_hint)}</div></div>
              </div>

              <p class="card-desc">${esc(m.recommended_for)}</p>

              <div class="meta-row">
                <span class="pill pill-cyan">档位: <code>${esc(m.tier_name)}</code></span>
                <span class="pill">API: <code>${esc(m.base_url)}</code></span>
                <span class="pill ${m.checkpoint_ready ? "pill-green" : "pill-red"}">${m.checkpoint_ready ? "权重就绪" : "缺少权重"}</span>
              </div>

              <div class="form-grid" style="margin-top:4px;">
                <div class="form-group" style="margin-bottom:0;">
                  <label>推理后端</label>
                  <select class="mlx-backend-sel" data-var="${esc(m.variant)}" ${m.state === "running" || m.state === "starting" ? "disabled" : ""}>
                    <option value="optiq" ${m.backend === "optiq" ? "selected" : ""}>optiq（MTP + KV-Cache）</option>
                    <option value="mlx-lm" ${m.backend === "mlx-lm" ? "selected" : ""}>mlx-lm（轻量极简）</option>
                  </select>
                </div>
                <div class="form-group" style="margin-bottom:0;justify-content:flex-end;">
                  <label class="checkbox-inline" style="margin-top:20px;">
                    <input type="checkbox" class="mlx-think-cb" data-var="${esc(m.variant)}" />
                    启用思考链 (Thinking)
                  </label>
                </div>
              </div>

              <div class="card-actions">
                ${
                  m.state === "running" || m.state === "starting"
                    ? `<button type="button" class="btn btn-sm btn-danger btn-mlx-stop" data-var="${esc(m.variant)}">⏹ 停止 ${m.variant.toUpperCase()}</button>`
                    : `<button type="button" class="btn btn-sm btn-primary btn-mlx-start" data-var="${esc(m.variant)}" ${!m.checkpoint_ready ? "disabled" : ""}>▶ 一键拉起 ${m.variant.toUpperCase()}</button>`
                }
                <button type="button" class="btn btn-sm btn-ghost btn-mlx-logs" data-var="${esc(m.variant)}">📜 查看日志</button>
              </div>
            </div>`;
        })
        .join("")}
    </div>
    <div id="mlxLogBox" style="margin-top:12px;"></div>
  `;

  host.querySelectorAll(".btn-mlx-start").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const v = btn.dataset.var;
      const backend = host.querySelector(`.mlx-backend-sel[data-var="${v}"]`)?.value || "optiq";
      const thinking = Boolean(host.querySelector(`.mlx-think-cb[data-var="${v}"]`)?.checked);
      try {
        await api("/api/mlx/start", {
          method: "POST",
          body: JSON.stringify({ variant: v, backend, thinking, mtp: backend === "optiq" }),
        });
        toast(`正在拉起本地 MLX ${v.toUpperCase()}（${backend}），首次加载约 5-12 秒...`);
        await refreshMlxStatus();
        renderMlxModalBody();
      } catch (err) {
        toast(`启动失败: ${err.message}`);
      }
    });
  });

  host.querySelectorAll(".btn-mlx-stop").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const v = btn.dataset.var;
      await api("/api/mlx/stop", { method: "POST", body: JSON.stringify({ variant: v }) });
      toast(`已停止本地 MLX ${v.toUpperCase()}`);
      await refreshMlxStatus();
      renderMlxModalBody();
    });
  });

  host.querySelectorAll(".btn-mlx-logs").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const v = btn.dataset.var;
      const res = await api(`/api/mlx/logs/${v}`);
      const logBox = document.getElementById("mlxLogBox");
      if (logBox) {
        logBox.innerHTML = `<div class="muted" style="margin-bottom:4px;">mlx_${esc(v)}.log 最近日志：</div><pre class="code-viewer" style="max-height:200px;">${esc(res.logs || "（暂无日志输出）")}</pre>`;
      }
    });
  });
}

init();
