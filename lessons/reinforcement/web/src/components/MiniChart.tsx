import React from 'react';

export interface ChartSeries {
  name: string;
  color: string;
  values: number[];
}

interface MiniChartProps {
  series: ChartSeries[];
  title: string;
  yLabel?: string;
  xLabel?: string;
  height?: number;
  yMin?: number;
  yMax?: number;
}

/** 轻量高清晰 SVG 实时折线图组件 */
export const MiniChart: React.FC<MiniChartProps> = ({
  series,
  title,
  yLabel,
  xLabel,
  height = 175,
  yMin: fixedMin,
  yMax: fixedMax,
}) => {
  const width = 420;
  const padL = 42;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const allValues = series.flatMap((s) => s.values).filter((v) => Number.isFinite(v));
  const maxLen = Math.max(2, ...series.map((s) => s.values.length));

  const rawMin = allValues.length ? Math.min(...allValues) : 0;
  const rawMax = allValues.length ? Math.max(...allValues) : 1;
  const minVal = fixedMin !== undefined ? fixedMin : rawMin;
  const maxVal = fixedMax !== undefined ? fixedMax : rawMax === minVal ? minVal + 1 : rawMax;
  const range = Math.max(1e-6, maxVal - minVal);

  const toX = (idx: number, len: number) =>
    padL + (len <= 1 ? 0 : (idx / Math.max(1, maxLen - 1)) * innerW);
  const toY = (v: number) => padT + innerH - ((v - minVal) / range) * innerH;

  const ticks = [0, 0.5, 1].map((t) => minVal + t * range);

  return (
    <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-xs font-semibold text-slate-200">{title}</span>
        <div className="flex flex-wrap items-center gap-3">
          {series.map((s) => (
            <span key={s.name} className="flex items-center gap-1.5 text-[11px] text-slate-300">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: s.color }} />
              {s.name}
            </span>
          ))}
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto block">
        {/* 水平网格线与 Y 刻度 */}
        {ticks.map((tv, idx) => {
          const y = toY(tv);
          return (
            <g key={idx}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1E293B" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#94A3B8" fontFamily="monospace">
                {Math.abs(tv) >= 100 ? tv.toFixed(0) : tv.toFixed(2)}
              </text>
            </g>
          );
        })}

        {/* 坐标轴 */}
        <line x1={padL} y1={padT} x2={padL} y2={height - padB} stroke="#334155" />
        <line x1={padL} y1={height - padB} x2={width - padR} y2={height - padB} stroke="#334155" />

        {/* 数据曲线 */}
        {series.map((s) => {
          if (s.values.length < 2) return null;
          const step = Math.max(1, Math.floor(s.values.length / 180));
          const pts: string[] = [];
          for (let i = 0; i < s.values.length; i += step) {
            pts.push(`${toX(i, s.values.length).toFixed(1)},${toY(s.values[i]).toFixed(1)}`);
          }
          const last = s.values.length - 1;
          pts.push(`${toX(last, s.values.length).toFixed(1)},${toY(s.values[last]).toFixed(1)}`);
          return (
            <polyline
              key={s.name}
              fill="none"
              stroke={s.color}
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={pts.join(' ')}
            />
          );
        })}

        {yLabel && (
          <text x={11} y={padT + innerH / 2} transform={`rotate(-90 11 ${padT + innerH / 2})`} textAnchor="middle" fontSize="9" fill="#64748B">
            {yLabel}
          </text>
        )}
        {xLabel && (
          <text x={padL + innerW / 2} y={height - 6} textAnchor="middle" fontSize="9.5" fill="#94A3B8">
            {xLabel} (当前步数: {maxLen - 1})
          </text>
        )}
      </svg>
    </div>
  );
};
