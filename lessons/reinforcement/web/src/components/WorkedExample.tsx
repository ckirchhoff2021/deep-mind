import React, { useState } from 'react';
import { Calculator, ChevronDown, ChevronUp } from 'lucide-react';

interface WorkedExampleProps {
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

/** 教科书式「手算数值演练」卡片：代入真实数字走一遍每步公式更新 */
export const WorkedExample: React.FC<WorkedExampleProps> = ({
  title,
  summary,
  defaultOpen = true,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="my-6 rounded-xl border border-teal-200/90 bg-teal-50/45 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-4 py-3 bg-teal-50/90 hover:bg-teal-100/60 border-b border-teal-200/70 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-teal-600 text-white flex items-center justify-center shrink-0">
            <Calculator className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-teal-950">{title}</div>
            {summary && <div className="text-xs text-teal-800/80 truncate">{summary}</div>}
          </div>
        </div>
        <span className="text-xs font-medium text-teal-700 flex items-center gap-1 shrink-0">
          {open ? '收起演练' : '展开手算'}
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>
      {open && <div className="p-4 sm:p-5 text-sm text-stone-800 leading-relaxed space-y-3">{children}</div>}
    </div>
  );
};
