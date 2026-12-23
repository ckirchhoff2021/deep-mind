(() => {
  "use strict";

  const COLOR_MAP = {
    yellow: { label: "重点", hex: "#f59e0b" },
    green: { label: "启发", hex: "#10b981" },
    blue: { label: "待查", hex: "#3b82f6" },
    pink: { label: "存疑", hex: "#ec4899" },
  };

  const state = {
    view: "home", // 'home' | 'reader'
    docs: [],
    homeFilter: "all",
    homeSort: "recent",
    activeDocId: null,
    activeDoc: null,
    tocHeadings: [],
    activeHeadingId: "",
    scrollRatio: 0,
    models: [],
    selectedModel: localStorage.getItem("dr_reader_model") || "brain",
    theme: localStorage.getItem("dr_reader_theme") || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    panelOpen: localStorage.getItem("dr_reader_panel_open") !== "false" && window.innerWidth >= 1200,
    hideNativeToc: localStorage.getItem("dr_reader_hide_native_toc") !== "false",
    summary: null,
    messages: [],
    highlights: [],
    notes: [],
    hlFilter: "all",
    focusedHlId: null,
    pendingQuote: "",
    editingNoteId: null,
    notePreviewMode: false,
    allNotesView: "notes",
    bridgeReady: false,
    pendingScrollHlId: null,
    pendingRestoreScroll: false,
    abortCtrl: null,
    streamKind: null, // 'summary' | 'chat' | 'note'
    elapsedTimer: null,
  };

  const $ = (id) => document.getElementById(id);

  const els = {
    // topbar
    homeBtn: $("home-btn"),
    toggleTocBtn: $("toggle-toc-btn"),
    brandLink: $("brand-link"),
    topbarDivider: $("topbar-divider"),
    activeDocTitle: $("active-doc-title"),
    topbarProgressPill: $("topbar-progress-pill"),
    modelSelect: $("model-select"),
    allNotesBtn: $("all-notes-btn"),
    toggleNativeTocBtn: $("toggle-native-toc-btn"),
    exportMdBtn: $("export-md-btn"),
    themeToggleBtn: $("theme-toggle-btn"),
    togglePanelBtn: $("toggle-panel-btn"),
    panelToggleCount: $("panel-toggle-count"),
    // home
    homeView: $("home-view"),
    homeStats: $("home-stats"),
    homeSearch: $("home-search"),
    homeFilters: $("home-filters"),
    homeSort: $("home-sort"),
    homeGrid: $("home-grid"),
    homeRefreshBtn: $("home-refresh-btn"),
    homeAllNotesBtn: $("home-all-notes-btn"),
    // reader
    readerView: $("reader-view"),
    tocSidebar: $("toc-sidebar"),
    tocCount: $("toc-count"),
    tocList: $("toc-list"),
    tocProgressText: $("toc-progress-text"),
    tocProgressBar: $("toc-progress-bar"),
    scrollTopBtn: $("scroll-top-btn"),
    markDoneBtn: $("mark-done-btn"),
    docFrame: $("doc-frame"),
    panelResizer: $("panel-resizer"),
    rightPanel: $("right-panel"),
    // tabs
    tabBtns: () => document.querySelectorAll(".tab-btn"),
    tabPanes: () => document.querySelectorAll(".tab-pane"),
    badgeChat: $("badge-chat"),
    badgeHighlights: $("badge-highlights"),
    badgeNotes: $("badge-notes"),
    // summary
    summaryMeta: $("summary-meta"),
    summaryBody: $("summary-body"),
    summaryContent: $("summary-content"),
    summaryThinkingToggle: $("summary-thinking-toggle"),
    summaryThinkingBox: $("summary-thinking-box"),
    summaryThinkingTitle: $("summary-thinking-title"),
    summaryThinkingText: $("summary-thinking-text"),
    genSummaryBtn: $("gen-summary-btn"),
    stopSummaryBtn: $("stop-summary-btn"),
    saveSummaryNoteBtn: $("save-summary-note-btn"),
    // chat
    chatMeta: $("chat-meta"),
    chatMessages: $("chat-messages"),
    chatThinkingToggle: $("chat-thinking-toggle"),
    chatInput: $("chat-input"),
    sendChatBtn: $("send-chat-btn"),
    stopChatBtn: $("stop-chat-btn"),
    clearChatBtn: $("clear-chat-btn"),
    chatQuoteBox: $("chat-quote-box"),
    chatQuoteText: $("chat-quote-text"),
    clearQuoteBtn: $("clear-quote-btn"),
    // highlights
    hlFilters: $("highlight-filters"),
    hlList: $("highlights-list"),
    // notes
    newNoteBtn: $("new-note-btn"),
    aiGenNoteBtn: $("ai-gen-note-btn"),
    stopNoteBtn: $("stop-note-btn"),
    aiNoteFocusInput: $("ai-note-focus-input"),
    notesListView: $("notes-list-view"),
    noteEditorView: $("note-editor-view"),
    noteBackBtn: $("note-back-btn"),
    notePreviewToggle: $("note-preview-toggle"),
    noteDeleteBtn: $("note-delete-btn"),
    noteSaveBtn: $("note-save-btn"),
    noteTitleInput: $("note-title-input"),
    noteTagsInput: $("note-tags-input"),
    noteContentInput: $("note-content-input"),
    noteContentPreview: $("note-content-preview"),
    // modal
    allNotesModal: $("all-notes-modal"),
    allNotesBackdrop: $("all-notes-backdrop"),
    closeAllNotesBtn: $("close-all-notes-btn"),
    allNotesSearch: $("all-notes-search"),
    allNotesBody: $("all-notes-body"),
    toast: $("toast"),
  };

  let toastTimer = null;
  function showToast(msg, ms = 2400) {
    els.toast.textContent = msg;
    els.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add("hidden"), ms);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHref(url) {
    const u = String(url || "").trim();
    if (/^(https?:\/\/|#)/i.test(u)) return escapeHtml(u);
    return "#";
  }

  function renderInlineMd(escaped) {
    let out = escaped;
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, url) => {
      return `<a href="${safeHref(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });
    return out;
  }

  function renderMarkdown(md) {
    if (!md) return "";
    const codeBlocks = [];
    const text = String(md).replace(/```([\w-]*)\n([\s\S]*?)```/g, (_m, _lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre><code>${escapeHtml(code)}</code></pre>`);
      return `\u0000CODE_${idx}\u0000`;
    });

    const lines = text.split(/\r?\n/);
    const out = [];
    let inUl = false;
    let inOl = false;
    let inTable = false;

    const closeLists = () => {
      if (inUl) { out.push("</ul>"); inUl = false; }
      if (inOl) { out.push("</ol>"); inOl = false; }
    };
    const closeTable = () => {
      if (inTable) { out.push("</tbody></table>"); inTable = false; }
    };

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (/^\u0000CODE_\d+\u0000$/.test(trimmed)) {
        closeLists(); closeTable();
        out.push(codeBlocks[parseInt(trimmed.match(/\d+/)[0], 10)] || "");
        continue;
      }
      if (!trimmed) { closeLists(); closeTable(); continue; }

      if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
        const nextLine = (lines[i + 1] || "").trim();
        const cells = trimmed.slice(1, -1).split("|").map((c) => renderInlineMd(escapeHtml(c.trim())));
        if (!inTable && /^\|[\s:|-]+\|$/.test(nextLine)) {
          closeLists();
          out.push("<table><thead><tr>" + cells.map((c) => `<th>${c}</th>`).join("") + "</tr></thead><tbody>");
          inTable = true;
          i++;
          continue;
        }
        if (inTable) {
          out.push("<tr>" + cells.map((c) => `<td>${c}</td>`).join("") + "</tr>");
          continue;
        }
      } else {
        closeTable();
      }

      const hm = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hm) {
        closeLists();
        const lvl = hm[1].length;
        out.push(`<h${lvl}>${renderInlineMd(escapeHtml(hm[2]))}</h${lvl}>`);
        continue;
      }
      if (trimmed.startsWith(">")) {
        closeLists();
        out.push(`<blockquote>${renderInlineMd(escapeHtml(trimmed.slice(1).trim()))}</blockquote>`);
        continue;
      }
      const ulm = trimmed.match(/^[-*+]\s+(.*)$/);
      if (ulm) {
        if (inOl) { out.push("</ol>"); inOl = false; }
        if (!inUl) { out.push("<ul>"); inUl = true; }
        const tm = ulm[1].match(/^\[( |x|X)\]\s+(.*)$/);
        if (tm) {
          const checked = tm[1].toLowerCase() === "x" ? "checked" : "";
          out.push(`<li class="task-item"><label><input type="checkbox" ${checked} disabled /> ${renderInlineMd(escapeHtml(tm[2]))}</label></li>`);
        } else {
          out.push(`<li>${renderInlineMd(escapeHtml(ulm[1]))}</li>`);
        }
        continue;
      }
      const olm = trimmed.match(/^\d+\.\s+(.*)$/);
      if (olm) {
        if (inUl) { out.push("</ul>"); inUl = false; }
        if (!inOl) { out.push("<ol>"); inOl = true; }
        out.push(`<li>${renderInlineMd(escapeHtml(olm[1]))}</li>`);
        continue;
      }
      if (/^---+$/.test(trimmed)) {
        closeLists();
        out.push("<hr />");
        continue;
      }
      closeLists();
      out.push(`<p>${renderInlineMd(escapeHtml(trimmed))}</p>`);
    }
    closeLists();
    closeTable();
    return out.join("\n");
  }

  function formatTime(iso) {
    if (!iso) return "尚未打开";
    return String(iso).replace("T", " ").slice(0, 16);
  }

  function formatCharCount(n) {
    const num = Number(n || 0);
    if (num >= 10000) return `${(num / 10000).toFixed(1)} 万字`;
    return `${num} 字`;
  }

  function docStatus(doc) {
    const pct = Math.round((doc.scroll_ratio || 0) * 100);
    if (pct >= 98) return "done";
    if (pct > 0 || doc.last_opened_at) return "reading";
    return "unread";
  }

  function statusLabel(st) {
    return st === "done" ? "已读完" : st === "reading" ? "阅读中" : "未开始";
  }

  async function apiJson(url, options = {}) {
    const resp = await fetch(url, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const body = await resp.json();
        detail = body.detail || detail;
      } catch (_e) {}
      throw new Error(detail);
    }
    return resp.json();
  }

  async function consumeSse(url, payload, handlers, signal) {
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
      signal,
    });
    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const body = await resp.json();
        detail = body.detail || detail;
      } catch (_e) {}
      throw new Error(detail);
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() || "";
      for (const block of blocks) {
        if (!block.trim()) continue;
        let eventName = "message";
        let dataLine = "";
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        try {
          handlers[eventName]?.(JSON.parse(dataLine));
        } catch (_e) {}
      }
    }
  }

  function startStreamTimer(onTick) {
    const start = Date.now();
    clearInterval(state.elapsedTimer);
    onTick(0);
    state.elapsedTimer = setInterval(() => {
      onTick(((Date.now() - start) / 1000).toFixed(1));
    }, 200);
  }

  function stopActiveStream() {
    clearInterval(state.elapsedTimer);
    if (state.abortCtrl) {
      state.abortCtrl.abort();
      state.abortCtrl = null;
    }
    state.streamKind = null;
  }

  // ---------- Theme & View Switching ----------
  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    els.themeToggleBtn.textContent = state.theme === "dark" ? "☀️" : "🌙";
    localStorage.setItem("dr_reader_theme", state.theme);
    postToIframe({ type: "reader:theme", theme: state.theme });
  }

  function applyPanelState() {
    els.rightPanel.classList.toggle("collapsed", !state.panelOpen);
    els.panelResizer.classList.toggle("hidden", !state.panelOpen);
    localStorage.setItem("dr_reader_panel_open", String(state.panelOpen));
  }

  function applyNativeTocState() {
    els.toggleNativeTocBtn.textContent = state.hideNativeToc ? "显示原目录" : "隐藏原目录";
    els.toggleNativeTocBtn.classList.toggle("toggled", state.hideNativeToc);
    localStorage.setItem("dr_reader_hide_native_toc", String(state.hideNativeToc));
    postToIframe({ type: "reader:native-toc", hidden: state.hideNativeToc });
  }

  function postToIframe(payload) {
    if (els.docFrame.contentWindow && state.activeDocId) {
      els.docFrame.contentWindow.postMessage(payload, window.location.origin);
    }
  }

  function switchView(view) {
    state.view = view;
    const isReader = view === "reader";
    els.homeView.classList.toggle("hidden", isReader);
    els.readerView.classList.toggle("hidden", !isReader);
    els.homeBtn.classList.toggle("hidden", !isReader);
    els.toggleTocBtn.classList.toggle("hidden", !isReader);
    els.topbarDivider.classList.toggle("hidden", !isReader);
    els.activeDocTitle.classList.toggle("hidden", !isReader);
    els.topbarProgressPill.classList.toggle("hidden", !isReader);
    els.toggleNativeTocBtn.classList.toggle("hidden", !isReader);
    els.exportMdBtn.classList.toggle("hidden", !isReader);
    els.togglePanelBtn.classList.toggle("hidden", !isReader);
    els.allNotesBtn.classList.toggle("hidden", isReader);
    if (isReader) {
      applyPanelState();
    } else {
      stopActiveStream();
      loadDocs();
    }
  }

  function goHome() {
    window.location.hash = "#/";
  }

  function navigateToDoc(docId, opts = {}) {
    state._pendingNavOpts = opts;
    const nextHash = `#/doc/${encodeURIComponent(docId)}`;
    if (window.location.hash === nextHash) {
      openDoc(docId, opts);
    } else {
      window.location.hash = nextHash;
    }
  }

  function handleHashRoute() {
    const hash = window.location.hash || "#/";
    const m = hash.match(/^#\/doc\/(.+)$/);
    if (m) {
      const docId = decodeURIComponent(m[1]);
      const opts = state._pendingNavOpts || {};
      state._pendingNavOpts = null;
      openDoc(docId, opts);
    } else {
      switchView("home");
    }
  }

  function switchTab(tabName) {
    els.tabBtns().forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    els.tabPanes().forEach((p) => p.classList.toggle("active", p.id === `tab-${tabName}`));
    if (!state.panelOpen) {
      state.panelOpen = true;
      applyPanelState();
    }
  }

  function updateProgressUI(ratio) {
    const clamped = Math.max(0, Math.min(1, Number(ratio || 0)));
    state.scrollRatio = clamped;
    const pct = Math.round(clamped * 100);
    els.topbarProgressPill.textContent = pct >= 98 ? "已读完" : `${pct}%`;
    els.topbarProgressPill.classList.toggle("done", pct >= 98);
    els.tocProgressText.textContent = `${pct}%`;
    els.tocProgressBar.style.width = `${pct}%`;
    els.tocProgressBar.classList.toggle("done", pct >= 98);
    const entry = state.docs.find((d) => d.doc_id === state.activeDocId);
    if (entry) entry.scroll_ratio = clamped;
  }

  let progressSaveTimer = null;
  function scheduleSaveProgress(docId, ratio) {
    clearTimeout(progressSaveTimer);
    progressSaveTimer = setTimeout(async () => {
      try {
        await apiJson(`/api/docs/${encodeURIComponent(docId)}/progress`, {
          method: "POST",
          body: JSON.stringify({ scroll_ratio: ratio }),
        });
      } catch (_e) {}
    }, 350);
  }

  function updateBadges() {
    const qaPairs = state.messages.filter((m) => m.role === "assistant").length;
    els.badgeChat.textContent = qaPairs ? String(qaPairs) : "";
    els.badgeHighlights.textContent = state.highlights.length ? String(state.highlights.length) : "";
    els.badgeNotes.textContent = state.notes.length ? String(state.notes.length) : "";
    const total = state.highlights.length + state.notes.length;
    els.panelToggleCount.textContent = total ? String(total) : "";
    const entry = state.docs.find((d) => d.doc_id === state.activeDocId);
    if (entry) {
      entry.has_summary = Boolean(state.summary);
      entry.highlight_count = state.highlights.length;
      entry.note_count = state.notes.length;
      entry.chat_count = state.messages.length;
    }
  }

  // ---------- Models & Home Dashboard ----------
  async function loadModels() {
    const data = await apiJson("/api/models");
    state.models = data.models || [];
    els.modelSelect.innerHTML = state.models
      .map(
        (m) =>
          `<option value="${escapeHtml(m.id)}" ${m.available ? "" : "disabled"} title="${escapeHtml(m.description + " (" + m.model_name + ")")}">${escapeHtml(m.label)}${m.available ? "" : " (未配置)"}</option>`
      )
      .join("");
    const usable = state.models.find((m) => m.id === state.selectedModel && m.available)
      || state.models.find((m) => m.available);
    if (usable) {
      state.selectedModel = usable.id;
      els.modelSelect.value = usable.id;
    }
  }

  async function loadDocs() {
    const data = await apiJson("/api/docs");
    state.docs = data.docs || [];
    renderHome();
  }

  function renderHomeStats() {
    const total = state.docs.length;
    const reading = state.docs.filter((d) => docStatus(d) === "reading").length;
    const done = state.docs.filter((d) => docStatus(d) === "done").length;
    const summaries = state.docs.filter((d) => d.has_summary).length;
    const highlights = state.docs.reduce((acc, d) => acc + (d.highlight_count || 0), 0);
    const notes = state.docs.reduce((acc, d) => acc + (d.note_count || 0), 0);

    const cards = [
      { label: "全部报告", value: total, filter: "all", cls: "" },
      { label: "阅读中", value: reading, filter: "reading", cls: "accent" },
      { label: "已读完", value: done, filter: "done", cls: "success" },
      { label: "已生成摘要", value: summaries, filter: "all", cls: "" },
      { label: "累计标记", value: highlights, filter: "annotated", cls: "" },
      { label: "累计笔记", value: notes, filter: "annotated", cls: "" },
    ];
    els.homeStats.innerHTML = cards
      .map(
        (c) => `
        <div class="stat-card ${c.cls}" data-stat-filter="${c.filter}">
          <div class="stat-label">${c.label}</div>
          <div class="stat-value">${c.value}</div>
        </div>`
      )
      .join("");
    els.homeStats.querySelectorAll("[data-stat-filter]").forEach((el) => {
      el.addEventListener("click", () => {
        state.homeFilter = el.dataset.statFilter;
        els.homeFilters.querySelectorAll(".filter-pill").forEach((p) => p.classList.toggle("active", p.dataset.status === state.homeFilter));
        renderHomeGrid();
      });
    });
  }

  function renderHomeGrid() {
    const kw = els.homeSearch.value.trim().toLowerCase();
    let list = state.docs.filter((d) => {
      if (kw && !d.title.toLowerCase().includes(kw) && !d.filename.toLowerCase().includes(kw)) return false;
      const st = docStatus(d);
      if (state.homeFilter === "reading") return st === "reading";
      if (state.homeFilter === "done") return st === "done";
      if (state.homeFilter === "unread") return st === "unread";
      if (state.homeFilter === "annotated") return (d.highlight_count || 0) + (d.note_count || 0) > 0;
      return true;
    });

    list = [...list].sort((a, b) => {
      if (state.homeSort === "progress") return (b.scroll_ratio || 0) - (a.scroll_ratio || 0);
      if (state.homeSort === "title") return a.title.localeCompare(b.title, "zh-CN");
      if (state.homeSort === "length") return (b.char_count || 0) - (a.char_count || 0);
      // recent
      const ta = a.last_opened_at || "";
      const tb = b.last_opened_at || "";
      if (ta !== tb) return tb.localeCompare(ta);
      return a.filename.localeCompare(b.filename, "en");
    });

    if (!list.length) {
      els.homeGrid.innerHTML = `<div class="hint-empty" style="grid-column:1/-1;">没有符合条件的报告，试试切换筛选或清空搜索词。</div>`;
      return;
    }

    els.homeGrid.innerHTML = list
      .map((d) => {
        const st = docStatus(d);
        const pct = Math.round((d.scroll_ratio || 0) * 100);
        const badges = [];
        if (d.has_summary) badges.push(`<span class="mini-badge summary">已摘要</span>`);
        if (d.highlight_count) badges.push(`<span class="mini-badge">标记 ${d.highlight_count}</span>`);
        if (d.note_count) badges.push(`<span class="mini-badge">笔记 ${d.note_count}</span>`);
        if (d.chat_count) badges.push(`<span class="mini-badge">问答 ${Math.ceil(d.chat_count / 2)}</span>`);
        if (!badges.length) badges.push(`<span class="mini-badge">${d.heading_count || 0} 章节</span>`);
        const cta = st === "done" ? "重温报告 →" : st === "reading" ? "继续阅读 →" : "开始阅读 →";
        return `
          <article class="report-card" data-open-doc="${escapeHtml(d.doc_id)}">
            <div class="report-card-top">
              <span class="status-pill ${st}">${statusLabel(st)}</span>
              <span class="file-pill" title="${escapeHtml(d.filename)}">${escapeHtml(d.filename)}</span>
            </div>
            <h3 class="report-card-title" title="${escapeHtml(d.title)}">${escapeHtml(d.title)}</h3>
            <div class="report-card-info">
              <span>${formatCharCount(d.char_count)}</span>
              <span>约 ${d.est_minutes || 1} 分钟</span>
              <span>${d.last_opened_at ? formatTime(d.last_opened_at) : "未读"}</span>
            </div>
            <div class="progress-block">
              <div class="progress-meta">
                <span>阅读进度</span>
                <strong>${pct}%</strong>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${st === "done" ? "done" : ""}" style="width:${pct}%"></div>
              </div>
            </div>
            <div class="report-card-footer">
              <div class="doc-badges">${badges.join("")}</div>
              <span class="card-cta">${cta}</span>
            </div>
          </article>`;
      })
      .join("");

    els.homeGrid.querySelectorAll("[data-open-doc]").forEach((card) => {
      card.addEventListener("click", () => navigateToDoc(card.dataset.openDoc));
    });
  }

  function renderHome() {
    renderHomeStats();
    renderHomeGrid();
  }

  // ---------- TOC Sidebar ----------
  function renderToc() {
    els.tocCount.textContent = state.tocHeadings.length ? `${state.tocHeadings.length} 节` : "";
    if (!state.tocHeadings.length) {
      els.tocList.innerHTML = `<div class="hint-empty">未检测到章节标题</div>`;
      return;
    }
    els.tocList.innerHTML = state.tocHeadings
      .map(
        (h) => `
        <button class="toc-item level-${h.level} ${h.id === state.activeHeadingId ? "active" : ""}"
                data-heading-id="${escapeHtml(h.id)}"
                title="${escapeHtml(h.text)}">${escapeHtml(h.text)}</button>`
      )
      .join("");
    els.tocList.querySelectorAll("[data-heading-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeHeadingId = btn.dataset.headingId;
        postToIframe({ type: "reader:scroll-heading", id: btn.dataset.headingId });
        highlightActiveTocItem();
      });
    });
  }

  function highlightActiveTocItem() {
    let activeEl = null;
    els.tocList.querySelectorAll(".toc-item").forEach((btn) => {
      const isActive = btn.dataset.headingId === state.activeHeadingId;
      btn.classList.toggle("active", isActive);
      if (isActive) activeEl = btn;
    });
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  // ---------- Open Document ----------
  async function openDoc(docId, { scrollToHighlightId = null, tab = null } = {}) {
    if (!docId) return;
    stopActiveStream();
    state.activeDocId = docId;
    state.bridgeReady = false;
    state.tocHeadings = [];
    state.activeHeadingId = "";
    state.pendingScrollHlId = scrollToHighlightId;
    state.pendingRestoreScroll = !scrollToHighlightId;
    state.pendingQuote = "";
    state.editingNoteId = null;
    state.focusedHlId = scrollToHighlightId || null;

    switchView("reader");
    updateQuoteChip();
    closeNoteEditor();
    els.tocList.innerHTML = `<div class="hint-empty">正在提取文档目录…</div>`;

    const enc = encodeURIComponent(docId);
    els.docFrame.src = `/doc/${enc}`;

    try {
      const data = await apiJson(`/api/docs/${enc}/state`);
      state.activeDoc = data.doc;
      state.summary = data.summary;
      state.messages = data.messages || [];
      state.highlights = data.highlights || [];
      state.notes = data.notes || [];
      els.activeDocTitle.textContent = data.doc.title;
      updateProgressUI(data.doc.scroll_ratio || 0);
      renderSummary();
      renderChat();
      renderHighlights();
      renderNotesList();
      updateBadges();
      if (state.bridgeReady) syncToIframe();
      if (tab) switchTab(tab);
    } catch (err) {
      showToast(`加载文档状态失败：${err.message}`, 3500);
    }
  }

  function syncToIframe() {
    postToIframe({ type: "reader:sync-highlights", highlights: state.highlights });
    postToIframe({ type: "reader:theme", theme: state.theme });
    postToIframe({ type: "reader:native-toc", hidden: state.hideNativeToc });
    if (state.pendingScrollHlId) {
      const id = state.pendingScrollHlId;
      state.pendingScrollHlId = null;
      state.pendingRestoreScroll = false;
      setTimeout(() => postToIframe({ type: "reader:scroll-to", id }), 120);
    } else if (state.pendingRestoreScroll && state.scrollRatio > 0.01) {
      state.pendingRestoreScroll = false;
      setTimeout(() => postToIframe({ type: "reader:restore-scroll", scroll_ratio: state.scrollRatio }), 140);
    }
  }

  // ---------- Summary ----------
  function renderSummary(streamingText = null, reasoningText = null) {
    if (reasoningText) {
      els.summaryThinkingBox.classList.remove("hidden");
      els.summaryThinkingText.textContent = reasoningText;
      els.summaryThinkingTitle.textContent = streamingText ? "深度思考完成（点击展开/收起）" : "正在深度思考…";
      if (!streamingText) els.summaryThinkingText.scrollTop = els.summaryThinkingText.scrollHeight;
    } else if (streamingText === null) {
      els.summaryThinkingBox.classList.add("hidden");
      els.summaryThinkingText.textContent = "";
    }

    if (streamingText !== null) {
      els.summaryContent.innerHTML = streamingText ? renderMarkdown(streamingText) : "";
      els.summaryContent.classList.add("streaming-cursor");
      els.saveSummaryNoteBtn.disabled = true;
      return;
    }
    els.summaryContent.classList.remove("streaming-cursor");
    if (!state.summary) {
      els.summaryMeta.textContent = "尚未生成摘要";
      els.genSummaryBtn.textContent = "生成摘要";
      els.saveSummaryNoteBtn.disabled = true;
      els.summaryContent.innerHTML = `<div class="hint-empty">点击「生成摘要」即可结构化提炼核心结论、技术脉络、关键对比与开放问题。<br/><br/>默认关闭深度思考以实现秒级响应（约 2–4 秒出字）；如需更深推理可勾选「深度思考」。</div>`;
      return;
    }
    els.summaryMeta.textContent = `${state.summary.model_name} · ${formatTime(state.summary.updated_at)}`;
    els.genSummaryBtn.textContent = "重新生成";
    els.saveSummaryNoteBtn.disabled = false;
    els.summaryContent.innerHTML = renderMarkdown(state.summary.content);
  }

  async function generateSummary() {
    if (!state.activeDocId || state.streamKind) return;
    const ctrl = new AbortController();
    state.abortCtrl = ctrl;
    state.streamKind = "summary";
    els.genSummaryBtn.classList.add("hidden");
    els.stopSummaryBtn.classList.remove("hidden");
    els.summaryThinkingBox.classList.add("hidden");
    els.summaryThinkingText.textContent = "";

    let acc = "";
    let reasoningAcc = "";
    let modelLabel = "";
    let truncated = false;
    const enableThinking = els.summaryThinkingToggle.checked;

    renderSummary("", "");
    startStreamTimer((sec) => {
      if (state.streamKind === "summary") {
        const tag = reasoningAcc && !acc ? "思考中" : "生成中";
        els.summaryMeta.textContent = `${tag}${modelLabel ? ` · ${modelLabel}` : ""}${truncated ? "（章节采样）" : ""} · ${sec}s`;
      }
    });

    try {
      await consumeSse(`/api/docs/${encodeURIComponent(state.activeDocId)}/summary/stream`, {
        model_id: state.selectedModel,
        enable_thinking: enableThinking,
      }, {
        meta(m) {
          modelLabel = m.model_name || "";
          truncated = Boolean(m.truncated);
        },
        reasoning(r) {
          reasoningAcc += r.text || "";
          renderSummary(acc, reasoningAcc);
        },
        delta(d) {
          acc += d.text || "";
          renderSummary(acc, reasoningAcc);
          els.summaryBody.scrollTop = els.summaryBody.scrollHeight;
        },
        done(d) {
          state.summary = d.summary;
          renderSummary();
          updateBadges();
          showToast("摘要已生成并缓存");
        },
        error(e) {
          els.summaryContent.classList.remove("streaming-cursor");
          els.summaryMeta.textContent = "生成失败";
          showToast(e.message || "摘要生成失败", 4000);
        },
      }, ctrl.signal);
    } catch (err) {
      els.summaryContent.classList.remove("streaming-cursor");
      if (err.name === "AbortError") {
        els.summaryMeta.textContent = "已停止生成";
        if (acc) els.summaryContent.innerHTML = renderMarkdown(acc);
        else renderSummary();
        showToast("已停止生成摘要");
      } else {
        els.summaryMeta.textContent = "生成失败";
        showToast(`摘要生成失败：${err.message}`, 4000);
      }
    } finally {
      clearInterval(state.elapsedTimer);
      state.abortCtrl = null;
      state.streamKind = null;
      els.stopSummaryBtn.classList.add("hidden");
      els.genSummaryBtn.classList.remove("hidden");
    }
  }

  async function saveSummaryAsNote() {
    if (!state.activeDocId || !state.summary) return;
    const stem = state.activeDocId.replace(/\.html$/i, "");
    const res = await apiJson(`/api/docs/${encodeURIComponent(state.activeDocId)}/notes`, {
      method: "POST",
      body: JSON.stringify({
        title: `摘要 · ${stem}`,
        content: state.summary.content,
        source_type: "from_summary",
        tags: "摘要",
      }),
    });
    state.notes.unshift(res.note);
    renderNotesList();
    updateBadges();
    showToast("已将摘要存为笔记");
  }

  // ---------- Chat ----------
  function updateQuoteChip() {
    if (state.pendingQuote) {
      els.chatQuoteBox.classList.remove("hidden");
      els.chatQuoteText.textContent = `引用：${state.pendingQuote}`;
    } else {
      els.chatQuoteBox.classList.add("hidden");
      els.chatQuoteText.textContent = "";
    }
  }

  function renderChat() {
    if (!state.messages.length) {
      els.chatMessages.innerHTML = `<div class="hint-empty">可以就这篇报告任意提问，或在正文中选中任意段落点击「问 AI」进行精读追问。</div>`;
      return;
    }
    els.chatMessages.innerHTML = state.messages
      .map((m, idx) => {
        const quoteHtml = m.quote_text
          ? `<div class="chat-msg-quote">引用：${escapeHtml(m.quote_text)}</div>`
          : "";
        if (m.role === "user") {
          return `
            <div class="chat-msg user">
              ${quoteHtml}
              <div class="md-content">${escapeHtml(m.content).replace(/\n/g, "<br/>")}</div>
              <div class="chat-msg-footer"><span>${m.created_at ? formatTime(m.created_at) : "刚刚"}</span></div>
            </div>`;
        }
        return `
          <div class="chat-msg assistant">
            <div class="md-content">${renderMarkdown(m.content)}</div>
            <div class="chat-msg-footer">
              <span>${escapeHtml(m.model_name || "")} · ${formatTime(m.created_at)}</span>
              <button data-save-chat-idx="${idx}">存为笔记</button>
            </div>
          </div>`;
      })
      .join("");
    els.chatMessages.querySelectorAll("[data-save-chat-idx]").forEach((btn) => {
      btn.addEventListener("click", () => saveChatAsNote(parseInt(btn.dataset.saveChatIdx, 10)));
    });
    els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
  }

  async function sendChat(overrideQuestion = null) {
    if (!state.activeDocId || state.streamKind) return;
    const question = (overrideQuestion ?? els.chatInput.value).trim();
    if (!question) return;
    const quoteText = state.pendingQuote;
    if (overrideQuestion === null) els.chatInput.value = "";
    state.pendingQuote = "";
    updateQuoteChip();

    const ctrl = new AbortController();
    state.abortCtrl = ctrl;
    state.streamKind = "chat";
    els.sendChatBtn.classList.add("hidden");
    els.stopChatBtn.classList.remove("hidden");

    state.messages.push({ role: "user", content: question, quote_text: quoteText, created_at: "" });
    renderChat();

    const streamEl = document.createElement("div");
    streamEl.className = "chat-msg assistant";
    streamEl.innerHTML = `
      <div class="thinking-box hidden"><details open><summary>正在深度思考…</summary><pre></pre></details></div>
      <div class="md-content streaming-cursor"></div>
      <div class="chat-msg-footer"><span>连接中…</span></div>`;
    els.chatMessages.appendChild(streamEl);
    const thinkBox = streamEl.querySelector(".thinking-box");
    const thinkSum = streamEl.querySelector("summary");
    const thinkPre = streamEl.querySelector("pre");
    const bodyEl = streamEl.querySelector(".md-content");
    const footEl = streamEl.querySelector(".chat-msg-footer span");
    let acc = "";
    let reasoningAcc = "";
    let modelLabel = "";

    startStreamTimer((sec) => {
      if (state.streamKind === "chat") {
        footEl.textContent = `${reasoningAcc && !acc ? "思考中" : "生成中"}${modelLabel ? ` · ${modelLabel}` : ""} · ${sec}s`;
      }
    });

    try {
      await consumeSse(`/api/docs/${encodeURIComponent(state.activeDocId)}/chat/stream`, {
        question,
        quote_text: quoteText,
        model_id: state.selectedModel,
        enable_thinking: els.chatThinkingToggle.checked,
      }, {
        meta(m) {
          if (m.user_message) state.messages[state.messages.length - 1] = m.user_message;
          modelLabel = m.model_name || "";
        },
        reasoning(r) {
          reasoningAcc += r.text || "";
          thinkBox.classList.remove("hidden");
          thinkPre.textContent = reasoningAcc;
          thinkPre.scrollTop = thinkPre.scrollHeight;
        },
        delta(d) {
          if (!acc && reasoningAcc) thinkSum.textContent = "深度思考完成（点击展开/收起）";
          acc += d.text || "";
          bodyEl.innerHTML = renderMarkdown(acc);
          els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
        },
        done(d) {
          state.messages.push(d.assistant_message);
          renderChat();
          updateBadges();
        },
        error(e) {
          streamEl.remove();
          showToast(e.message || "问答失败", 4000);
        },
      }, ctrl.signal);
    } catch (err) {
      streamEl.remove();
      if (err.name === "AbortError") showToast("已停止回答");
      else showToast(`问答失败：${err.message}`, 4000);
    } finally {
      clearInterval(state.elapsedTimer);
      state.abortCtrl = null;
      state.streamKind = null;
      els.stopChatBtn.classList.add("hidden");
      els.sendChatBtn.classList.remove("hidden");
    }
  }

  async function saveChatAsNote(idx) {
    const assistantMsg = state.messages[idx];
    if (!assistantMsg || !state.activeDocId) return;
    const prevUser = state.messages[idx - 1]?.role === "user" ? state.messages[idx - 1] : null;
    const titleBase = prevUser ? prevUser.content.slice(0, 32) : "AI 问答笔记";
    const parts = [];
    if (prevUser) {
      if (prevUser.quote_text) parts.push(`> 引用原文：${prevUser.quote_text}\n`);
      parts.push(`**问题**：${prevUser.content}\n`);
    }
    parts.push(`**回答**：\n\n${assistantMsg.content}`);
    const res = await apiJson(`/api/docs/${encodeURIComponent(state.activeDocId)}/notes`, {
      method: "POST",
      body: JSON.stringify({
        title: `问答 · ${titleBase}`,
        content: parts.join("\n"),
        source_type: "from_chat",
        tags: "问答",
      }),
    });
    state.notes.unshift(res.note);
    renderNotesList();
    updateBadges();
    showToast("已将该条问答存为笔记");
  }

  async function clearChat() {
    if (!state.activeDocId || !state.messages.length) return;
    if (!confirm("确定清空当前报告的所有 AI 问答记录吗？")) return;
    await apiJson(`/api/docs/${encodeURIComponent(state.activeDocId)}/chat`, { method: "DELETE" });
    state.messages = [];
    renderChat();
    updateBadges();
    showToast("对话已清空");
  }

  // ---------- Highlights ----------
  function renderHighlights() {
    const filtered = state.highlights.filter((h) => state.hlFilter === "all" || h.color === state.hlFilter);
    if (!filtered.length) {
      els.hlList.innerHTML = `<div class="hint-empty">${state.highlights.length ? "当前筛选颜色下暂无标记" : "在中间报告正文中选中任意文字，即可弹出菜单进行 4 色高亮、写批注或问 AI。"}</div>`;
      return;
    }
    els.hlList.innerHTML = filtered
      .map((h) => {
        const swatches = Object.entries(COLOR_MAP)
          .map(
            ([cid, info]) =>
              `<button class="swatch-mini ${h.color === cid ? "active" : ""}" data-color="${cid}" data-hl-id="${escapeHtml(h.id)}" title="${info.label}" style="background:${info.hex}"></button>`
          )
          .join("");
        const heading = h.heading_hint ? `<div class="hl-heading">§ ${escapeHtml(h.heading_hint)}</div>` : "";
        return `
          <div class="hl-card ${state.focusedHlId === h.id ? "focused" : ""}" data-hl-card="${escapeHtml(h.id)}">
            ${heading}
            <div class="hl-quote ${escapeHtml(h.color)}" data-jump-hl="${escapeHtml(h.id)}" title="点击跳转到原文">${escapeHtml(h.quote)}</div>
            <textarea class="hl-note-input" data-note-hl="${escapeHtml(h.id)}" placeholder="添加批注（失焦自动保存）...">${escapeHtml(h.note || "")}</textarea>
            <div class="card-footer">
              <div class="swatch-group">${swatches}</div>
              <div class="card-actions">
                <button class="link-btn accent" data-jump-hl="${escapeHtml(h.id)}">定位</button>
                <button class="link-btn" data-ask-hl="${escapeHtml(h.id)}">问 AI</button>
                <button class="link-btn" data-note-from-hl="${escapeHtml(h.id)}">转笔记</button>
                <button class="link-btn danger" data-del-hl="${escapeHtml(h.id)}">删除</button>
              </div>
            </div>
          </div>`;
      })
      .join("");

    els.hlList.querySelectorAll("[data-jump-hl]").forEach((el) => {
      el.addEventListener("click", () => {
        state.focusedHlId = el.dataset.jumpHl;
        postToIframe({ type: "reader:scroll-to", id: el.dataset.jumpHl });
        renderHighlights();
      });
    });

    els.hlList.querySelectorAll(".swatch-mini").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.hlId;
        const res = await apiJson(`/api/highlights/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: JSON.stringify({ color: btn.dataset.color }),
        });
        const idx = state.highlights.findIndex((x) => x.id === id);
        if (idx !== -1) state.highlights[idx] = res.highlight;
        renderHighlights();
        syncToIframe();
      });
    });

    els.hlList.querySelectorAll("[data-note-hl]").forEach((ta) => {
      ta.addEventListener("blur", async () => {
        const id = ta.dataset.noteHl;
        const target = state.highlights.find((x) => x.id === id);
        if (!target || (target.note || "") === ta.value) return;
        const res = await apiJson(`/api/highlights/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: JSON.stringify({ note: ta.value }),
        });
        Object.assign(target, res.highlight);
        postToIframe({ type: "reader:sync-highlights", highlights: state.highlights });
        showToast("批注已保存", 1400);
      });
    });

    els.hlList.querySelectorAll("[data-ask-hl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const h = state.highlights.find((x) => x.id === btn.dataset.askHl);
        if (!h) return;
        state.pendingQuote = h.quote;
        updateQuoteChip();
        switchTab("chat");
        els.chatInput.focus();
      });
    });

    els.hlList.querySelectorAll("[data-note-from-hl]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const h = state.highlights.find((x) => x.id === btn.dataset.noteFromHl);
        if (!h || !state.activeDocId) return;
        const lines = [`> ${h.quote}`];
        if (h.heading_hint) lines.unshift(`*来源章节：${h.heading_hint}*\n`);
        if (h.note) lines.push(`\n**批注**：${h.note}`);
        const res = await apiJson(`/api/docs/${encodeURIComponent(state.activeDocId)}/notes`, {
          method: "POST",
          body: JSON.stringify({
            title: `摘录 · ${h.quote.slice(0, 24)}`,
            content: lines.join("\n"),
            source_type: "from_highlight",
            tags: COLOR_MAP[h.color]?.label || "摘录",
          }),
        });
        state.notes.unshift(res.note);
        renderNotesList();
        updateBadges();
        showToast("已将标记转为笔记");
      });
    });

    els.hlList.querySelectorAll("[data-del-hl]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.delHl;
        await apiJson(`/api/highlights/${encodeURIComponent(id)}`, { method: "DELETE" });
        state.highlights = state.highlights.filter((x) => x.id !== id);
        if (state.focusedHlId === id) state.focusedHlId = null;
        renderHighlights();
        postToIframe({ type: "reader:sync-highlights", highlights: state.highlights });
        updateBadges();
        showToast("标记已删除");
      });
    });
  }

  // ---------- Notes ----------
  function renderNotesList() {
    if (!state.notes.length) {
      els.notesListView.innerHTML = `<div class="hint-empty">暂无笔记。可点击「+ 新建笔记」手动编写，或点击「AI 生成笔记」整合摘要、标记与问答自动沉淀。</div>`;
      return;
    }
    els.notesListView.innerHTML = state.notes
      .map(
        (n) => `
        <div class="note-card" data-open-note="${escapeHtml(n.id)}">
          <div class="note-card-title">${escapeHtml(n.title)}</div>
          <div class="note-card-preview">${escapeHtml((n.content || "").replace(/[#*>`-]/g, " ").trim().slice(0, 140) || "（空白笔记）")}</div>
          <div class="note-card-meta">
            <span>${escapeHtml(n.tags || (n.source_type === "ai_generated" ? "AI生成" : "笔记"))}</span>
            <span>${formatTime(n.updated_at)}</span>
          </div>
        </div>`
      )
      .join("");
    els.notesListView.querySelectorAll("[data-open-note]").forEach((el) => {
      el.addEventListener("click", () => openNoteEditor(el.dataset.openNote));
    });
  }

  function openNoteEditor(noteId = null, preset = null) {
    state.editingNoteId = noteId;
    state.notePreviewMode = false;
    els.noteContentPreview.classList.add("hidden");
    els.noteContentInput.classList.remove("hidden");
    els.notePreviewToggle.textContent = "预览";

    const existing = noteId ? state.notes.find((n) => n.id === noteId) : null;
    els.noteTitleInput.value = existing?.title ?? preset?.title ?? "新笔记";
    els.noteTagsInput.value = existing?.tags ?? preset?.tags ?? "";
    els.noteContentInput.value = existing?.content ?? preset?.content ?? "";
    els.noteDeleteBtn.classList.toggle("hidden", !existing);

    els.notesListView.classList.add("hidden");
    els.noteEditorView.classList.remove("hidden");
  }

  function closeNoteEditor() {
    state.editingNoteId = null;
    els.noteEditorView.classList.add("hidden");
    els.notesListView.classList.remove("hidden");
  }

  async function saveCurrentNote() {
    if (!state.activeDocId) return;
    const payload = {
      title: els.noteTitleInput.value.trim() || "未命名笔记",
      tags: els.noteTagsInput.value.trim(),
      content: els.noteContentInput.value,
    };
    if (state.editingNoteId) {
      const res = await apiJson(`/api/notes/${encodeURIComponent(state.editingNoteId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      const idx = state.notes.findIndex((n) => n.id === state.editingNoteId);
      if (idx !== -1) state.notes[idx] = res.note;
    } else {
      const res = await apiJson(`/api/docs/${encodeURIComponent(state.activeDocId)}/notes`, {
        method: "POST",
        body: JSON.stringify({ ...payload, source_type: "manual" }),
      });
      state.notes.unshift(res.note);
      state.editingNoteId = res.note.id;
      els.noteDeleteBtn.classList.remove("hidden");
    }
    renderNotesList();
    updateBadges();
    showToast("笔记已保存");
  }

  async function deleteCurrentNote() {
    if (!state.editingNoteId) return;
    if (!confirm("确定删除这篇笔记吗？")) return;
    await apiJson(`/api/notes/${encodeURIComponent(state.editingNoteId)}`, { method: "DELETE" });
    state.notes = state.notes.filter((n) => n.id !== state.editingNoteId);
    closeNoteEditor();
    renderNotesList();
    updateBadges();
    showToast("笔记已删除");
  }

  async function generateAiNote() {
    if (!state.activeDocId || state.streamKind) return;
    const ctrl = new AbortController();
    state.abortCtrl = ctrl;
    state.streamKind = "note";
    els.aiGenNoteBtn.classList.add("hidden");
    els.stopNoteBtn.classList.remove("hidden");

    const stem = state.activeDocId.replace(/\.html$/i, "");
    openNoteEditor(null, { title: `精读笔记 · ${stem}`, tags: "AI笔记", content: "" });
    els.notePreviewToggle.textContent = "编辑";
    state.notePreviewMode = true;
    els.noteContentInput.classList.add("hidden");
    els.noteContentPreview.classList.remove("hidden");
    els.noteContentPreview.classList.add("streaming-cursor");
    els.noteContentPreview.innerHTML = "";
    let acc = "";

    try {
      await consumeSse(`/api/docs/${encodeURIComponent(state.activeDocId)}/notes/generate/stream`, {
        model_id: state.selectedModel,
        custom_focus: els.aiNoteFocusInput.value.trim(),
        enable_thinking: false,
      }, {
        delta(d) {
          acc += d.text || "";
          els.noteContentInput.value = acc;
          els.noteContentPreview.innerHTML = renderMarkdown(acc);
          els.noteContentPreview.scrollTop = els.noteContentPreview.scrollHeight;
        },
        done(d) {
          els.noteContentPreview.classList.remove("streaming-cursor");
          state.notes.unshift(d.note);
          state.editingNoteId = d.note.id;
          els.noteTitleInput.value = d.note.title;
          els.noteTagsInput.value = d.note.tags || "";
          els.noteDeleteBtn.classList.remove("hidden");
          renderNotesList();
          updateBadges();
          showToast("AI 笔记已生成并保存");
        },
        error(e) {
          els.noteContentPreview.classList.remove("streaming-cursor");
          showToast(e.message || "AI 笔记生成失败", 4000);
        },
      }, ctrl.signal);
    } catch (err) {
      els.noteContentPreview.classList.remove("streaming-cursor");
      if (err.name === "AbortError") showToast("已停止生成笔记");
      else showToast(`AI 笔记生成失败：${err.message}`, 4000);
    } finally {
      state.abortCtrl = null;
      state.streamKind = null;
      els.stopNoteBtn.classList.add("hidden");
      els.aiGenNoteBtn.classList.remove("hidden");
    }
  }

  // ---------- All Notes Modal ----------
  async function loadAllNotesModal() {
    const q = els.allNotesSearch.value.trim();
    const data = await apiJson(`/api/notes/all?q=${encodeURIComponent(q)}`);
    if (state.allNotesView === "notes") {
      if (!data.notes.length) {
        els.allNotesBody.innerHTML = `<div class="hint-empty">暂无匹配的笔记</div>`;
        return;
      }
      els.allNotesBody.innerHTML = data.notes
        .map(
          (n) => `
          <div class="note-card" data-modal-doc="${escapeHtml(n.doc_id)}" data-modal-note="${escapeHtml(n.id)}">
            <div class="note-card-title">${escapeHtml(n.title)}</div>
            <div class="note-card-preview">${escapeHtml((n.content || "").replace(/[#*>`-]/g, " ").trim().slice(0, 200))}</div>
            <div class="note-card-meta">
              <span>${escapeHtml(n.doc_title)}（${escapeHtml(n.doc_id)}）</span>
              <span>${formatTime(n.updated_at)}</span>
            </div>
          </div>`
        )
        .join("");
      els.allNotesBody.querySelectorAll("[data-modal-doc]").forEach((el) => {
        el.addEventListener("click", () => {
          els.allNotesModal.classList.add("hidden");
          const targetNoteId = el.dataset.modalNote;
          navigateToDoc(el.dataset.modalDoc, { tab: "notes" });
          setTimeout(() => {
            if (state.notes.some((n) => n.id === targetNoteId)) openNoteEditor(targetNoteId);
          }, 300);
        });
      });
    } else {
      if (!data.highlights.length) {
        els.allNotesBody.innerHTML = `<div class="hint-empty">暂无匹配的标记</div>`;
        return;
      }
      els.allNotesBody.innerHTML = data.highlights
        .map(
          (h) => `
          <div class="hl-card" style="cursor:pointer;" data-modal-doc="${escapeHtml(h.doc_id)}" data-modal-hl="${escapeHtml(h.id)}">
            <div class="hl-heading">${escapeHtml(h.doc_title)}${h.heading_hint ? " · § " + escapeHtml(h.heading_hint) : ""}</div>
            <div class="hl-quote ${escapeHtml(h.color)}">${escapeHtml(h.quote)}</div>
            ${h.note ? `<div style="margin-top:6px;font-size:12px;color:var(--text-2);">批注：${escapeHtml(h.note)}</div>` : ""}
          </div>`
        )
        .join("");
      els.allNotesBody.querySelectorAll("[data-modal-doc]").forEach((el) => {
        el.addEventListener("click", () => {
          els.allNotesModal.classList.add("hidden");
          navigateToDoc(el.dataset.modalDoc, { scrollToHighlightId: el.dataset.modalHl, tab: "highlights" });
        });
      });
    }
  }

  // ---------- Iframe Messages ----------
  window.addEventListener("message", async (event) => {
    if (event.source !== els.docFrame.contentWindow || event.origin !== window.location.origin) return;
    const data = event.data || {};
    if (data.type === "reader:bridge-ready") {
      state.bridgeReady = true;
      syncToIframe();
    } else if (data.type === "reader:toc") {
      state.tocHeadings = Array.isArray(data.headings) ? data.headings : [];
      renderToc();
    } else if (data.type === "reader:progress" && state.activeDocId) {
      updateProgressUI(data.scroll_ratio);
      scheduleSaveProgress(state.activeDocId, data.scroll_ratio);
      if (data.active_heading_id && data.active_heading_id !== state.activeHeadingId) {
        state.activeHeadingId = data.active_heading_id;
        highlightActiveTocItem();
      }
    } else if (data.type === "reader:create-highlight" && state.activeDocId) {
      try {
        const res = await apiJson(`/api/docs/${encodeURIComponent(state.activeDocId)}/highlights`, {
          method: "POST",
          body: JSON.stringify(data.highlight),
        });
        state.highlights.push(res.highlight);
        state.focusedHlId = res.highlight.id;
        postToIframe({ type: "reader:sync-highlights", highlights: state.highlights });
        renderHighlights();
        updateBadges();
        switchTab("highlights");
        showToast(data.highlight.note ? "已添加高亮与批注" : "已添加高亮");
      } catch (err) {
        showToast(`保存标记失败：${err.message}`, 3500);
      }
    } else if (data.type === "reader:ask-selection") {
      state.pendingQuote = data.quote || "";
      updateQuoteChip();
      switchTab("chat");
      els.chatInput.focus();
    } else if (data.type === "reader:highlight-click") {
      state.focusedHlId = data.id;
      switchTab("highlights");
      renderHighlights();
      const card = els.hlList.querySelector(`[data-hl-card="${CSS.escape(data.id)}"]`);
      card?.scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (data.type === "reader:toast" && data.message) {
      showToast(data.message);
    }
  });

  // ---------- Resizer ----------
  function initResizer() {
    let dragging = false;
    els.panelResizer.addEventListener("mousedown", () => {
      dragging = true;
      els.panelResizer.classList.add("dragging");
      els.docFrame.style.pointerEvents = "none";
    });
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const w = Math.max(320, Math.min(760, window.innerWidth - e.clientX));
      els.rightPanel.style.width = `${w}px`;
    });
    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      els.panelResizer.classList.remove("dragging");
      els.docFrame.style.pointerEvents = "";
    });
  }

  // ---------- Bind Events ----------
  function bindEvents() {
    els.homeBtn.addEventListener("click", goHome);
    els.brandLink.addEventListener("click", goHome);
    els.toggleTocBtn.addEventListener("click", () => els.tocSidebar.classList.toggle("collapsed"));
    els.togglePanelBtn.addEventListener("click", () => {
      state.panelOpen = !state.panelOpen;
      applyPanelState();
    });
    els.toggleNativeTocBtn.addEventListener("click", () => {
      state.hideNativeToc = !state.hideNativeToc;
      applyNativeTocState();
      showToast(state.hideNativeToc ? "已隐藏报告自带目录" : "已恢复显示报告自带目录", 1500);
    });
    els.themeToggleBtn.addEventListener("click", () => applyTheme(state.theme === "dark" ? "light" : "dark"));
    els.modelSelect.addEventListener("change", () => {
      state.selectedModel = els.modelSelect.value;
      localStorage.setItem("dr_reader_model", state.selectedModel);
    });
    els.exportMdBtn.addEventListener("click", () => {
      if (!state.activeDocId) return;
      window.location.href = `/api/docs/${encodeURIComponent(state.activeDocId)}/export.md`;
    });

    // home events
    els.homeSearch.addEventListener("input", renderHomeGrid);
    els.homeSort.addEventListener("change", () => {
      state.homeSort = els.homeSort.value;
      renderHomeGrid();
    });
    els.homeFilters.querySelectorAll(".filter-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        state.homeFilter = pill.dataset.status;
        els.homeFilters.querySelectorAll(".filter-pill").forEach((p) => p.classList.toggle("active", p === pill));
        renderHomeGrid();
      });
    });
    els.homeRefreshBtn.addEventListener("click", async () => {
      await loadDocs();
      showToast("已刷新 docs 目录");
    });

    // TOC footer actions
    els.scrollTopBtn.addEventListener("click", () => postToIframe({ type: "reader:scroll-top" }));
    els.markDoneBtn.addEventListener("click", async () => {
      if (!state.activeDocId) return;
      updateProgressUI(1.0);
      await apiJson(`/api/docs/${encodeURIComponent(state.activeDocId)}/progress`, {
        method: "POST",
        body: JSON.stringify({ scroll_ratio: 1.0 }),
      });
      showToast("已标记为读完");
    });

    // tabs & summary
    els.tabBtns().forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
    els.genSummaryBtn.addEventListener("click", generateSummary);
    els.stopSummaryBtn.addEventListener("click", stopActiveStream);
    els.saveSummaryNoteBtn.addEventListener("click", saveSummaryAsNote);

    // chat
    els.sendChatBtn.addEventListener("click", () => sendChat());
    els.stopChatBtn.addEventListener("click", stopActiveStream);
    els.clearChatBtn.addEventListener("click", clearChat);
    els.clearQuoteBtn.addEventListener("click", () => { state.pendingQuote = ""; updateQuoteChip(); });
    els.chatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendChat();
      }
    });
    document.querySelectorAll(".chip[data-prompt]").forEach((chip) => {
      chip.addEventListener("click", () => sendChat(chip.dataset.prompt));
    });

    // highlights
    els.hlFilters.querySelectorAll(".filter-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        state.hlFilter = pill.dataset.color;
        els.hlFilters.querySelectorAll(".filter-pill").forEach((p) => p.classList.toggle("active", p === pill));
        renderHighlights();
      });
    });

    // notes
    els.newNoteBtn.addEventListener("click", () => {
      if (!state.activeDocId) return showToast("请先选择一篇报告");
      openNoteEditor(null, { title: "新笔记", tags: "", content: "" });
    });
    els.aiGenNoteBtn.addEventListener("click", generateAiNote);
    els.stopNoteBtn.addEventListener("click", stopActiveStream);
    els.noteBackBtn.addEventListener("click", closeNoteEditor);
    els.noteSaveBtn.addEventListener("click", saveCurrentNote);
    els.noteDeleteBtn.addEventListener("click", deleteCurrentNote);
    els.noteEditorView.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveCurrentNote();
      }
    });
    els.notePreviewToggle.addEventListener("click", () => {
      state.notePreviewMode = !state.notePreviewMode;
      if (state.notePreviewMode) {
        els.noteContentPreview.innerHTML = renderMarkdown(els.noteContentInput.value);
        els.noteContentInput.classList.add("hidden");
        els.noteContentPreview.classList.remove("hidden");
        els.notePreviewToggle.textContent = "编辑";
      } else {
        els.noteContentPreview.classList.add("hidden");
        els.noteContentInput.classList.remove("hidden");
        els.notePreviewToggle.textContent = "预览";
      }
    });

    // all notes modal
    const openAllNotes = async () => {
      els.allNotesModal.classList.remove("hidden");
      await loadAllNotesModal();
      els.allNotesSearch.focus();
    };
    els.allNotesBtn.addEventListener("click", openAllNotes);
    els.homeAllNotesBtn.addEventListener("click", openAllNotes);
    const closeModal = () => els.allNotesModal.classList.add("hidden");
    els.closeAllNotesBtn.addEventListener("click", closeModal);
    els.allNotesBackdrop.addEventListener("click", closeModal);
    let modalSearchTimer = null;
    els.allNotesSearch.addEventListener("input", () => {
      clearTimeout(modalSearchTimer);
      modalSearchTimer = setTimeout(loadAllNotesModal, 180);
    });
    document.querySelectorAll(".seg-btn[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.allNotesView = btn.dataset.view;
        document.querySelectorAll(".seg-btn[data-view]").forEach((b) => b.classList.toggle("active", b === btn));
        loadAllNotesModal();
      });
    });

    window.addEventListener("hashchange", handleHashRoute);
    initResizer();
  }

  async function init() {
    applyTheme(state.theme);
    applyNativeTocState();
    bindEvents();
    try {
      await Promise.all([loadModels(), loadDocs()]);
      handleHashRoute();
    } catch (err) {
      showToast(`初始化失败：${err.message}`, 4000);
    }
  }

  init();
})();
