import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, StepForward, FastForward, Eye, EyeOff } from 'lucide-react';
import { LabShell } from '../components/LabShell';
import { MiniChart } from '../components/MiniChart';

interface ArmStats {
  counts: number[];
  qEst: number[];
  alpha?: number[];
  beta?: number[];
  cumRegret: number;
  regretHistory: number[];
  optHistory: number[];
  optHits: number;
}

interface BanditState {
  probs: number[];
  bestArm: number;
  step: number;
  lastArm: Record<string, number>;
  lastReward: Record<string, number>;
  agents: Record<'greedy' | 'eps' | 'ucb' | 'ts', ArmStats>;
}

// Box-Muller / Marsaglia-Tsang Gamma sampler for exact Beta(a, b) in JS
function sampleGamma(shape: number): number {
  if (shape < 1) {
    return sampleGamma(shape + 1) * Math.pow(Math.random(), 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x = 0;
    let v = 0;
    do {
      const u1 = Math.max(1e-12, Math.random());
      const u2 = Math.random();
      x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = Math.random();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

function sampleBeta(a: number, b: number): number {
  const ga = sampleGamma(a);
  const gb = sampleGamma(b);
  return ga / (ga + gb);
}

const DEFAULT_PROBS = [0.18, 0.32, 0.52, 0.78, 0.44, 0.64];

function makeInitialState(probs: number[]): BanditState {
  const k = probs.length;
  let bestArm = 0;
  for (let i = 1; i < k; i++) if (probs[i] > probs[bestArm]) bestArm = i;

  const mk = (withBeta = false): ArmStats => ({
    counts: Array(k).fill(0),
    qEst: Array(k).fill(0),
    ...(withBeta ? { alpha: Array(k).fill(1), beta: Array(k).fill(1) } : {}),
    cumRegret: 0,
    regretHistory: [0],
    optHistory: [0],
    optHits: 0,
  });

  return {
    probs,
    bestArm,
    step: 0,
    lastArm: { greedy: -1, eps: -1, ucb: -1, ts: -1 },
    lastReward: { greedy: 0, eps: 0, ucb: 0, ts: 0 },
    agents: {
      greedy: mk(),
      eps: mk(),
      ucb: mk(),
      ts: mk(true),
    },
  };
}

function stepBandit(prev: BanditState, epsilon: number, ucbC: number, nSteps: number): BanditState {
  const probs = prev.probs;
  const k = probs.length;
  const bestP = probs[prev.bestArm];

  const cloneStats = (s: ArmStats): ArmStats => ({
    counts: [...s.counts],
    qEst: [...s.qEst],
    alpha: s.alpha ? [...s.alpha] : undefined,
    beta: s.beta ? [...s.beta] : undefined,
    cumRegret: s.cumRegret,
    regretHistory: [...s.regretHistory],
    optHistory: [...s.optHistory],
    optHits: s.optHits,
  });

  const agents = {
    greedy: cloneStats(prev.agents.greedy),
    eps: cloneStats(prev.agents.eps),
    ucb: cloneStats(prev.agents.ucb),
    ts: cloneStats(prev.agents.ts),
  };
  let step = prev.step;
  const lastArm = { ...prev.lastArm };
  const lastReward = { ...prev.lastReward };

  const argmaxRand = (arr: number[]) => {
    let maxV = -Infinity;
    for (const v of arr) if (v > maxV) maxV = v;
    const ties: number[] = [];
    for (let i = 0; i < arr.length; i++) if (Math.abs(arr[i] - maxV) < 1e-12) ties.push(i);
    return ties[Math.floor(Math.random() * ties.length)];
  };

  for (let s = 0; s < nSteps; s++) {
    step += 1;
    // 1. Greedy
    const aGreedy = argmaxRand(agents.greedy.qEst);
    // 2. eps-Greedy
    const aEps = Math.random() < epsilon ? Math.floor(Math.random() * k) : argmaxRand(agents.eps.qEst);
    // 3. UCB1
    let aUcb = agents.ucb.counts.findIndex((c) => c === 0);
    if (aUcb === -1) {
      const scores = agents.ucb.qEst.map(
        (q, i) => q + ucbC * Math.sqrt(Math.log(Math.max(2, step)) / agents.ucb.counts[i])
      );
      aUcb = argmaxRand(scores);
    }
    // 4. Thompson Sampling
    const tsSamples = agents.ts.alpha!.map((al, i) => sampleBeta(al, agents.ts.beta![i]));
    const aTs = argmaxRand(tsSamples);

    const picks: Array<['greedy' | 'eps' | 'ucb' | 'ts', number]> = [
      ['greedy', aGreedy],
      ['eps', aEps],
      ['ucb', aUcb],
      ['ts', aTs],
    ];

    for (const [key, arm] of picks) {
      const ag = agents[key];
      const reward = Math.random() < probs[arm] ? 1 : 0;
      ag.counts[arm] += 1;
      ag.qEst[arm] += (reward - ag.qEst[arm]) / ag.counts[arm];
      if (key === 'ts') {
        if (reward > 0.5) ag.alpha![arm] += 1;
        else ag.beta![arm] += 1;
      }
      ag.cumRegret += bestP - probs[arm];
      if (arm === prev.bestArm) ag.optHits += 1;
      ag.regretHistory.push(ag.cumRegret);
      ag.optHistory.push((ag.optHits / step) * 100);
      lastArm[key] = arm;
      lastReward[key] = reward;
    }
  }

  return { probs, bestArm: prev.bestArm, step, lastArm, lastReward, agents };
}

export const BanditLab: React.FC = () => {
  const [epsilon, setEpsilon] = useState(0.1);
  const [ucbC, setUcbC] = useState(1.0);
  const [showTruth, setShowTruth] = useState(true);
  const [focusAgent, setFocusAgent] = useState<'ucb' | 'ts' | 'eps' | 'greedy'>('ucb');
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<BanditState>(() => makeInitialState(DEFAULT_PROBS));

  const paramsRef = useRef({ epsilon, ucbC });
  paramsRef.current = { epsilon, ucbC };

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setState((prev) => {
        if (prev.step >= 600) {
          setRunning(false);
          return prev;
        }
        return stepBandit(prev, paramsRef.current.epsilon, paramsRef.current.ucbC, 4);
      });
    }, 60);
    return () => window.clearInterval(id);
  }, [running]);

  const randomizeArms = () => {
    setRunning(false);
    const probs = Array.from({ length: 6 }, () => Number((0.12 + Math.random() * 0.78).toFixed(2)));
    setState(makeInitialState(probs));
  };

  const reset = () => {
    setRunning(false);
    setState(makeInitialState(state.probs));
  };

  const focus = state.agents[focusAgent];

  return (
    <LabShell
      title="多臂老虎机：探索与利用实时竞技场"
      subtitle="同时运行纯贪心、ε-Greedy、UCB1 与 Thompson Sampling，观察不同策略如何平衡“试错探索”与“收割利用”。"
      toolbar={
        <>
          <button
            type="button"
            onClick={() => setState((p) => stepBandit(p, epsilon, ucbC, 1))}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <StepForward className="w-3.5 h-3.5" /> 单步 +1
          </button>
          <button
            type="button"
            onClick={() => setState((p) => stepBandit(p, epsilon, ucbC, 25))}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <FastForward className="w-3.5 h-3.5" /> +25 步
          </button>
          <button
            type="button"
            onClick={() => setRunning((r) => !r)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              running ? 'bg-amber-500 text-slate-950' : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {running ? '暂停' : '自动运行'}
          </button>
          <button
            type="button"
            onClick={reset}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 重置
          </button>
        </>
      }
    >
      {/* 超参数控制条 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4 p-3 rounded-xl bg-slate-900/70 border border-slate-800">
        <label className="flex flex-col gap-1 text-xs">
          <span className="flex justify-between text-slate-300">
            <span>ε-Greedy 探索率 ε</span>
            <span className="font-mono text-amber-300">{epsilon.toFixed(2)}</span>
          </span>
          <input
            type="range"
            min={0.02}
            max={0.4}
            step={0.02}
            value={epsilon}
            onChange={(e) => setEpsilon(Number(e.target.value))}
            className="accent-amber-400"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="flex justify-between text-slate-300">
            <span>UCB1 乐观探索系数 c</span>
            <span className="font-mono text-sky-300">{ucbC.toFixed(1)}</span>
          </span>
          <input
            type="range"
            min={0.2}
            max={2.4}
            step={0.1}
            value={ucbC}
            onChange={(e) => setUcbC(Number(e.target.value))}
            className="accent-sky-400"
          />
        </label>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowTruth((v) => !v)}
            className="flex-1 py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {showTruth ? <Eye className="w-3.5 h-3.5 text-emerald-400" /> : <EyeOff className="w-3.5 h-3.5" />}
            {showTruth ? '隐藏真实概率' : '揭晓真实概率'}
          </button>
          <button
            type="button"
            onClick={randomizeArms}
            className="py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
          >
            随机换新臂
          </button>
        </div>
      </div>

      {/* 各臂估计柱状对比 */}
      <div className="mb-4 p-3.5 rounded-xl bg-slate-900/75 border border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="text-xs font-semibold text-slate-200">
            单策略视角：各臂估计值 Q(a) vs 真实中奖率（第 {state.step} 步）
          </span>
          <div className="flex gap-1.5">
            {(
              [
                ['greedy', '纯贪心'],
                ['eps', 'ε-Greedy'],
                ['ucb', 'UCB1'],
                ['ts', 'Thompson'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFocusAgent(k)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                  focusAgent === k
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
          {state.probs.map((p, idx) => {
            const q = focus.qEst[idx];
            const n = focus.counts[idx];
            const isBest = idx === state.bestArm;
            const isLast = state.lastArm[focusAgent] === idx;
            const bonus =
              focusAgent === 'ucb' && n > 0
                ? ucbC * Math.sqrt(Math.log(Math.max(2, state.step)) / n)
                : 0;
            return (
              <div
                key={idx}
                className={`rounded-xl p-2.5 border transition-all ${
                  isLast
                    ? 'border-amber-400 bg-amber-400/10'
                    : 'border-slate-800 bg-slate-950/60'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] mb-2">
                  <span className="font-mono font-bold text-slate-200">臂 #{idx + 1}</span>
                  {showTruth && isBest && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold">
                      最优
                    </span>
                  )}
                </div>

                {/* 垂直条形图 */}
                <div className="relative h-24 w-full bg-slate-900 rounded-lg overflow-hidden border border-slate-800 flex items-end justify-center gap-1.5 px-2 pb-1">
                  {showTruth && (
                    <div
                      className="w-3.5 rounded-t bg-emerald-500/45 border border-emerald-400/60 transition-all"
                      style={{ height: `${Math.round(p * 100)}%` }}
                      title={`真实中奖率: ${p.toFixed(2)}`}
                    />
                  )}
                  <div className="w-3.5 flex flex-col justify-end h-full">
                    {bonus > 0 && (
                      <div
                        className="w-full bg-sky-400/35 border-t border-x border-sky-300/70 rounded-t transition-all"
                        style={{ height: `${Math.min(100 - q * 100, Math.round(bonus * 100))}%` }}
                        title={`UCB 置信上界加成: +${bonus.toFixed(2)}`}
                      />
                    )}
                    <div
                      className="w-full bg-amber-400 rounded-t transition-all"
                      style={{ height: `${Math.round(q * 100)}%` }}
                      title={`估计值 Q(a): ${q.toFixed(2)}`}
                    />
                  </div>
                </div>

                <div className="mt-2 space-y-0.5 text-[10.5px] font-mono text-slate-400">
                  <div className="flex justify-between">
                    <span>Q(a)</span>
                    <span className="text-amber-300">{q.toFixed(2)}</span>
                  </div>
                  {showTruth && (
                    <div className="flex justify-between">
                      <span>真实 p</span>
                      <span className="text-emerald-300">{p.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>拉动 N</span>
                    <span className="text-slate-200">{n}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-4 text-[11px] text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/50 border border-emerald-400" />
            真实期望奖励 p*
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-amber-400" />
            当前均值估计 Q(a)
          </span>
          {focusAgent === 'ucb' && (
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-400/40 border border-sky-300" />
              UCB 置信上界探索加成 c·√(ln t / N)
            </span>
          )}
        </div>
      </div>

      {/* 实时折线图 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <MiniChart
          title="累积遗憾 Cumulative Regret（越低越好 ↓）"
          xLabel="步数 t"
          series={[
            { name: '纯贪心', color: '#F43F5E', values: state.agents.greedy.regretHistory },
            { name: 'ε-Greedy', color: '#F59E0B', values: state.agents.eps.regretHistory },
            { name: 'UCB1', color: '#38BDF8', values: state.agents.ucb.regretHistory },
            { name: 'Thompson', color: '#34D399', values: state.agents.ts.regretHistory },
          ]}
        />
        <MiniChart
          title="最优臂命中率 %（越高越好 ↑）"
          xLabel="步数 t"
          yMin={0}
          yMax={100}
          series={[
            { name: '纯贪心', color: '#F43F5E', values: state.agents.greedy.optHistory },
            { name: 'ε-Greedy', color: '#F59E0B', values: state.agents.eps.optHistory },
            { name: 'UCB1', color: '#38BDF8', values: state.agents.ucb.optHistory },
            { name: 'Thompson', color: '#34D399', values: state.agents.ts.optHistory },
          ]}
        />
      </div>
    </LabShell>
  );
};
