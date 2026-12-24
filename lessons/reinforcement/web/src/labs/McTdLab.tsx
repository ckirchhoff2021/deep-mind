import React, { useEffect, useState } from 'react';
import { Play, Pause, RotateCcw, StepForward, FastForward } from 'lucide-react';
import { LabShell } from '../components/LabShell';
import { MiniChart } from '../components/MiniChart';

const TRUE_V = [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 0];
const STATE_LABELS = ['左终点(0)', 'A', 'B', 'C (起点)', 'D', 'E', '右终点(+1)'];

interface McTdState {
  pos: number;
  trajectory: number[];
  episodes: number;
  vMC: number[];
  vTD: number[];
  rmseMC: number[];
  rmseTD: number[];
  lastLog: string;
}

function calcRmse(v: number[]): number {
  let s = 0;
  for (let i = 1; i <= 5; i++) s += (v[i] - TRUE_V[i]) ** 2;
  return Math.sqrt(s / 5);
}

function initialMcTd(): McTdState {
  const initV = [0, 0.5, 0.5, 0.5, 0.5, 0.5, 0];
  const r0 = calcRmse(initV);
  return {
    pos: 3,
    trajectory: [3],
    episodes: 0,
    vMC: [...initV],
    vTD: [...initV],
    rmseMC: [r0],
    rmseTD: [r0],
    lastLog: '初始猜测：状态 A~E 价值均设为 0.50。点击「单步移动」看 TD 立即更新，而 MC 保持等待！',
  };
}

function stepTransition(prev: McTdState, alpha: number): McTdState {
  const vTD = [...prev.vTD];
  const vMC = [...prev.vMC];
  const s = prev.pos;
  const move = Math.random() < 0.5 ? -1 : 1;
  const ns = s + move;
  const done = ns === 0 || ns === 6;
  const reward = ns === 6 ? 1.0 : 0.0;

  // TD(0) 立即自举更新！
  const tdTarget = reward + (done ? 0 : vTD[ns]);
  const tdErr = tdTarget - vTD[s];
  vTD[s] += alpha * tdErr;

  const traj = [...prev.trajectory, ns];
  let log = `离开 ${STATE_LABELS[s]} → ${STATE_LABELS[ns]} (R=${reward})：TD(0) 立刻更新 V(${STATE_LABELS[s]})，δ=${tdErr >= 0 ? '+' : ''}${tdErr.toFixed(3)}；MC 等待回合结束...`;

  if (done) {
    // 回合结束：MC 一次性用真实回报 G = reward 回传更新首次访问状态
    const visited = new Set<number>();
    for (const st of prev.trajectory) {
      if (st >= 1 && st <= 5 && !visited.has(st)) {
        visited.add(st);
        vMC[st] += alpha * (reward - vMC[st]);
      }
    }
    log = `回合 #${prev.episodes + 1} 抵达${ns === 6 ? '右终点 (+1)' : '左终点 (0)'}！MC 用真实回报 G=${reward} 批量更新了本回合访问的 ${visited.size} 个状态。`;
    return {
      pos: 3,
      trajectory: [3],
      episodes: prev.episodes + 1,
      vMC,
      vTD,
      rmseMC: [...prev.rmseMC, calcRmse(vMC)],
      rmseTD: [...prev.rmseTD, calcRmse(vTD)],
      lastLog: log,
    };
  }

  return {
    ...prev,
    pos: ns,
    trajectory: traj,
    vTD,
    lastLog: log,
  };
}

function runEpisodes(prev: McTdState, alpha: number, count: number): McTdState {
  let st = prev;
  const targetEp = prev.episodes + count;
  while (st.episodes < targetEp) {
    st = stepTransition(st, alpha);
  }
  return st;
}

export const McTdLab: React.FC = () => {
  const [alpha, setAlpha] = useState(0.08);
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<McTdState>(() => initialMcTd());

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setState((p) => {
        if (p.episodes >= 150) {
          setRunning(false);
          return p;
        }
        return runEpisodes(p, alpha, 1);
      });
    }, 100);
    return () => window.clearInterval(id);
  }, [running, alpha]);

  return (
    <LabShell
      title="MC vs TD(0) 预测对比：5 状态随机游走"
      subtitle="单步观察“自举更新 (TD)”与“等回合结束回传 (MC)”的本质差异，实时对比两者与解析真值 [1/6..5/6] 的均方根误差。"
      toolbar={
        <>
          <button
            type="button"
            onClick={() => setState((p) => stepTransition(p, alpha))}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1 cursor-pointer"
          >
            <StepForward className="w-3.5 h-3.5" /> 单步移动
          </button>
          <button
            type="button"
            onClick={() => setState((p) => runEpisodes(p, alpha, 10))}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1 cursor-pointer"
          >
            <FastForward className="w-3.5 h-3.5" /> +10 回合
          </button>
          <button
            type="button"
            onClick={() => setRunning((r) => !r)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer ${
              running ? 'bg-amber-400 text-slate-950' : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {running ? '暂停' : '自动采样'}
          </button>
          <button
            type="button"
            onClick={() => {
              setRunning(false);
              setState(initialMcTd());
            }}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 重置
          </button>
        </>
      }
    >
      {/* 轨道可视化 */}
      <div className="mb-4 p-4 rounded-xl bg-slate-900/75 border border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="text-xs font-semibold text-slate-200">
            当前随机游走轨道（已完成 {state.episodes} 回合）
          </span>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span>学习率 α = <strong className="font-mono text-amber-300">{alpha.toFixed(2)}</strong></span>
            <input
              type="range"
              min={0.02}
              max={0.25}
              step={0.01}
              value={alpha}
              onChange={(e) => setAlpha(Number(e.target.value))}
              className="w-28 accent-amber-400"
            />
          </label>
        </div>

        <div className="grid grid-cols-7 gap-2 items-center">
          {STATE_LABELS.map((label, idx) => {
            const isCur = state.pos === idx;
            const isTerminal = idx === 0 || idx === 6;
            const inTraj = state.trajectory.includes(idx);
            return (
              <div
                key={idx}
                className={`rounded-xl p-2 text-center border-2 transition-all ${
                  isCur
                    ? 'border-amber-400 bg-amber-400/20 scale-105'
                    : isTerminal
                      ? idx === 6
                        ? 'border-emerald-500/60 bg-emerald-500/15'
                        : 'border-rose-500/50 bg-rose-500/15'
                      : inTraj
                        ? 'border-sky-500/60 bg-sky-500/10'
                        : 'border-slate-800 bg-slate-950/60'
                }`}
              >
                <div className="text-[11px] font-bold text-slate-200 truncate">{label}</div>
                {!isTerminal ? (
                  <div className="mt-1.5 space-y-0.5 text-[10px] font-mono">
                    <div className="text-emerald-300">真 {TRUE_V[idx].toFixed(2)}</div>
                    <div className="text-sky-300">TD {state.vTD[idx].toFixed(2)}</div>
                    <div className="text-amber-300">MC {state.vMC[idx].toFixed(2)}</div>
                  </div>
                ) : (
                  <div className="mt-2 font-mono text-xs text-slate-300">{idx === 6 ? 'R = +1' : 'R = 0'}</div>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-3 px-3 py-2 rounded-lg bg-slate-950/80 border border-slate-800 text-xs text-slate-300 font-mono">
          {state.lastLog}
        </div>
      </div>

      {/* 状态价值条形对比 + RMSE 曲线 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-slate-200">五状态估计值逼近真值情况</span>
            <div className="flex gap-3 text-[11px]">
              <span className="text-emerald-300">■ 真值</span>
              <span className="text-sky-400">■ TD(0)</span>
              <span className="text-amber-400">■ MC</span>
            </div>
          </div>
          <div className="grid grid-cols-5 gap-3 h-36 items-end px-2">
            {[1, 2, 3, 4, 5].map((idx) => (
              <div key={idx} className="flex flex-col items-center h-full justify-end">
                <div className="flex items-end gap-1 h-28 w-full justify-center">
                  <div className="w-3 bg-emerald-400/80 rounded-t" style={{ height: `${TRUE_V[idx] * 100}%` }} />
                  <div className="w-3 bg-sky-400 rounded-t transition-all" style={{ height: `${Math.max(2, Math.min(100, state.vTD[idx] * 100))}%` }} />
                  <div className="w-3 bg-amber-400 rounded-t transition-all" style={{ height: `${Math.max(2, Math.min(100, state.vMC[idx] * 100))}%` }} />
                </div>
                <span className="mt-1.5 text-xs font-mono font-bold text-slate-300">{STATE_LABELS[idx].charAt(0)}</span>
              </div>
            ))}
          </div>
        </div>

        <MiniChart
          title="均方根误差 RMSE 收敛曲线（越低越准 ↓）"
          xLabel="回合数"
          yMin={0}
          series={[
            { name: 'TD(0) 自举', color: '#38BDF8', values: state.rmseTD },
            { name: 'First-Visit MC', color: '#F59E0B', values: state.rmseMC },
          ]}
        />
      </div>
    </LabShell>
  );
};
