import React from 'react';
import { Lightbulb, Sigma, AlertTriangle, GitBranch } from 'lucide-react';

type CalloutKind = 'intuition' | 'derivation' | 'pitfall' | 'connection';

interface CalloutProps {
  kind: CalloutKind;
  title: string;
  children: React.ReactNode;
}

const STYLES: Record<
  CalloutKind,
  { wrap: string; iconBg: string; titleColor: string; Icon: React.FC<{ className?: string }> }
> = {
  intuition: {
    wrap: 'bg-amber-50/70 border-amber-200/80 text-stone-800',
    iconBg: 'bg-amber-100 text-amber-700',
    titleColor: 'text-amber-950',
    Icon: Lightbulb,
  },
  derivation: {
    wrap: 'bg-indigo-50/60 border-indigo-200/80 text-stone-800',
    iconBg: 'bg-indigo-100 text-indigo-700',
    titleColor: 'text-indigo-950',
    Icon: Sigma,
  },
  pitfall: {
    wrap: 'bg-rose-50/65 border-rose-200/80 text-stone-800',
    iconBg: 'bg-rose-100 text-rose-700',
    titleColor: 'text-rose-950',
    Icon: AlertTriangle,
  },
  connection: {
    wrap: 'bg-emerald-50/60 border-emerald-200/80 text-stone-800',
    iconBg: 'bg-emerald-100 text-emerald-700',
    titleColor: 'text-emerald-950',
    Icon: GitBranch,
  },
};

export const Callout: React.FC<CalloutProps> = ({ kind, title, children }) => {
  const { wrap, iconBg, titleColor, Icon } = STYLES[kind];
  return (
    <div className={`my-6 rounded-xl border p-4 sm:p-5 ${wrap}`}>
      <div className="flex items-start gap-3">
        <div className={`mt-0.5 shrink-0 w-7 h-7 rounded-lg flex items-center justify-center ${iconBg}`}>
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h4 className={`font-semibold text-sm mb-1.5 ${titleColor}`}>{title}</h4>
          <div className="text-sm leading-relaxed space-y-2">{children}</div>
        </div>
      </div>
    </div>
  );
};
