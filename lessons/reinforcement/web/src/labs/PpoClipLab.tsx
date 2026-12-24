import React, { useState } from 'react';
import { LabShell } from '../components/LabShell';

export const PpoClipLab: React.FC = () => {
  const [adv, setAdv] = useState(1.2);
  const [clipEps, setClipEps] = useState(0.2);
  const [ratio, setRatio] = useState(1.12);

  const rMin = 0.2;
  const rMax = 2.0;
  const width = 460;
  const height = 240;
  const padL = 46;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const yMin = -3.2;
  const yMax = 3.2;

  const toX = (r: number) => padL + ((r - rMin) / (rMax - rMin)) * innerW;
  const toY = (y: number) => padT + innerH - ((y - yMin) / (yMax - yMin)) * innerH;

  const samples = Array.from({ length: 91 }, (_, i) => rMin + (i / 90) * (rMax - rMin));

  const calcSurr = (r: number) => {
    const unclipped = r * adv;
    const clippedR = Math.max(1 - clipEps, Math.min(1 + clipEps, r));
    const clipped = clippedR * adv;
    const ppo = Math.min(unclipped, clipped);
    return { unclipped, clipped, ppo };
  };

  const unclippedPts = samples.map((r) => `${toX(r).toFixed(1)},${toY(calcSurr(r).unclipped).toFixed(1)}`).join(' ');
  const ppoPts = samples.map((r) => `${toX(r).toFixed(1)},${toY(calcSurr(r).ppo).toFixed(1)}`).join(' ');

  const cur = calcSurr(ratio);
  const isClipped =
    (adv > 0 && ratio > 1 + clipEps) || (adv < 0 && ratio < 1 - clipEps);
  const gradSign = isClipped ? 0 : adv;

  return (
    <LabShell
      title="PPO-Clip 截断代理目标函数几何交互台"
      subtitle="拖动优势 Â_t（切换正/负）、截断阈值 ε 和策略概率比 r_t(θ)，直观理解 PPO 如何在好动作与坏动作上分别设立“单侧安全护栏”。"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        {/* 左侧几何图 */}
        <div className="lg:col-span-7 rounded-xl bg-slate-950/90 border border-slate-800 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2 px-1">
            <span className="text-xs font-semibold text-slate-200">
              L^CLIP(θ) = min( r·Â, clip(r, 1-ε, 1+ε)·Â )
            </span>
            <div className="flex gap-3 text-[11px]">
              <span className="text-slate-400">--- 未截断 r·Â</span>
              <span className="text-amber-400 font-semibold">━━ PPO 实际目标</span>
            </div>
          </div>

          <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto block">
            {/* 安全信任域阴影 [1-eps, 1+eps] */}
            <rect
              x={toX(1 - clipEps)}
              y={padT}
              width={toX(1 + clipEps) - toX(1 - clipEps)}
              height={innerH}
              fill="rgba(56, 189, 248, 0.11)"
            />
            <line x1={toX(1 - clipEps)} y1={padT} x2={toX(1 - clipEps)} y2={height - padB} stroke="#38BDF8" strokeDasharray="3 3" strokeOpacity="0.6" />
            <line x1={toX(1 + clipEps)} y1={padT} x2={toX(1 + clipEps)} y2={height - padB} stroke="#38BDF8" strokeDasharray="3 3" strokeOpacity="0.6" />
            <line x1={toX(1.0)} y1={padT} x2={toX(1.0)} y2={height - padB} stroke="#475569" strokeDasharray="2 3" />

            {/* Y=0 轴线 */}
            <line x1={padL} y1={toY(0)} x2={width - padR} y2={toY(0)} stroke="#334155" />
            {/* 坐标框 */}
            <line x1={padL} y1={padT} x2={padL} y2={height - padB} stroke="#475569" />
            <line x1={padL} y1={height - padB} x2={width - padR} y2={height - padB} stroke="#475569" />

            {/* 未截断直线 */}
            <polyline fill="none" stroke="#64748B" strokeWidth="1.8" strokeDasharray="5 4" points={unclippedPts} />
            {/* PPO 截断折线 */}
            <polyline fill="none" stroke={adv >= 0 ? '#34D399' : '#F59E0B'} strokeWidth="3.2" strokeLinejoin="round" points={ppoPts} />

            {/* 当前 r_t 点标注 */}
            <line x1={toX(ratio)} y1={toY(cur.ppo)} x2={toX(ratio)} y2={height - padB} stroke="#F43F5E" strokeDasharray="2 2" />
            <circle cx={toX(ratio)} cy={toY(cur.ppo)} r="6" fill={isClipped ? '#F43F5E' : '#38BDF8'} stroke="#0F172A" strokeWidth="2" />

            {/* X 轴关键刻度 */}
            <text x={toX(1 - clipEps)} y={height - 16} textAnchor="middle" fontSize="10" fill="#7DD3FC" fontFamily="monospace">
              1-ε ({(1 - clipEps).toFixed(2)})
            </text>
            <text x={toX(1.0)} y={height - 5} textAnchor="middle" fontSize="10" fill="#94A3B8" fontFamily="monospace">
              r=1.0
            </text>
            <text x={toX(1 + clipEps)} y={height - 16} textAnchor="middle" fontSize="10" fill="#7DD3FC" fontFamily="monospace">
              1+ε ({(1 + clipEps).toFixed(2)})
            </text>
            <text x={padL - 8} y={toY(0) + 3} textAnchor="end" fontSize="10" fill="#94A3B8" fontFamily="monospace">
              0
            </text>
            <text x={padL - 8} y={toY(2.5) + 3} textAnchor="end" fontSize="10" fill="#94A3B8" fontFamily="monospace">
              +2.5
            </text>
            <text x={padL - 8} y={toY(-2.5) + 3} textAnchor="end" fontSize="10" fill="#94A3B8" fontFamily="monospace">
              -2.5
            </text>
          </svg>
        </div>

        {/* 右侧滑块与状态解读 */}
        <div className="lg:col-span-5 space-y-3">
          <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3.5">
            <label className="flex flex-col gap-1 text-xs">
              <span className="flex justify-between text-slate-300">
                <span>优势估计 Â_t（正=好动作，负=坏动作）</span>
                <span className={`font-mono font-bold ${adv >= 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {adv >= 0 ? '+' : ''}{adv.toFixed(2)}
                </span>
              </span>
              <input
                type="range"
                min={-1.6}
                max={1.6}
                step={0.1}
                value={adv}
                onChange={(e) => setAdv(Number(e.target.value))}
                className="accent-emerald-400"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="flex justify-between text-slate-300">
                <span>概率比率 r_t(θ) = π_θ / π_old</span>
                <span className="font-mono font-bold text-sky-300">{ratio.toFixed(2)}</span>
              </span>
              <input
                type="range"
                min={0.3}
                max={1.9}
                step={0.02}
                value={ratio}
                onChange={(e) => setRatio(Number(e.target.value))}
                className="accent-sky-400"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="flex justify-between text-slate-300">
                <span>截断半径 ε（论文默认 0.2）</span>
                <span className="font-mono font-bold text-violet-300">{clipEps.toFixed(2)}</span>
              </span>
              <input
                type="range"
                min={0.05}
                max={0.4}
                step={0.05}
                value={clipEps}
                onChange={(e) => setClipEps(Number(e.target.value))}
                className="accent-violet-400"
              />
            </label>
          </div>

          {/* 实时梯度状态诊断卡 */}
          <div
            className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
              isClipped
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-100'
                : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-100'
            }`}
          >
            <div className="flex items-center justify-between font-bold">
              <span>{isClipped ? '⛔ 触发安全截断：梯度归零！' : '✅ 处于安全区间：允许梯度更新'}</span>
              <span className="font-mono">∂L/∂r = {gradSign.toFixed(2)}</span>
            </div>
            <p className="text-[11.5px] leading-relaxed opacity-90">
              {isClipped
                ? adv > 0
                  ? `好动作 (Â>0) 的概率已经被放大到旧策略的 ${ratio.toFixed(2)} 倍（超过 1+ε=${(1 + clipEps).toFixed(2)}），目标曲线变平，梯度自动归零，防止一步迈太大毁掉策略！`
                  : `坏动作 (Â<0) 的概率已被压低到旧策略的 ${ratio.toFixed(2)} 倍（低于 1-ε=${(1 - clipEps).toFixed(2)}），目标曲线变平，阻止过度惩罚导致策略坍塌！`
                : adv > 0
                  ? `当前动作优于平均水平 (Â>0)，正梯度会继续安全地提高 π_θ(a|s)，直至比率触及上限 1+ε=${(1 + clipEps).toFixed(2)}。`
                  : adv < 0
                    ? `当前动作劣于平均水平 (Â<0)，负梯度会压低 π_θ(a|s)，注意如果 r > 1+ε（改反了方向），PPO 不会截断，反而会用完整大梯度把它迅速拉回！`
                    : '优势为 0，不产生策略更新。'}
            </p>
          </div>
        </div>
      </div>
    </LabShell>
  );
};
