// Zero-dependency, XSS-safe GitHub-Flavored Markdown renderer for the Workbench

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInline(raw) {
  let text = escapeHtml(raw);

  // Extract inline code first so formatting inside backticks is untouched
  const codeSlots = [];
  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = codeSlots.length;
    codeSlots.push(`<code class="md-inline-code">${code}</code>`);
    return `@@CODE_${idx}@@`;
  });

  // Links: [label](url) - allow http(s), mailto, relative
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const safeUrl = /^(https?:\/\/|mailto:|\/|#)/i.test(url) ? url : "#";
    const target = /^https?:\/\//i.test(safeUrl) ? ' target="_blank" rel="noopener noreferrer"' : "";
    return `<a class="md-link" href="${safeUrl}"${target}>${label}</a>`;
  });

  // Bold, italic, strikethrough
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  text = text.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  text = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?;:]|$)/g, "$1<em>$2</em>");

  // Highlight @mentions
  text = text.replace(/(^|[\s(>])@([a-zA-Z0-9_\-]+)/g, '$1<span class="md-mention">@$2</span>');

  // Restore inline code
  text = text.replace(/@@CODE_(\d+)@@/g, (_, idx) => codeSlots[Number(idx)] || "");
  return text;
}

function renderVerificationBlock(rawJson) {
  try {
    const parsed = JSON.parse(rawJson.trim());
    const items = Array.isArray(parsed) ? parsed : [parsed];
    if (!items.length || !items[0]?.verdict) return null;

    return items
      .map((item) => {
        const verdict = String(item.verdict || "NEEDS_REVISION").toUpperCase();
        const badgeCls =
          verdict === "PASS" ? "pill-green" : verdict === "DISPUTE" ? "pill-red" : "pill-amber";
        const conf =
          typeof item.confidence === "number" ? `${Math.round(item.confidence * 100)}%` : "";
        const ev = Array.isArray(item.evidence) ? item.evidence : [];
        const issues = Array.isArray(item.issues) ? item.issues : [];

        return `
          <div class="md-verdict-card ${escapeHtml(verdict)}">
            <div class="md-verdict-head">
              <div class="md-verdict-title">
                <span>🧪 交叉验证结论</span>
                <span class="pill">@${escapeHtml(item.target_agent || "all")}</span>
              </div>
              <span class="pill ${badgeCls}">${escapeHtml(verdict)}${conf ? ` · ${conf}` : ""}</span>
            </div>
            ${item.summary ? `<div class="md-verdict-summary">${renderInline(item.summary)}</div>` : ""}
            ${
              ev.length
                ? `<div class="md-verdict-section"><strong>实证依据</strong><ul>${ev
                    .map((e) => `<li>${renderInline(e)}</li>`)
                    .join("")}</ul></div>`
                : ""
            }
            ${
              issues.length
                ? `<div class="md-verdict-section issues"><strong>待修复 / 争议项</strong><ul>${issues
                    .map((i) => `<li>${renderInline(i)}</li>`)
                    .join("")}</ul></div>`
                : ""
            }
          </div>`;
      })
      .join("");
  } catch {
    return null;
  }
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

export function renderMarkdown(source) {
  const input = String(source ?? "").replace(/\r\n/g, "\n");
  if (!input.trim()) return "";

  // Strip YAML frontmatter for clean Skill Markdown preview while keeping metadata block
  let working = input;
  let frontmatterHtml = "";
  const fmMatch = working.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fmMatch) {
    const fmLines = fmMatch[1]
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
    if (fmLines.length) {
      frontmatterHtml = `<div class="md-frontmatter">${fmLines
        .map((l) => `<div><code>${escapeHtml(l)}</code></div>`)
        .join("")}</div>`;
    }
    working = working.slice(fmMatch[0].length);
  }

  // Extract fenced code blocks first
  const blocks = [];
  working = working.replace(/```([a-zA-Z0-9_\-+.]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = blocks.length;
    const cleanLang = (lang || "").trim().toLowerCase();
    if (cleanLang === "verification" || (cleanLang === "json" && code.includes('"verdict"'))) {
      const card = renderVerificationBlock(code);
      if (card) {
        blocks.push(card);
        return `\n@@BLOCK_${idx}@@\n`;
      }
    }
    const langLabel = cleanLang || "text";
    blocks.push(
      `<div class="md-code-block">
        <div class="md-code-head">
          <span>${escapeHtml(langLabel)}</span>
          <button type="button" class="md-copy-btn" data-copy-code="1">复制</button>
        </div>
        <pre><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>
      </div>`
    );
    return `\n@@BLOCK_${idx}@@\n`;
  });

  const lines = working.split("\n");
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Restored block placeholder
    const blockMatch = trimmed.match(/^@@BLOCK_(\d+)@@$/);
    if (blockMatch) {
      out.push(blocks[Number(blockMatch[1])] || "");
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push("<hr />");
      i++;
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      out.push(`<h${level}>${renderInline(hMatch[2].trim())}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${qLines.map((q) => renderInline(q)).join("<br />")}</blockquote>`);
      continue;
    }

    // GFM Table
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map(
          (r) =>
            `<tr>${headers
              .map((_, colIdx) => `<td>${renderInline(r[colIdx] || "")}</td>`)
              .join("")}</tr>`
        )
        .join("")}</tbody>`;
      out.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        let itemText = lines[i].replace(/^\s*[-*+]\s+/, "");
        // Task list checkbox support
        if (/^\[[ xX]\]\s+/.test(itemText)) {
          const checked = /^\[[xX]\]/.test(itemText);
          itemText = itemText.replace(/^\[[ xX]\]\s+/, "");
          items.push(
            `<li class="md-task-item"><span class="md-task-box ${checked ? "done" : ""}">${checked ? "✓" : ""}</span><span>${renderInline(itemText)}</span></li>`
          );
        } else {
          items.push(`<li>${renderInline(itemText)}</li>`);
        }
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*\d+\.\s+/, "");
        items.push(`<li>${renderInline(itemText)}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^@@BLOCK_\d+@@$/.test(lines[i].trim()) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith(">") &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim()) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      para.push(renderInline(lines[i]));
      i++;
    }
    if (para.length) {
      out.push(`<p>${para.join("<br />")}</p>`);
    }
  }

  return frontmatterHtml + out.join("\n");
}
