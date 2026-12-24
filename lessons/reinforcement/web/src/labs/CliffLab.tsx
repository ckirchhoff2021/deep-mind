import React, { useEffect, useMemo, useState } from 'react';
import { Play, Pause, RotateCcw, FastForward } from 'lucide-react';
import { LabShell } from '../components/LabShell';
import { MiniChart } from '../components/MiniChart';

const ROWS = 4;
const COLS = 12;
const DIRS = [
  { dr: -1, dc: 0, arrow: '↑', name: '上' },
  { dr: 0, dc: 1, arrow: '→', name: '右' },
  { dr: 1, dc: 0, arrow: '↓', name: '下' },
  { dr: 0, dc: -1, arrow: '←', name: '左' },
];

const isCliff = (r: number, c: number) => r === 3 && c >= 1 && c <= 10;
const isStart = (r: number, c: number) => r === 3 && c === 0;
const isGoal = (r: number, c: number) => r === 3 && c === 11;
const toS = (r: number, c: number) => r * COLS + c;

function envStep(s: number, a: number): [number, number, boolean] {
  const r = Math.floor(s / COLS);
  const c = s % COLS;
  const nr = Math.min(ROWS - 1, Math.max(0, r + DIRS[a].dr));
  const nc = Math.min(COLS - 1, Math.max(0, c + DIRS[a].dc));
  if (isCliff(nr, nc)) return [toS(3, 0), -100, false];
  return [toS(nr, nc), -1, isGoal(nr, nc)];
}

function epsGreedy(qRow: number[], eps: number): number {
  if (Math.random() < eps) return Math.floor(Math.random() * 4);
  const maxV = Math.max(...qRow);
  const best: number[] = [];
  qRow.forEach((v, i) => {
    if (Math.abs(v - maxV) < 1e-9) best.push(i);
  });
  return best[Math.floor(Math.random() * best.length)];
}

function greedyPath(Q: number[][]): Set<number> {
  let s = toS(3, 0);
  const path = new Set<number>([s]);
  for (let i = 0; i < 40; i++) {
    const row = Q[s];
    const bestA = row.indexOf(Math.max(...row));
    const [ns, , done] = envStep(s, bestA);
    if (path.has(ns) && !done) break;
    path.add(ns);
    s = ns;
    if (done) break;
  }
  return path;
}

interface CliffState {
  episodes: number;
  qSarsa: number[][];
  qQL: number[][];
  retSarsa: number[];
  retQL: number[];
}

function initCliff(): CliffState {
  const zeros = () => Array.from({ length: ROWS * COLS }, () => [0, 0, 0, 0]);
  return { episodes: 0, qSarsa: zeros(), qQL: zeros(), retSarsa: [], retQL: [] };
}

function trainBatch(prev: CliffState, eps: number, alpha: number, count: number): CliffState {
  const qSarsa = prev.qSarsa.map((r) => [...r]);
  const qQL = prev.qQL.map((r) => [...r]);
  const retSarsa = [...prev.retSarsa];
  const retQL = [...prev.retQL];

  for (let ep = 0; ep < count; ep++) {
    // 1. SARSA (On-Policy)
    let s = toS(3, 0);
    let a = epsGreedy(qSarsa[s], eps);
    let sumR = 0;
    for (let step = 0; step < 300; step++) {
      const [ns, r, done] = envStep(s, a);
      const na = epsGreedy(qSarsa[ns], eps);
      const target = r + (done ? 0 : qSarsa[ns][na]);
      qSarsa[s][a] += alpha * (target - qSarsa[s][a]);
      s = ns;
      a = na;
      sumR += r;
      if (done) break;
    }
    retSarsa.push(Math.max(-150, sumR));

    // 2. Q-Learning (Off-Policy)
    s = toS(3, 0);
    sumR = 0;
    for (let step = 0; step < 300; step++) {
      const act = epsGreedy(qQL[s], eps);
      const [ns, r, done] = envStep(s, act);
      const target = r + (done ? 0 : Math.max(...qQL[ns]));
      qQL[s][act] += alpha * (target - qQL[s][act]);
      s = ns;
      sumR += r;
      if (done) break;
    }
    retQL.push(Math.max(-150, sumR));
  }

  return { episodes: prev.episodes + count, qSarsa, qQL, retSarsa, retQL };
}

function movingAvg(arr: number[], win = 15): number[] {
  return arr.map((_, i) => {
    const start = Math.max(0, i - win + 1);
    const slice = arr.slice(start, i + 1);
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  });
}

export const CliffLab: React.FC = () => {
  const [eps, setEps] = useState(0.1);
  const [alpha, setAlpha] = useState(0.5);
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<CliffState>(() => initCliff());
  const [hoverCell, setHoverCell] = useState<number>(toS(2, 1));

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setState((p) => {
        if (p.episodes >= 500) {
          setRunning(false);
          return p;
        }
        return trainBatch(p, eps, alpha, 10);
      });
    }, 90);
    return () => window.clearInterval(id);
  }, [running, eps, alpha]);

  const sarsaPath = useMemo(() => greedyPath(state.qSarsa), [state.qSarsa]);
  const qlPath = useMemo(() => greedyPath(state.qQL), [state.qQL]);
  const smoothSarsa = useMemo(() => movingAvg(state.retSarsa), [state.retSarsa]);
  const smoothQL = useMemo(() => movingAvg(state.retQL), [state.retQL]);

  const renderGrid = (title: string, badgeColor: string, Q: number[][], path: Set<number>) => (
    <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-bold text-white flex items-center gap-2">
          <span className={`w-2.5 h-2.5 rounded-full ${badgeColor}`} />
          {title}
        </span>
        <span className="text-[11px] font-mono text-slate-400">
          贪心路径长度: {state.episodes > 0 ? path.size - 1 : '—'} 步
        </span>
      </div>
      <div className="grid grid-cols-12 gap-1">
        {Array.from({ length: ROWS }).map((_, r) =>
          Array.from({ length: COLS }).map((__, c) => {
            const s = toS(r, c);
            const cliff = isCliff(r, c);
            const start = isStart(r, c);
            const goal = isGoal(r, c);
            const onPath = state.episodes > 0 && path.has(s);
            const bestA = Q[s].indexOf(Math.max(...Q[s]));
            const isHover = hoverCell === s;

            return (
              <div
                key={s}
                onMouseEnter={() => !cliff && !goal && setHoverCell(s)}
                className={`aspect-square rounded-md flex items-center justify-center text-xs font-bold border transition-all select-none ${
                  cliff
                    ? 'bg-rose-950/90 border-rose-500/40 text-rose-400'
                    : start
                      ? 'bg-sky-500/30 border-sky-400 text-sky-200'
                      : goal
                        ? 'bg-emerald-500/30 border-emerald-400 text-emerald-200'
                        : onPath
                          ? 'bg-amber-400/25 border-amber-400 text-amber-200'
                          : 'bg-slate-950/70 border-slate-800 text-slate-500'
                } ${isHover ? 'ring-2 ring-white' : ''}`}
              >
                {cliff ? '×' : start ? 'S' : goal ? 'G' : state.episodes > 0 ? DIRS[bestA].arrow : '·'}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  const hr = Math.floor(hoverCell / COLS);
  const hc = hoverCell % COLS;

  return (
    <LabShell
      title="悬崖漫步同屏对抗：SARSA (On-Policy) vs Q-Learning (Off-Policy)"
      subtitle="并行训练两个算法，亲眼见证为何 SARSA 学会远离悬崖走上方安全道，而 Q-Learning 贴崖边走最短路却在训练期频繁失足。"
      toolbar={
        <>
          <button
            type="button"
            onClick={() => setState((p) => trainBatch(p, eps, alpha, 25))}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1 cursor-pointer"
          >
            <FastForward className="w-3.5 h-3.5" /> +25 回合
          </button>
          <button
            type="button"
            onClick={() => setRunning((r) => !r)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer ${
              running ? 'bg-amber-400 text-slate-950' : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {running ? '暂停' : '自动训练'}
          </button>
          <button
            type="button"
            onClick={() => {
              setRunning(false);
              setState(initCliff());
            }}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 重置
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4 p-3 rounded-xl bg-slate-900/70 border border-slate-800">
        <label className="flex flex-col gap-1 text-xs">
          <span className="flex justify-between text-slate-300">
            <span>探索率 ε（越大越容易失足掉崖）</span>
            <span className="font-mono text-amber-300">{eps.toFixed(2)}</span>
          </span>
          <input
            type="range"
            min={0.02}
            max={0.25}
            step={0.01}
            value={eps}
            onChange={(e) => setEps(Number(e.target.value))}
            className="accent-amber-400"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="flex justify-between text-slate-300">
            <span>学习率 α</span>
            <span className="font-mono text-sky-300">{alpha.toFixed(2)}</span>
          </span>
          <input
            type="range"
            min={0.1}
            max={0.8}
            step={0.05}
            value={alpha}
            onChange={(e) => setAlpha(Number(e.target.value))}
            className="accent-sky-400"
          />
        </label>
        <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800 text-xs">
          <span className="text-slate-400">已训练回合数</span>
          <span className="font-mono text-base font-bold text-white">{state.episodes}</span>
        </div>
      </div>

      <div className="space-y-3 mb-4">
        {renderGrid('SARSA（同策略：绕开悬崖的安全保守路线）', 'bg-sky-400', state.qSarsa, sarsaPath)}
        {renderGrid('Q-Learning（异策略：紧贴悬崖的最短激进路线）', 'bg-amber-400', state.qQL, qlPath)}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-7">
          <MiniChart
            title="在线训练回报曲线（15 回合滑动平均，越高越好 ↑）"
            xLabel="回合数"
            yMin={-120}
            yMax={-10}
            series={[
              { name: 'SARSA (在线更稳)', color: '#38BDF8', values: smoothSarsa },
              { name: 'Q-Learning (偶尔掉崖)', color: '#F59E0B', values: smoothQL },
            ]}
          />
        </div>

        {/* 悬浮 Q 表透视 */}
        <div className="lg:col-span-5 rounded-xl bg-slate-900/75 border border-slate-800 p-3.5 text-xs">
          <div className="font-semibold text-slate-200 mb-2">
            悬浮格子 Q(s, a) 透视：位置 ({hr}, {hc})
          </div>
          <p className="text-[11px] text-slate-400 mb-3">将鼠标移到上方任意格子，对比两套 Q 表对四个方向的估值差异：</p>
          <div className="grid grid-cols-2 gap-2.5">
            {[
              { name: 'SARSA', q: state.qSarsa[hoverCell], color: 'text-sky-300' },
              { name: 'Q-Learning', q: state.qQL[hoverCell], color: 'text-amber-300' },
            ].map((item) => {
              const best = Math.max(...item.q);
              return (
                <div key={item.name} className="rounded-lg bg-slate-950/70 border border-slate-800 p-2.5 space-y-1">
                  <div className={`font-bold ${item.color} mb-1.5`}>{item.name}</div>
                  {DIRS.map((d, idx) => (
                    <div key={idx} className="flex justify-between font-mono text-[11px]">
                      <span className="text-slate-400">
                        {d.arrow} {d.name}
                      </span>
                      <span className={Math.abs(item.q[idx] - best) < 1e-6 && state.episodes > 0 ? 'text-emerald-300 font-bold' : 'text-slate-300'}>
                        {item.q[idx].toFixed(1)}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </LabShell>
  );
};
