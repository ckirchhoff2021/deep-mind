import React from 'react';
import { FlaskConical } from 'lucide-react';

interface LabShellProps {
  title: string;
  subtitle: string;
  badge?: string;
  toolbar?: React.ReactNode;
  children: React.ReactNode;
}

/** 嵌入式深色高对比交互式实验台外壳 */
export const LabShell: React.FC<LabShellProps> = ({
  title,
  subtitle,
  badge = '实时交互实验台',
  toolbar,
  children,
}) => {
  return (
    <div className="my-10 rounded-2xl border border-slate-800 bg-[#0F172A] text-slate-100 shadow-xl overflow-hidden lab-dark">
      <div className="px-6 py-5 bg-gradient-to-r from-slate-900 via-[#131F38] to-slate-900 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-400/15 text-amber-300 border border-amber-400/25">
              <FlaskConical className="w-3 h-3" />
              {badge}
            </span>
          </div>
          <h3 className="text-base sm:text-lg font-bold text-white tracking-tight">{title}</h3>
          <p className="text-xs sm:text-[13px] text-slate-400 leading-relaxed">{subtitle}</p>
        </div>
        {toolbar && <div className="flex flex-wrap items-center gap-2 shrink-0">{toolbar}</div>}
      </div>
      <div className="p-5 sm:p-6">{children}</div>
    </div>
  );
};
