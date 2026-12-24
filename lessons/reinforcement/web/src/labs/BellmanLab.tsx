import React, { useMemo, useState } from 'react';
import { LabShell } from '../components/LabShell';

const ROWS = 4;
const COLS = 4;
const WALL = '1,1';
const GOAL = '0,3';
const TRAP = '1,3';
const DIRS: Array<{ dr: number; dc: number; name: string; arrow: string }> = [
  { dr: -1, dc: 0, name: '上', arrow: '↑' },
  { dr: 0, dc: 1, name: '右', arrow: '→' },
  { dr: 1, dc: 0, name: '下', arrow: '↓' },
  { dr: 0, dc: -1, name: '左', arrow: '←' },
];

interface Transition {
  nr: number;
  nc: number;
  prob: number;
  reward: number;
  done: boolean;
}

function getTransitions(r: number, c: number, action: number, slip: number): Transition[] {
  const key = `${r},${c}`;
  if (key === GOAL || key === TRAP || key === WALL) {
    return [{ nr: r, nc: c, prob: 1, reward: 0, done: true }];
  }
  const outcomes = [
    { a: action, p: 1 - slip },
    { a: (action + 3) % 4, p: slip / 2 },
    { a: (action + 1) % 4, p: slip / 2 },
  ];
  const merged = new Map<string, Transition>();
  for (const { a, p } of outcomes) {
    if (p <= 0) continue;
    let nr = r + DIRS[a].dr;
    let nc = c + DIRS[a].dc;
    if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || `${nr},${nc}` === WALL) {
      nr = r;
      nc = c;
    }
    const nk = `${nr},${nc}`;
    const reward = nk === GOAL ? 1.0 : nk === TRAP ? -1.0 : -0.04;
    const done = nk === GOAL || nk === TRAP;
    const prev = merged.get(nk);
    if (prev) prev.prob += p;
    else merged.set(nk, { nr, nc, prob: p, reward, done });
  }
  return Array.from(merged.values());
}

function solveValues(gamma: number, slip: number, optimal: boolean): number[][] {
  let V = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
  for (let iter = 0; iter < 150; iter++) {
    const next = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
    let delta = 0;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const k = `${r},${c}`;
        if (k === GOAL || k === TRAP || k === WALL) continue;
        const qs = DIRS.map((_, a) =>
          getTransitions(r, c, a, slip).reduce(
            (sum, t) => sum + t.prob * (t.reward + (t.done ? 0 : gamma * V[t.nr][t.nc])),
            0
          )
        );
        next[r][c] = optimal ? Math.max(...qs) : qs.reduce((s, v) => s + 0.25 * v, 0);
        delta = Math.max(delta, Math.abs(next[r][c] - V[r][c]));
      }
    }
    V = next;
    if (delta < 1e-7) break;
  }
  return V;
}

export const BellmanLab: React.FC = () => {
  const [gamma, setGamma] = useState(0.9);
  const [slip, setSlip] = useState(0.2);
  const [mode, setMode] = useState<'uniform' | 'optimal'>('optimal');
  const [selected, setSelected] = useState<[number, number]>([0, 2]);
  const [selectedAction, setSelectedAction] = useState<number>(1);

  const V = useMemo(() => solveValues(gamma, slip, mode === 'optimal'), [gamma, slip, mode]);

  const [sr, sc] = selected;
  const qValues = useMemo(
    () =>
      DIRS.map((_, a) =>
        getTransitions(sr, sc, a, slip).reduce(
          (sum, t) => sum + t.prob * (t.reward + (t.done ? 0 : gamma * V[t.nr][t.nc])),
          0
        )
      ),
    [sr, sc, slip, gamma, V]
  );

  const activeTransitions = useMemo(
    () => getTransitions(sr, sc, selectedAction, slip),
    [sr, sc, selectedAction, slip]
  );
  const transitionMap = useMemo(() => {
    const m = new Map<string, Transition>();
    for (const t of activeTransitions) m.set(`${t.nr},${t.nc}`, t);
    return m;
  }, [activeTransitions]);

  const bestAction = qValues.indexOf(Math.max(...qValues));

  return (
    <LabShell
      title="贝尔曼方程单步透视器（4×4 滑移网格 MDP）"
      subtitle="点击任意普通格子并选择动作，实时拆解状态价值 V(s) 与动作价值 Q(s, a) 之间精确的递归数值关系。"
      toolbar={
        <div className="flex rounded-lg overflow-hidden border border-slate-700 text-xs">
          <button
            type="button"
            onClick={() => setMode('uniform')}
            className={`px-3 py-1.5 cursor-pointer ${
              mode === 'uniform' ? 'bg-sky-500 text-slate-950 font-semibold' : 'bg-slate-800 text-slate-300'
            }`}
          >
            贝尔曼期望（均匀随机 π）
          </button>
          <button
            type="button"
            onClick={() => setMode('optimal')}
            className={`px-3 py-1.5 cursor-pointer ${
              mode === 'optimal' ? 'bg-amber-400 text-slate-950 font-semibold' : 'bg-slate-800 text-slate-300'
            }`}
          >
            贝尔曼最优（最优 π*）
          </button>
        </div>
      }
    >
      {/* 滑块区 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4 p-3 rounded-xl bg-slate-900/70 border border-slate-800">
        <label className="flex flex-col gap-1 text-xs">
          <span className="flex justify-between text-slate-300">
            <span>折扣因子 γ（越大越看重长远未来）</span>
            <span className="font-mono text-amber-300">{gamma.toFixed(2)}</span>
          </span>
          <input
            type="range"
            min={0.3}
            max={0.99}
            step={0.01}
            value={gamma}
            onChange={(e) => setGamma(Number(e.target.value))}
            className="accent-amber-400"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="flex justify-between text-slate-300">
            <span>环境随机滑移率 slip（测试转移概率 P(s&apos;|s,a)）</span>
            <span className="font-mono text-sky-300">{(slip * 100).toFixed(0)}%</span>
          </span>
          <input
            type="range"
            min={0}
            max={0.4}
            step={0.05}
            value={slip}
            onChange={(e) => setSlip(Number(e.target.value))}
            className="accent-sky-400"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* 左侧 4x4 网格 */}
        <div className="lg:col-span-6">
          <div className="grid grid-cols-4 gap-2">
            {Array.from({ length: ROWS }).map((_, r) =>
              Array.from({ length: COLS }).map((__, c) => {
                const key = `${r},${c}`;
                const isWall = key === WALL;
                const isGoal = key === GOAL;
                const isTrap = key === TRAP;
                const isSel = r === sr && c === sc;
                const trans = transitionMap.get(key);
                const val = V[r][c];

                const bg = isWall
                  ? 'bg-slate-800 border-slate-700 text-slate-500'
                  : isGoal
                    ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-300'
                    : isTrap
                      ? 'bg-rose-500/20 border-rose-400/70 text-rose-300'
                      : val >= 0
                        ? 'border-slate-700 text-white'
                        : 'border-slate-700 text-white';

                const heatStyle =
                  !isWall && !isGoal && !isTrap
                    ? {
                        backgroundColor:
                          val >= 0
                            ? `rgba(16, 185, 129, ${Math.min(0.45, Math.abs(val) * 0.5)})`
                            : `rgba(244, 63, 94, ${Math.min(0.45, Math.abs(val) * 0.5)})`,
                      }
                    : undefined;

                return (
                  <button
                    key={key}
                    type="button"
                    disabled={isWall || isGoal || isTrap}
                    onClick={() => setSelected([r, c])}
                    style={heatStyle}
                    className={`relative aspect-square rounded-xl border-2 p-2 flex flex-col items-center justify-center transition-all ${bg} ${
                      isSel
                        ? 'ring-2 ring-amber-400 border-amber-400 scale-[1.02]'
                        : trans
                          ? 'ring-2 ring-sky-400/80 border-sky-400'
                          : ''
                    } ${!isWall && !isGoal && !isTrap ? 'cursor-pointer hover:border-slate-500' : 'cursor-default'}`}
                  >
                    <span className="absolute top-1 left-1.5 text-[9.5px] font-mono text-slate-400">
                      ({r},{c})
                    </span>
                    {trans && (
                      <span className="absolute top-1 right-1.5 px-1 rounded bg-sky-500 text-slate-950 font-mono text-[9.5px] font-bold">
                        {(trans.prob * 100).toFixed(0)}%
                      </span>
                    )}
                    {isWall ? (
                      <span className="text-xs font-semibold">墙壁</span>
                    ) : isGoal ? (
                      <>
                        <span className="text-sm font-bold">终点</span>
                        <span className="font-mono text-xs">+1.00</span>
                      </>
                    ) : isTrap ? (
                      <>
                        <span className="text-sm font-bold">陷阱</span>
                        <span className="font-mono text-xs">-1.00</span>
                      </>
                    ) : (
                      <>
                        <span className="font-mono text-sm font-bold">{val.toFixed(3)}</span>
                        <span className="text-[10px] text-slate-300 mt-0.5">V(s)</span>
                      </>
                    )}
                  </button>
                );
              })
            )}
          </div>
          <p className="mt-2.5 text-[11px] text-slate-400">
            提示：琥珀色框为当前检视状态 <span className="font-mono text-amber-300">s=({sr},{sc})</span>，蓝色框与百分比为执行所选动作后可能到达的后继状态{' '}
            <span className="font-mono text-sky-300">s&apos;</span> 及其转移概率。
          </p>
        </div>

        {/* 右侧实时数值拆解 */}
        <div className="lg:col-span-6 space-y-3">
          <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3.5">
            <div className="text-xs font-semibold text-amber-300 mb-2">
              1. 检视状态 s = ({sr}, {sc}) 的四个动作价值 Q(s, a)
            </div>
            <div className="grid grid-cols-4 gap-2">
              {DIRS.map((d, a) => {
                const isBest = a === bestAction;
                const isPicked = a === selectedAction;
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setSelectedAction(a)}
                    className={`p-2 rounded-lg border text-center transition-all cursor-pointer ${
                      isPicked
                        ? 'bg-sky-500/20 border-sky-400 text-white'
                        : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="text-base leading-none">{d.arrow}</div>
                    <div className="text-[10px] text-slate-400 mt-1">{d.name}</div>
                    <div className={`font-mono text-xs font-bold mt-1 ${isBest ? 'text-emerald-300' : 'text-slate-200'}`}>
                      {qValues[a].toFixed(3)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3.5 text-xs space-y-2">
            <div className="font-semibold text-sky-300">
              2. 动作 a = {DIRS[selectedAction].arrow}({DIRS[selectedAction].name}) 的贝尔曼展开式
            </div>
            <div className="space-y-1.5 font-mono text-[11.5px]">
              {activeTransitions.map((t, idx) => {
                const nextV = t.done ? 0 : V[t.nr][t.nc];
                const contrib = t.prob * (t.reward + gamma * nextV);
                return (
                  <div
                    key={idx}
                    className="flex flex-wrap items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800"
                  >
                    <span className="text-sky-300">
                      P→({t.nr},{t.nc}) = {t.prob.toFixed(2)}
                    </span>
                    <span className="text-slate-300">
                      × [r={t.reward.toFixed(2)} + {gamma.toFixed(2)}×{nextV.toFixed(3)}]
                    </span>
                    <span className="text-amber-300 font-bold">= {contrib >= 0 ? '+' : ''}{contrib.toFixed(3)}</span>
                  </div>
                );
              })}
            </div>
            <div className="pt-2 border-t border-slate-800 flex items-center justify-between font-mono">
              <span className="text-slate-300">汇总得到 Q(s, {DIRS[selectedAction].arrow})</span>
              <span className="text-sm font-bold text-amber-300">{qValues[selectedAction].toFixed(3)}</span>
            </div>
          </div>

          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs">
            <div className="font-semibold text-emerald-300 mb-1">
              3. 由 Q(s, a) 合成状态价值 V(s)
            </div>
            {mode === 'optimal' ? (
              <p className="font-mono text-slate-200 leading-relaxed">
                V*(s) = max_a Q*(s, a) = Q*(s, {DIRS[bestAction].arrow}) ={' '}
                <span className="text-emerald-300 font-bold">{V[sr][sc].toFixed(3)}</span>
              </p>
            ) : (
              <p className="font-mono text-slate-200 leading-relaxed">
                V^π(s) = 0.25 × ({qValues.map((v) => v.toFixed(3)).join(' + ')}) ={' '}
                <span className="text-emerald-300 font-bold">{V[sr][sc].toFixed(3)}</span>
              </p>
            )}
          </div>
        </div>
      </div>
    </LabShell>
  );
};
