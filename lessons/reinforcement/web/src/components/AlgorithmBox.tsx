import React from 'react';
import { ListOrdered } from 'lucide-react';

export interface AlgorithmLine {
  indent?: number;
  content: React.ReactNode;
}

interface AlgorithmBoxProps {
  title: string;
  inputs?: React.ReactNode;
  steps: Array<string | AlgorithmLine>;
}

/** 教科书标准伪代码算法框：支持直接嵌入 KaTeX 行内公式与清晰缩进 */
export const AlgorithmBox: React.FC<AlgorithmBoxProps> = ({ title, inputs, steps }) => {
  return (
    <div className="my-7 rounded-2xl border border-stone-300/80 bg-white shadow-[0_2px_8px_rgba(0,0,0,0.03)] overflow-hidden">
      <div className="px-5 py-3 bg-stone-900 text-stone-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListOrdered className="w-4 h-4 text-amber-300 shrink-0" />
          <span className="text-xs sm:text-sm font-bold tracking-tight">{title}</span>
        </div>
        <span className="text-[10px] font-mono uppercase tracking-widest text-stone-400">Algorithm</span>
      </div>
      {inputs && (
        <div className="px-5 py-2.5 bg-stone-50 border-b border-stone-200/80 text-xs text-stone-700 leading-relaxed">
          <strong className="text-stone-900 mr-1.5">输入与超参：</strong>
          {inputs}
        </div>
      )}
      <ol className="px-5 py-4 space-y-2 text-[13.5px] leading-relaxed text-stone-800">
        {steps.map((item, i) => {
          let indentLevel = 0;
          let node: React.ReactNode;
          if (typeof item === 'string') {
            const m = item.match(/^(\s+)/);
            indentLevel = m ? Math.floor(m[1].length / 2) : 0;
            node = item.trimStart();
          } else {
            indentLevel = item.indent ?? 0;
            node = item.content;
          }
          return (
            <li key={i} className="flex items-start gap-3">
              <span className="select-none font-mono text-[11px] text-stone-400 w-5 text-right shrink-0 pt-1">
                {i + 1}.
              </span>
              <div style={{ paddingLeft: `${indentLevel * 1.25}rem` }} className="flex-1 min-w-0">
                {node}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
