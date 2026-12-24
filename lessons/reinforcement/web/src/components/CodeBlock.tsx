import React, { useMemo, useState } from 'react';
import { Check, Copy, ChevronDown, ChevronUp, FileCode2, Terminal } from 'lucide-react';

interface CodeBlockProps {
  code: string;
  filename: string;
  runCommand?: string;
  defaultExpanded?: boolean;
  summary?: string;
}

const PY_KEYWORDS = new Set([
  'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'in', 'not',
  'and', 'or', 'import', 'from', 'as', 'with', 'try', 'except', 'raise', 'break',
  'continue', 'pass', 'lambda', 'yield', 'True', 'False', 'None', 'assert', 'is',
]);

function highlightPythonLine(line: string): React.ReactNode[] {
  // 分离行尾注释（避免破坏字符串内的 #）
  let commentIdx = -1;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble && line[i - 1] !== '\\') inSingle = !inSingle;
    else if (ch === '"' && !inSingle && line[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) {
      commentIdx = i;
      break;
    }
  }
  const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : '';

  const tokens: React.ReactNode[] = [];
  const regex = /(f?"(?:\\.|[^"\\])*"|f?'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b|@[A-Za-z0-9_.]+)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(codePart)) !== null) {
    if (match.index > lastIdx) {
      tokens.push(codePart.slice(lastIdx, match.index));
    }
    const tok = match[0];
    if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('f"') || tok.startsWith("f'")) {
      tokens.push(<span key={key++} className="text-emerald-300">{tok}</span>);
    } else if (tok.startsWith('@')) {
      tokens.push(<span key={key++} className="text-amber-300">{tok}</span>);
    } else if (/^\d/.test(tok)) {
      tokens.push(<span key={key++} className="text-amber-300">{tok}</span>);
    } else if (PY_KEYWORDS.has(tok)) {
      tokens.push(<span key={key++} className="text-violet-300 font-medium">{tok}</span>);
    } else if (tok === 'self' || tok === 'torch' || tok === 'np' || tok === 'F' || tok === 'nn') {
      tokens.push(<span key={key++} className="text-sky-300">{tok}</span>);
    } else {
      tokens.push(tok);
    }
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < codePart.length) {
    tokens.push(codePart.slice(lastIdx));
  }
  if (commentPart) {
    tokens.push(<span key="c" className="text-slate-400 italic">{commentPart}</span>);
  }
  return tokens;
}

export const CodeBlock: React.FC<CodeBlockProps> = ({
  code,
  filename,
  runCommand,
  defaultExpanded = false,
  summary,
}) => {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);

  const lines = useMemo(() => code.trimEnd().split('\n'), [code]);
  const previewCount = 34;
  const visibleLines = expanded ? lines : lines.slice(0, previewCount);
  const isTruncated = lines.length > previewCount;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="my-6 rounded-2xl border border-slate-800 bg-[#0D1321] text-slate-100 overflow-hidden shadow-md lab-dark">
      <div className="px-4 py-3 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <FileCode2 className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="font-mono text-xs font-semibold text-slate-200 truncate">{filename}</span>
          <span className="text-[11px] text-slate-400 font-mono">({lines.length} 行)</span>
        </div>
        <div className="flex items-center gap-2">
          {runCommand && (
            <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800/90 border border-slate-700 text-[11px] font-mono text-emerald-300">
              <Terminal className="w-3 h-3" />
              <span>{runCommand}</span>
            </div>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? '已复制' : '复制代码'}</span>
          </button>
        </div>
      </div>

      {summary && (
        <div className="px-4 py-2.5 bg-slate-900/50 border-b border-slate-800/80 text-xs text-slate-300 leading-relaxed">
          {summary}
        </div>
      )}

      <div className="overflow-x-auto p-4 font-mono text-[12.5px] leading-6">
        <table className="w-full border-collapse">
          <tbody>
            {visibleLines.map((line, i) => (
              <tr key={i} className="hover:bg-slate-800/35">
                <td className="select-none pr-4 text-right text-slate-500 w-10 align-top">{i + 1}</td>
                <td className="whitespace-pre text-slate-100">{highlightPythonLine(line)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {isTruncated && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full py-2.5 bg-slate-900/80 hover:bg-slate-800/90 border-t border-slate-800 text-xs font-medium text-sky-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          {expanded ? (
            <>
              <ChevronUp className="w-4 h-4" />
              <span>收起代码（保留前 {previewCount} 行）</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-4 h-4" />
              <span>展开查看完整 {lines.length} 行可运行 Python 源码</span>
            </>
          )}
        </button>
      )}
    </div>
  );
};
