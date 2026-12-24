import React, { useMemo } from 'react';
import katex from 'katex';

interface InlineMathProps {
  tex: string;
  className?: string;
}

/** 行内 KaTeX 公式渲染：自然融入中文行文排版 */
export const M: React.FC<InlineMathProps> = ({ tex, className = '' }) => {
  const html = useMemo(() => {
    try {
      return katex.renderToString(tex, {
        throwOnError: false,
        displayMode: false,
        strict: 'ignore',
      });
    } catch {
      return tex;
    }
  }, [tex]);

  return (
    <span
      className={`rl-inline-math ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

interface DisplayMathProps {
  tex: string;
  className?: string;
}

/** 独立居中块级 KaTeX 渲染 */
export const BlockMath: React.FC<DisplayMathProps> = ({ tex, className = '' }) => {
  const html = useMemo(() => {
    try {
      return katex.renderToString(tex, {
        throwOnError: false,
        displayMode: true,
        strict: 'ignore',
      });
    } catch {
      return tex;
    }
  }, [tex]);

  return (
    <div
      className={`rl-block-math overflow-x-auto ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

export interface SymbolItem {
  tex: string;
  meaning: string;
  color?: 'amber' | 'sky' | 'emerald' | 'rose' | 'violet' | 'slate';
}

interface FormulaBoxProps {
  tex: string;
  title?: string;
  caption?: string;
  symbols?: SymbolItem[];
}

const barColorMap: Record<NonNullable<SymbolItem['color']>, string> = {
  amber: 'border-l-amber-500',
  sky: 'border-l-sky-500',
  emerald: 'border-l-emerald-500',
  rose: 'border-l-rose-500',
  violet: 'border-l-violet-500',
  slate: 'border-l-stone-400',
};

/** 学术期刊风格精排公式卡片 + 清晰符号图例 */
export const FormulaBox: React.FC<FormulaBoxProps> = ({ tex, title, caption, symbols }) => {
  return (
    <div className="my-7 rounded-2xl border border-stone-200/90 bg-white shadow-[0_2px_8px_rgba(0,0,0,0.03)] overflow-hidden">
      {title && (
        <div className="px-5 py-2.5 bg-stone-50/90 border-b border-stone-200/70 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold tracking-wide text-stone-700">{title}</span>
          <span className="text-[10px] font-mono uppercase tracking-widest text-stone-400">Equation</span>
        </div>
      )}

      <div className="px-6 py-5 bg-white">
        <BlockMath tex={tex} />
      </div>

      {symbols && symbols.length > 0 && (
        <div className="px-5 py-4 bg-[#FAF9F7] border-t border-stone-100 grid grid-cols-1 md:grid-cols-2 gap-3">
          {symbols.map((item, idx) => (
            <div
              key={idx}
              className={`pl-3 py-1 border-l-2 ${barColorMap[item.color ?? 'slate']} text-[13px] leading-relaxed`}
            >
              <div className="text-stone-900 font-medium mb-0.5">
                <M tex={item.tex} />
              </div>
              <div className="text-xs text-stone-600 leading-relaxed">{item.meaning}</div>
            </div>
          ))}
        </div>
      )}

      {caption && (
        <div className="px-5 py-3 bg-stone-50/70 border-t border-stone-100 text-xs text-stone-600 leading-relaxed">
          {caption}
        </div>
      )}
    </div>
  );
};

export interface DerivationStep {
  label: React.ReactNode;
  tex: string;
  note?: React.ReactNode;
}

interface DerivationBoxProps {
  title: string;
  intro?: React.ReactNode;
  steps: DerivationStep[];
  conclusion?: React.ReactNode;
}

/** 分步严格数学推导框：每一步全部用高清晰 KaTeX 精排，彻底告别 ASCII 伪公式 */
export const DerivationBox: React.FC<DerivationBoxProps> = ({
  title,
  intro,
  steps,
  conclusion,
}) => {
  return (
    <div className="my-7 rounded-2xl border border-indigo-200/80 bg-white shadow-[0_2px_8px_rgba(79,70,229,0.04)] overflow-hidden">
      <div className="px-5 py-3 bg-indigo-50/70 border-b border-indigo-200/70 flex items-center justify-between gap-2">
        <span className="text-sm font-bold text-indigo-950">{title}</span>
        <span className="text-[10px] font-mono uppercase tracking-widest text-indigo-500">Derivation</span>
      </div>

      <div className="p-5 space-y-4">
        {intro && <div className="text-sm text-stone-700 leading-relaxed">{intro}</div>}

        <div className="space-y-3.5">
          {steps.map((step, i) => (
            <div
              key={i}
              className="rounded-xl border border-stone-200/75 bg-[#FCFBF9] px-4 py-3.5 space-y-2"
            >
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-indigo-600 text-white font-mono text-[11px] font-bold shrink-0">
                  {i + 1}
                </span>
                <span className="text-xs font-semibold text-stone-800">{step.label}</span>
              </div>
              <div className="py-1 px-2">
                <BlockMath tex={step.tex} />
              </div>
              {step.note && (
                <div className="text-xs text-stone-600 leading-relaxed pt-1 border-t border-stone-200/60">
                  {step.note}
                </div>
              )}
            </div>
          ))}
        </div>

        {conclusion && (
          <div className="rounded-xl bg-indigo-50/60 border border-indigo-200/70 px-4 py-3 text-xs sm:text-[13px] text-indigo-950 leading-relaxed">
            {conclusion}
          </div>
        )}
      </div>
    </div>
  );
};
