import React, { useEffect, useState } from 'react';
import { Play, Pause, RotateCcw, StepForward } from 'lucide-react';
import { LabShell } from '../components/LabShell';
import { MiniChart } from '../components/MiniChart';

const ROWS = 4;
const COLS = 4;
const DIRS = [
  { dr: -1, dc: 0, arrow: '↑' },
  { dr: 0, dc: 1, arrow: '→' },
  { dr: 1, dc: 0, arrow: '↓' },
  { dr: 0, dc: -1, arrow: '←' },
];

type CellType = 'empty' | 'wall' | 'goal' | 'trap';

function createDefaultGrid(): CellType[][] {
  const g: CellType[][] = Array.from({ length: ROWS }, () => Array(COLS).fill('empty'));
  g[1][1] = 'wall';
  g[0][3] = 'goal';
  g[1][3] = 'trap';
  return g;
}

function computeQ(grid: CellType[][], V: number[][], r: number, c: number, a: number, gamma: number, slip: number): number {
  const outcomes = [
    { act: a, p: 1 - slip },
    { act: (a + 3) % 4, p: slip / 2 },
    { act: (a + 1) % 4, p: slip / 2 },
  ];
  let sum = 0;
  for (const { act, p } of outcomes) {
    if (p <= 0) continue;
    let nr = r + DIRS[act].dr;
    let nc = c + DIRS[act].dc;
    if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || grid[nr][nc] === 'wall') {
      nr = r;
      nc = c;
    }
    const cell = grid[nr][nc];
    const rew = cell === 'goal' ? 1.0 : cell === 'trap' ? -1.0 : -0.04;
    const done = cell === 'goal' || cell === 'trap';
    sum += p * (rew + (done ? 0 : gamma * V[nr][nc]));
  }
  return sum;
}

export const DpGridLab: React.FC = () => {
  const [algo, setAlgo] = useState<'vi' | 'pi'>('vi');
  const [gamma, setGamma] = useState(0.9);
  const [slip, setSlip] = useState(0.2);
  const [grid, setGrid] = useState<CellType[][]>(() => createDefaultGrid());
  const [V, setV] = useState<number[][]>(() => Array.from({ length: ROWS }, () => Array(COLS).fill(0)));
  const [policy, setPolicy] = useState<number[][]>(() => Array.from({ length: ROWS }, () => Array(COLS).fill(1)));
  const [iter, setIter] = useState(0);
  const [deltaHistory, setDeltaHistory] = useState<number[]>([]);
  const [converged, setConverged] = useState(false);
  const [running, setRunning] = useState(false);

  const resetValues = (newGrid?: CellType[][]) => {
    setRunning(false);
    if (newGrid) setGrid(newGrid);
    setV(Array.from({ length: ROWS }, () => Array(COLS).fill(0)));
    setPolicy(Array.from({ length: ROWS }, () => Array(COLS).fill(1)));
    setIter(0);
    setDeltaHistory([]);
    setConverged(false);
  };

  const stepOnce = () => {
    if (algo === 'vi') {
      const nextV = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
      const nextP = policy.map((row) => [...row]);
      let maxDelta = 0;
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (grid[r][c] !== 'empty') continue;
          const qs = DIRS.map((_, a) => computeQ(grid, V, r, c, a, gamma, slip));
          const best = Math.max(...qs);
          nextV[r][c] = best;
          nextP[r][c] = qs.indexOf(best);
          maxDelta = Math.max(maxDelta, Math.abs(best - V[r][c]));
        }
      }
      setV(nextV);
      setPolicy(nextP);
      setIter((i) => i + 1);
      setDeltaHistory((h) => [...h, maxDelta]);
      if (maxDelta < 1e-4) {
        setConverged(true);
        setRunning(false);
      }
    } else {
      // 策略迭代：每次点击执行一轮完整策略评估 + 贪心策略改进
      let curV = V.map((row) => [...row]);
      for (let s = 0; s < 40; s++) {
        let d = 0;
        const nv = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
        for (let r = 0; r < ROWS; r++) {
          for (let c = 0; c < COLS; c++) {
            if (grid[r][c] !== 'empty') continue;
            nv[r][c] = computeQ(grid, curV, r, c, policy[r][c], gamma, slip);
            d = Math.max(d, Math.abs(nv[r][c] - curV[r][c]));
          }
        }
        curV = nv;
        if (d < 1e-6) break;
      }
      let maxDiff = 0;
      let stable = true;
      const nextP = policy.map((row) => [...row]);
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (grid[r][c] !== 'empty') continue;
          maxDiff = Math.max(maxDiff, Math.abs(curV[r][c] - V[r][c]));
          const qs = DIRS.map((_, a) => computeQ(grid, curV, r, c, a, gamma, slip));
          const bestA = qs.indexOf(Math.max(...qs));
          if (bestA !== policy[r][c]) stable = false;
          nextP[r][c] = bestA;
        }
      }
      setV(curV);
      setPolicy(nextP);
      setIter((i) => i + 1);
      setDeltaHistory((h) => [...h, maxDiff]);
      if (stable) {
        setConverged(true);
        setRunning(false);
      }
    }
  };

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(stepOnce, algo === 'pi' ? 500 : 180);
    return () => window.clearInterval(id);
  });

  const toggleWall = (r: number, c: number) => {
    if (grid[r][c] === 'goal' || grid[r][c] === 'trap') return;
    const next = grid.map((row) => [...row]);
    next[r][c] = next[r][c] === 'wall' ? 'empty' : 'wall';
    resetValues(next);
  };

  return (
    <LabShell
      title="动态规划实验台：价值迭代 vs 策略迭代"
      subtitle="单步执行观察价值热力图如何从终点逐步向全图传播，并点击任意空白格切换墙壁，实时观察最优策略箭头场重算。"
      toolbar={
        <>
          <div className="flex rounded-lg overflow-hidden border border-slate-700 text-xs">
            <button
              type="button"
              onClick={() => {
                setAlgo('vi');
                resetValues();
              }}
              className={`px-2.5 py-1.5 cursor-pointer ${
                algo === 'vi' ? 'bg-amber-400 text-slate-950 font-semibold' : 'bg-slate-800 text-slate-300'
              }`}
            >
              价值迭代 (VI)
            </button>
            <button
              type="button"
              onClick={() => {
                setAlgo('pi');
                resetValues();
              }}
              className={`px-2.5 py-1.5 cursor-pointer ${
                algo === 'pi' ? 'bg-sky-400 text-slate-950 font-semibold' : 'bg-slate-800 text-slate-300'
              }`}
            >
              策略迭代 (PI)
            </button>
          </div>
          <button
            type="button"
            onClick={stepOnce}
            disabled={converged}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-medium text-slate-200 flex items-center gap-1 cursor-pointer"
          >
            <StepForward className="w-3.5 h-3.5" /> 单步迭代
          </button>
          <button
            type="button"
            onClick={() => setRunning((r) => !r)}
            disabled={converged}
            className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-xs font-semibold text-slate-950 flex items-center gap-1 cursor-pointer"
          >
            {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {running ? '暂停' : '自动收敛'}
          </button>
          <button
            type="button"
            onClick={() => resetValues(createDefaultGrid())}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 重置
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4 p-3 rounded-xl bg-slate-900/70 border border-slate-800">
        <label className="flex flex-col gap-1 text-xs">
          <span className="flex justify-between text-slate-300">
            <span>折扣因子 γ</span>
            <span className="font-mono text-amber-300">{gamma.toFixed(2)}</span>
          </span>
          <input
            type="range"
            min={0.5}
            max={0.99}
            step={0.01}
            value={gamma}
            onChange={(e) => {
              setGamma(Number(e.target.value));
              resetValues();
            }}
            className="accent-amber-400"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="flex justify-between text-slate-300">
            <span>滑移概率 slip</span>
            <span className="font-mono text-sky-300">{(slip * 100).toFixed(0)}%</span>
          </span>
          <input
            type="range"
            min={0}
            max={0.4}
            step={0.05}
            value={slip}
            onChange={(e) => {
              setSlip(Number(e.target.value));
              resetValues();
            }}
            className="accent-sky-400"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-6">
          <div className="grid grid-cols-4 gap-2">
            {grid.map((row, r) =>
              row.map((cell, c) => {
                const v = V[r][c];
                const style =
                  cell === 'empty'
                    ? {
                        backgroundColor:
                          v >= 0
                            ? `rgba(16, 185, 129, ${Math.min(0.55, Math.abs(v) * 0.6)})`
                            : `rgba(244, 63, 94, ${Math.min(0.55, Math.abs(v) * 0.6)})`,
                      }
                    : undefined;
                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    onClick={() => toggleWall(r, c)}
                    style={style}
                    className={`aspect-square rounded-xl border-2 flex flex-col items-center justify-center transition-all ${
                      cell === 'wall'
                        ? 'bg-slate-800 border-slate-600 text-slate-400 cursor-pointer'
                        : cell === 'goal'
                          ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200 cursor-default'
                          : cell === 'trap'
                            ? 'bg-rose-500/25 border-rose-400 text-rose-200 cursor-default'
                            : 'border-slate-700 hover:border-amber-400/70 text-white cursor-pointer'
                    }`}
                  >
                    {cell === 'wall' ? (
                      <span className="text-xs font-semibold">墙壁</span>
                    ) : cell === 'goal' ? (
                      <span className="text-xs font-bold">★ +1.0</span>
                    ) : cell === 'trap' ? (
                      <span className="text-xs font-bold">✕ -1.0</span>
                    ) : (
                      <>
                        <span className="text-xl font-bold text-amber-300 leading-none">
                          {iter > 0 ? DIRS[policy[r][c]].arrow : '·'}
                        </span>
                        <span className="font-mono text-xs mt-1 text-slate-100">{v.toFixed(2)}</span>
                      </>
                    )}
                  </button>
                );
              })
            )}
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            提示：点击任意普通格或墙壁格可自由改造迷宫地形，观察障碍物如何改变最优绕行策略。
          </p>
        </div>

        <div className="lg:col-span-6 space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">{algo === 'vi' ? '扫描轮数' : '策略改进轮数'}</div>
              <div className="font-mono text-lg font-bold text-white mt-0.5">{iter}</div>
            </div>
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">最大残差 Δ</div>
              <div className="font-mono text-lg font-bold text-amber-300 mt-0.5">
                {deltaHistory.length ? deltaHistory[deltaHistory.length - 1].toFixed(4) : '—'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">状态</div>
              <div className={`text-sm font-bold mt-1.5 ${converged ? 'text-emerald-400' : 'text-sky-300'}`}>
                {converged ? '已收敛 ✓' : iter === 0 ? '待启动' : '迭代中'}
              </div>
            </div>
          </div>

          <MiniChart
            title="贝尔曼最大残差 max |V_{k+1} - V_k| 衰减曲线（压缩映射直观证明）"
            xLabel="迭代轮次 k"
            yMin={0}
            series={[{ name: '最大残差 Δ', color: '#38BDF8', values: [0, ...deltaHistory] }]}
          />
        </div>
      </div>
    </LabShell>
  );
};
