(() => {
  "use strict";

  const BRIDGE_ID = "dr-reader-bridge";
  const STYLE_ID = "dr-reader-bridge-style";
  const POPOVER_ID = "dr-reader-selection-popover";
  const COLORS = [
    { id: "yellow", label: "重点", hex: "#f59e0b" },
    { id: "green", label: "启发", hex: "#10b981" },
    { id: "blue", label: "待查", hex: "#3b82f6" },
    { id: "pink", label: "存疑", hex: "#ec4899" },
  ];

  let activeColor = "yellow";
  let pendingSelection = null;
  let currentHighlights = [];
  let tocItems = [];
  let lastProgressSent = -1;
  let lastActiveHeadingId = "";
  let ignoreRestoreOnce = false;

  const scriptEl = document.currentScript;
  const docId = scriptEl ? scriptEl.getAttribute("data-doc-id") || "" : "";

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      mark.dr-hl {
        color: inherit;
        border-radius: 3px;
        padding: 0 1px;
        cursor: pointer;
        transition: box-shadow 0.2s ease, background-color 0.2s ease;
        box-decoration-break: clone;
        -webkit-box-decoration-break: clone;
      }
      mark.dr-hl[data-color="yellow"] { background-color: rgba(250, 204, 21, 0.38); border-bottom: 2px solid rgba(217, 119, 6, 0.55); }
      mark.dr-hl[data-color="green"]  { background-color: rgba(52, 211, 153, 0.32); border-bottom: 2px solid rgba(5, 150, 105, 0.55); }
      mark.dr-hl[data-color="blue"]   { background-color: rgba(96, 165, 250, 0.30); border-bottom: 2px solid rgba(37, 99, 235, 0.55); }
      mark.dr-hl[data-color="pink"]   { background-color: rgba(244, 114, 182, 0.30); border-bottom: 2px solid rgba(219, 39, 119, 0.55); }

      mark.dr-hl:hover { filter: brightness(0.95); }
      mark.dr-hl.dr-flash {
        animation: dr-hl-pulse 1.5s ease-out;
      }
      @keyframes dr-hl-pulse {
        0%   { box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.75); }
        40%  { box-shadow: 0 0 0 6px rgba(37, 99, 235, 0.25); }
        100% { box-shadow: 0 0 0 0 rgba(37, 99, 235, 0); }
      }

      html.dr-hide-native-toc aside#sidebar,
      html.dr-hide-native-toc aside.sidebar,
      html.dr-hide-native-toc aside.toc-sidebar,
      html.dr-hide-native-toc aside.toc,
      html.dr-hide-native-toc nav#sidebar,
      html.dr-hide-native-toc nav.sidebar,
      html.dr-hide-native-toc nav.toc,
      html.dr-hide-native-toc nav.toc-box,
      html.dr-hide-native-toc [data-dr-native-toc="1"] {
        display: none !important;
      }
      html.dr-hide-native-toc .layout,
      html.dr-hide-native-toc .page-shell {
        display: block !important;
        grid-template-columns: 1fr !important;
        max-width: 1080px !important;
        margin-left: auto !important;
        margin-right: auto !important;
      }
      html.dr-hide-native-toc .layout > main,
      html.dr-hide-native-toc .layout > article,
      html.dr-hide-native-toc .layout > .content,
      html.dr-hide-native-toc .layout > .main-content,
      html.dr-hide-native-toc .page-shell > main,
      html.dr-hide-native-toc .page-shell > article {
        max-width: 100% !important;
        width: 100% !important;
        margin-left: auto !important;
        margin-right: auto !important;
      }

      #${POPOVER_ID} {
        position: fixed;
        z-index: 2147483647;
        display: none;
        flex-direction: column;
        gap: 6px;
        background: #18181b;
        color: #f4f4f5;
        border: 1px solid rgba(255,255,255,0.14);
        border-radius: 10px;
        padding: 7px 9px;
        box-shadow: 0 10px 30px rgba(0,0,0,0.28);
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        font-size: 12px;
        line-height: 1.4;
        user-select: none;
        max-width: 300px;
      }
      #${POPOVER_ID}.visible { display: flex; }
      #${POPOVER_ID} .dr-pop-row {
        display: flex;
        align-items: center;
        gap: 5px;
      }
      #${POPOVER_ID} .dr-swatch {
        width: 18px;
        height: 18px;
        border-radius: 50%;
        border: 2px solid transparent;
        cursor: pointer;
        padding: 0;
        transition: transform 0.12s ease, border-color 0.12s ease;
      }
      #${POPOVER_ID} .dr-swatch:hover { transform: scale(1.12); }
      #${POPOVER_ID} .dr-swatch.active { border-color: #ffffff; }
      #${POPOVER_ID} .dr-sep {
        width: 1px;
        height: 16px;
        background: rgba(255,255,255,0.18);
        margin: 0 2px;
      }
      #${POPOVER_ID} button.dr-btn {
        background: rgba(255,255,255,0.10);
        color: #f4f4f5;
        border: none;
        border-radius: 6px;
        padding: 4px 8px;
        font-size: 12px;
        cursor: pointer;
        white-space: nowrap;
        font-family: inherit;
      }
      #${POPOVER_ID} button.dr-btn:hover { background: rgba(255,255,255,0.22); }
      #${POPOVER_ID} button.dr-btn.primary { background: #2563eb; color: #fff; }
      #${POPOVER_ID} button.dr-btn.primary:hover { background: #1d4ed8; }
      #${POPOVER_ID} .dr-note-box {
        display: none;
        flex-direction: column;
        gap: 5px;
        width: 250px;
      }
      #${POPOVER_ID} .dr-note-box.open { display: flex; }
      #${POPOVER_ID} textarea {
        width: 100%;
        box-sizing: border-box;
        min-height: 58px;
        border-radius: 6px;
        border: 1px solid rgba(255,255,255,0.22);
        background: #27272a;
        color: #fff;
        padding: 6px 8px;
        font-size: 12px;
        font-family: inherit;
        resize: vertical;
        outline: none;
      }
      #${POPOVER_ID} textarea:focus { border-color: #60a5fa; }
    `;
    document.head.appendChild(style);
  }

  function postToParent(payload) {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ ...payload, docId }, window.location.origin);
    }
  }

  function isIgnoredNode(node) {
    let el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    while (el) {
      const tag = el.tagName;
      if (
        tag === "SCRIPT" ||
        tag === "STYLE" ||
        tag === "NOSCRIPT" ||
        tag === "TEMPLATE" ||
        tag === "TEXTAREA" ||
        tag === "INPUT" ||
        el.id === POPOVER_ID ||
        el.closest?.("svg")
      ) {
        return true;
      }
      el = el.parentElement;
    }
    return false;
  }

  function collectTextNodes() {
    const nodes = [];
    const offsets = [];
    let full = "";
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.length) return NodeFilter.FILTER_REJECT;
        if (isIgnoredNode(node)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let current;
    while ((current = walker.nextNode())) {
      offsets.push(full.length);
      nodes.push(current);
      full += current.nodeValue;
    }
    return { nodes, offsets, full };
  }

  function findGlobalOffset(nodes, offsets, targetNode, nodeOffset) {
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i] === targetNode) return offsets[i] + nodeOffset;
    }
    return -1;
  }

  function getNearestHeading(node) {
    let el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    while (el && el !== document.body) {
      let prev = el.previousElementSibling;
      while (prev) {
        if (/^H[1-4]$/.test(prev.tagName)) {
          return (prev.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120);
        }
        prev = prev.previousElementSibling;
      }
      if (/^H[1-4]$/.test(el.tagName)) {
        return (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120);
      }
      el = el.parentElement;
    }
    return "";
  }

  function clearMarks() {
    const marks = document.querySelectorAll("mark.dr-hl");
    marks.forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark);
      }
      parent.removeChild(mark);
      parent.normalize();
    });
  }

  function buildNormalizedMap(raw) {
    let norm = "";
    const map = [];
    let lastWasSpace = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (/\s/.test(ch)) {
        if (!lastWasSpace) {
          norm += " ";
          map.push(i);
          lastWasSpace = true;
        }
      } else {
        norm += ch;
        map.push(i);
        lastWasSpace = false;
      }
    }
    return { norm, map };
  }

  function locateHighlightRange(full, hl) {
    const quote = hl.quote || "";
    if (!quote) return null;

    // 1. 精确文本 + 上下文前缀/后缀匹配
    const matches = [];
    let idx = full.indexOf(quote);
    while (idx !== -1) {
      matches.push(idx);
      idx = full.indexOf(quote, idx + 1);
    }

    if (matches.length === 1) {
      return { start: matches[0], end: matches[0] + quote.length };
    }
    if (matches.length > 1) {
      const pref = hl.prefix || "";
      const suff = hl.suffix || "";
      let bestIdx = matches[Math.min(hl.occurrence || 0, matches.length - 1)];
      let bestScore = -1;
      for (const m of matches) {
        let score = 0;
        if (pref) {
          const actualPref = full.slice(Math.max(0, m - pref.length), m);
          for (let i = 1; i <= Math.min(actualPref.length, pref.length); i++) {
            if (actualPref[actualPref.length - i] === pref[pref.length - i]) score++;
            else break;
          }
        }
        if (suff) {
          const actualSuff = full.slice(m + quote.length, m + quote.length + suff.length);
          for (let i = 0; i < Math.min(actualSuff.length, suff.length); i++) {
            if (actualSuff[i] === suff[i]) score++;
            else break;
          }
        }
        if (score > bestScore) {
          bestScore = score;
          bestIdx = m;
        }
      }
      return { start: bestIdx, end: bestIdx + quote.length };
    }

    // 2. 回退：空白折叠后匹配（兼容换行/缩进差异）
    const normQuote = quote.replace(/\s+/g, " ").trim();
    if (!normQuote) return null;
    const { norm, map } = buildNormalizedMap(full);
    const nIdx = norm.indexOf(normQuote);
    if (nIdx !== -1) {
      const start = map[nIdx];
      const endPos = nIdx + normQuote.length - 1;
      const end = (map[endPos] !== undefined ? map[endPos] + 1 : start + normQuote.length);
      return { start, end: Math.min(end, full.length) };
    }
    return null;
  }

  function wrapGlobalRange(start, end, hl) {
    const { nodes, offsets } = collectTextNodes();
    const toWrap = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const nStart = offsets[i];
      const nEnd = nStart + node.nodeValue.length;
      if (nEnd <= start || nStart >= end) continue;
      const localStart = Math.max(0, start - nStart);
      const localEnd = Math.min(node.nodeValue.length, end - nStart);
      if (localStart < localEnd) {
        toWrap.push({ node, localStart, localEnd });
      }
    }
    // 倒序拆分避免偏移失效
    for (let i = toWrap.length - 1; i >= 0; i--) {
      const { node, localStart, localEnd } = toWrap[i];
      let target = node;
      if (localEnd < target.nodeValue.length) {
        target.splitText(localEnd);
      }
      if (localStart > 0) {
        target = target.splitText(localStart);
      }
      const mark = document.createElement("mark");
      mark.className = "dr-hl";
      mark.dataset.hlId = hl.id;
      mark.dataset.color = hl.color || "yellow";
      if (hl.note) mark.title = hl.note;
      target.parentNode.insertBefore(mark, target);
      mark.appendChild(target);
      mark.addEventListener("click", (e) => {
        if (window.getSelection().toString().trim()) return;
        e.stopPropagation();
        postToParent({ type: "reader:highlight-click", id: hl.id });
      });
    }
  }

  function renderHighlights(highlights) {
    currentHighlights = Array.isArray(highlights) ? highlights : [];
    clearMarks();
    if (!currentHighlights.length) return;
    const { full } = collectTextNodes();
    const resolved = [];
    for (const hl of currentHighlights) {
      const range = locateHighlightRange(full, hl);
      if (range && range.start < range.end) {
        resolved.push({ hl, ...range });
      }
    }
    // 按起始位置倒序包裹，避免前序包裹影响节点（实际上每次重新 collectTextNodes 也能稳定处理）
    resolved.sort((a, b) => b.start - a.start);
    for (const item of resolved) {
      wrapGlobalRange(item.start, item.end, item.hl);
    }
  }

  function scrollToHighlight(hlId) {
    const first = document.querySelector(`mark.dr-hl[data-hl-id="${CSS.escape(hlId)}"]`);
    if (!first) return false;
    first.scrollIntoView({ behavior: "smooth", block: "center" });
    const all = document.querySelectorAll(`mark.dr-hl[data-hl-id="${CSS.escape(hlId)}"]`);
    all.forEach((el) => {
      el.classList.remove("dr-flash");
      void el.offsetWidth;
      el.classList.add("dr-flash");
      setTimeout(() => el.classList.remove("dr-flash"), 1600);
    });
    return true;
  }

  function buildSelectionPayload() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const text = sel.toString().trim();
    if (!text || text.length < 2) return null;
    const range = sel.getRangeAt(0);
    if (isIgnoredNode(range.startContainer) || isIgnoredNode(range.endContainer)) return null;

    const { nodes, offsets, full } = collectTextNodes();
    let startOffset = -1;
    let endOffset = -1;
    if (range.startContainer.nodeType === Node.TEXT_NODE) {
      startOffset = findGlobalOffset(nodes, offsets, range.startContainer, range.startOffset);
    }
    if (range.endContainer.nodeType === Node.TEXT_NODE) {
      endOffset = findGlobalOffset(nodes, offsets, range.endContainer, range.endOffset);
    }

    let prefix = "";
    let suffix = "";
    let occurrence = 0;
    if (startOffset !== -1 && endOffset !== -1 && endOffset >= startOffset) {
      prefix = full.slice(Math.max(0, startOffset - 40), startOffset);
      suffix = full.slice(endOffset, Math.min(full.length, endOffset + 40));
      const before = full.slice(0, startOffset);
      let idx = before.indexOf(text);
      while (idx !== -1) {
        occurrence++;
        idx = before.indexOf(text, idx + 1);
      }
    }

    const rect = range.getBoundingClientRect();
    return {
      quote: text.slice(0, 5000),
      prefix,
      suffix,
      occurrence,
      heading_hint: getNearestHeading(range.startContainer),
      rect,
    };
  }

  function createPopover() {
    let pop = document.getElementById(POPOVER_ID);
    if (pop) return pop;
    pop = document.createElement("div");
    pop.id = POPOVER_ID;
    const swatches = COLORS.map(
      (c) =>
        `<button class="dr-swatch ${c.id === activeColor ? "active" : ""}" data-color="${c.id}" title="${c.label}" style="background:${c.hex}"></button>`
    ).join("");
    pop.innerHTML = `
      <div class="dr-pop-row">
        ${swatches}
        <span class="dr-sep"></span>
        <button class="dr-btn" data-action="highlight">高亮</button>
        <button class="dr-btn" data-action="note">批注</button>
        <button class="dr-btn primary" data-action="ask">问 AI</button>
      </div>
      <div class="dr-note-box">
        <textarea placeholder="输入批注内容..."></textarea>
        <div class="dr-pop-row" style="justify-content:flex-end;">
          <button class="dr-btn" data-action="cancel-note">取消</button>
          <button class="dr-btn primary" data-action="save-note">保存批注</button>
        </div>
      </div>
    `;
    document.body.appendChild(pop);

    pop.addEventListener("mousedown", (e) => {
      if (e.target.tagName !== "TEXTAREA") e.preventDefault();
      e.stopPropagation();
    });

    pop.querySelectorAll(".dr-swatch").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeColor = btn.dataset.color;
        pop.querySelectorAll(".dr-swatch").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });

    const noteBox = pop.querySelector(".dr-note-box");
    const textarea = pop.querySelector("textarea");

    pop.querySelector('[data-action="highlight"]').addEventListener("click", () => {
      if (!pendingSelection) return;
      postToParent({
        type: "reader:create-highlight",
        highlight: {
          quote: pendingSelection.quote,
          prefix: pendingSelection.prefix,
          suffix: pendingSelection.suffix,
          occurrence: pendingSelection.occurrence,
          heading_hint: pendingSelection.heading_hint,
          color: activeColor,
          note: "",
        },
      });
      hidePopover();
      window.getSelection().removeAllRanges();
    });

    pop.querySelector('[data-action="note"]').addEventListener("click", () => {
      noteBox.classList.add("open");
      textarea.focus();
      repositionPopover(pendingSelection?.rect);
    });

    pop.querySelector('[data-action="cancel-note"]').addEventListener("click", () => {
      noteBox.classList.remove("open");
      textarea.value = "";
    });

    pop.querySelector('[data-action="save-note"]').addEventListener("click", () => {
      if (!pendingSelection) return;
      postToParent({
        type: "reader:create-highlight",
        highlight: {
          quote: pendingSelection.quote,
          prefix: pendingSelection.prefix,
          suffix: pendingSelection.suffix,
          occurrence: pendingSelection.occurrence,
          heading_hint: pendingSelection.heading_hint,
          color: activeColor,
          note: textarea.value.trim(),
        },
      });
      hidePopover();
      window.getSelection().removeAllRanges();
    });

    pop.querySelector('[data-action="ask"]').addEventListener("click", () => {
      if (!pendingSelection) return;
      postToParent({
        type: "reader:ask-selection",
        quote: pendingSelection.quote,
      });
      hidePopover();
    });

    return pop;
  }

  function repositionPopover(rect) {
    const pop = createPopover();
    if (!rect) return;
    const popRect = pop.getBoundingClientRect();
    let left = rect.left + rect.width / 2 - popRect.width / 2;
    let top = rect.top - popRect.height - 10;
    if (top < 8) top = rect.bottom + 10;
    left = Math.max(8, Math.min(window.innerWidth - popRect.width - 8, left));
    top = Math.max(8, Math.min(window.innerHeight - popRect.height - 8, top));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function showPopover(payload) {
    pendingSelection = payload;
    const pop = createPopover();
    pop.querySelector(".dr-note-box").classList.remove("open");
    pop.querySelector("textarea").value = "";
    pop.classList.add("visible");
    repositionPopover(payload.rect);
  }

  function hidePopover() {
    const pop = document.getElementById(POPOVER_ID);
    if (pop) {
      pop.classList.remove("visible");
      pop.querySelector(".dr-note-box")?.classList.remove("open");
    }
    pendingSelection = null;
  }

  function extractToc() {
    tocItems = [];
    const seen = new Set();
    const candidates = document.querySelectorAll("main h1, main h2, main h3, article h1, article h2, article h3, h1, h2, h3");
    let autoIdx = 0;
    for (const el of candidates) {
      if (seen.has(el)) continue;
      if (el.id === POPOVER_ID || el.closest(`#${POPOVER_ID}`)) continue;
      if (el.closest("nav, .toc, .sidebar, #toc, #sidebar, aside")) continue;
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      if (rect.width === 0 && rect.height === 0 && !el.offsetParent) continue;
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!text || text.length < 2) continue;
      seen.add(el);
      if (!el.id) {
        el.id = `dr-toc-${autoIdx++}`;
      }
      const level = parseInt(el.tagName.slice(1), 10);
      tocItems.push({ id: el.id, level, text: text.slice(0, 120), el });
      if (tocItems.length >= 160) break;
    }
    postToParent({
      type: "reader:toc",
      headings: tocItems.map(({ id, level, text }) => ({ id, level, text })),
    });
  }

  function computeScrollRatio() {
    const docEl = document.documentElement;
    const scrollTop = window.scrollY || docEl.scrollTop || document.body.scrollTop || 0;
    const maxScroll = Math.max(0, (docEl.scrollHeight || 0) - window.innerHeight);
    if (maxScroll <= 10) return 1.0;
    const ratio = scrollTop / maxScroll;
    if (ratio >= 0.985) return 1.0;
    return Math.max(0, Math.min(1, Number(ratio.toFixed(4))));
  }

  function findActiveHeadingId() {
    if (!tocItems.length) return "";
    let activeId = tocItems[0].id;
    const threshold = 110;
    for (const item of tocItems) {
      const top = item.el.getBoundingClientRect().top;
      if (top <= threshold) {
        activeId = item.id;
      } else {
        break;
      }
    }
    return activeId;
  }

  function emitProgress(force = false) {
    const ratio = computeScrollRatio();
    const activeId = findActiveHeadingId();
    if (!force && Math.abs(ratio - lastProgressSent) < 0.008 && activeId === lastActiveHeadingId) {
      return;
    }
    lastProgressSent = ratio;
    lastActiveHeadingId = activeId;
    postToParent({
      type: "reader:progress",
      scroll_ratio: ratio,
      active_heading_id: activeId,
    });
  }

  function scrollToHeading(headingId) {
    const target = document.getElementById(headingId);
    if (!target) return false;
    ignoreRestoreOnce = true;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => emitProgress(true), 450);
    return true;
  }

  function restoreScrollRatio(ratio) {
    if (ignoreRestoreOnce) return;
    const r = Math.max(0, Math.min(1, Number(ratio || 0)));
    if (r <= 0.01) return;
    const docEl = document.documentElement;
    const maxScroll = Math.max(0, (docEl.scrollHeight || 0) - window.innerHeight);
    if (maxScroll > 20) {
      window.scrollTo({ top: Math.round(maxScroll * r), behavior: "instant" });
      setTimeout(() => emitProgress(true), 120);
    }
  }

  function init() {
    if (window[BRIDGE_ID]) return;
    window[BRIDGE_ID] = true;
    injectStyles();
    createPopover();
    extractToc();

    let selTimer = null;
    document.addEventListener("mouseup", (e) => {
      if (e.target.closest?.(`#${POPOVER_ID}`)) return;
      clearTimeout(selTimer);
      selTimer = setTimeout(() => {
        const payload = buildSelectionPayload();
        if (payload) showPopover(payload);
        else hidePopover();
      }, 20);
    });

    document.addEventListener("mousedown", (e) => {
      if (e.target.closest?.(`#${POPOVER_ID}`)) return;
      hidePopover();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") hidePopover();
    });

    let scrollTimer = null;
    window.addEventListener("scroll", () => {
      if (pendingSelection) hidePopover();
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => emitProgress(false), 120);
    }, { passive: true });

    window.addEventListener("message", (event) => {
      if (event.source !== window.parent || event.origin !== window.location.origin) return;
      const data = event.data || {};
      if (data.type === "reader:sync-highlights") {
        renderHighlights(data.highlights || []);
      } else if (data.type === "reader:scroll-to") {
        ignoreRestoreOnce = true;
        const ok = scrollToHighlight(data.id);
        if (!ok) postToParent({ type: "reader:toast", message: "未能在当前正文位置匹配到该标记" });
      } else if (data.type === "reader:scroll-heading") {
        scrollToHeading(data.id);
      } else if (data.type === "reader:scroll-top") {
        window.scrollTo({ top: 0, behavior: "smooth" });
        setTimeout(() => emitProgress(true), 450);
      } else if (data.type === "reader:restore-scroll") {
        restoreScrollRatio(data.scroll_ratio);
      } else if (data.type === "reader:theme") {
        if (data.theme === "dark" || data.theme === "light") {
          document.documentElement.setAttribute("data-theme", data.theme);
        }
      } else if (data.type === "reader:native-toc") {
        document.documentElement.classList.toggle("dr-hide-native-toc", Boolean(data.hidden));
        setTimeout(() => emitProgress(true), 80);
      }
    });

    postToParent({ type: "reader:bridge-ready" });
    setTimeout(() => emitProgress(true), 200);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
