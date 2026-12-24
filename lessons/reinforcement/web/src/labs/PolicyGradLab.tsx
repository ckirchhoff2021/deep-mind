import React, { useMemo, useState } from 'react';
import { RefreshCw, Zap } from 'lucide-react';
import { LabShell } from '../components/LabShell';

const ACTIONS = [
  { name: '动作 A（差）', baseR: -2.0, color: '#F43F5E' },
  { name: '动作 B（中）', baseR: 0.5, color: '#F59E0B' },
  { name: '动作 C（最优）', baseR: 3.0, color: '#34D399' },
  { name: '动作 D（较差）', baseR: -1.0, color: '#94A3B8' },
];

function softmax(logits: number[]): number[] {
  const m = Math.max(...logits);
  const exps = logits.map((v) => Math.exp(v - m));
  const s = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / s);
}

export const PolicyGradLab: React.FC = () => {
  const [rewardShift, setRewardShift] = useState(50);
  const [useBaseline, setUseBaseline] = useState(true);
  const [gaeLambda, setGaeLambda] = useState(0.95);
  const [gamma] = useState(0.99);

  const [logitsNoBase, setLogitsNoBase] = useState([0, 0, 0, 0]);
  const [logitsWithBase, setLogitsWithBase] = useState([0, 0, 0, 0]);
  const [steps, setSteps] = useState(0);
  const [lastVar, setLastVar] = useState<{ noBase: number; withBase: number }>({ noBase: 0, withBase: 0 });

  const probsNoBase = useMemo(() => softmax(logitsNoBase), [logitsNoBase]);
  const probsWithBase = useMemo(() => softmax(logitsWithBase), [logitsWithBase]);

  const runBatchUpdate = (nUpdates: number) => {
    let ln = [...logitsNoBase];
    let lb = [...logitsWithBase];
    let varNo = lastVar.noBase;
    let varWith = lastVar.withBase;
    const lr = 0.015;

    for (let u = 0; u < nUpdates; u++) {
      // 对两种方法用同一批 8 次采样对比梯度方差
      const pNo = softmax(ln);
      const pWith = softmax(lb);

      const sampleGrad = (probs: number[], baseline: number) => {
        const grads: number[][] = [];
        for (let k = 0; k < 8; k++) {
          let r = Math.random();
          let act = 3;
          let acc = 0;
          for (let i = 0; i < 4; i++) {
            acc += probs[i];
            if (r <= acc) {
              act = i;
              break;
            }
          }
          const rew = ACTIONS[act].baseR + rewardShift + (Math.random() - 0.5) * 0.6;
          const weight = rew - baseline;
          // ∇_θ log π(a) = one_hot(a) - π
          const g = probs.map((p, i) => ((i === act ? 1 : 0) - p) * weight);
          grads.push(g);
        }
        const meanG = [0, 0, 0, 0];
        for (const g of grads) for (let i = 0; i < 4; i++) meanG[i] += g[i] / grads.length;
        let variance = 0;
        for (const g of grads) {
          for (let i = 0; i < 4; i++) variance += (g[i] - meanG[i]) ** 2;
        }
        return { meanG, variance: variance / grads.length };
      };

      const resNo = sampleGrad(pNo, 0);
      const expectedBaseline = pWith.reduce((s, p, i) => s + p * (ACTIONS[i].baseR + rewardShift), 0);
      const resWith = sampleGrad(pWith, expectedBaseline);

      // 防止无基线大偏移直接数值爆炸，做轻度梯度裁剪以便观察震荡
      ln = ln.map((v, i) => v + lr * Math.max(-8, Math.min(8, resNo.meanG[i] * 0.15)));
      lb = lb.map((v, i) => v + lr * resWith.meanG[i] * 0.8);
      varNo = resNo.variance;
      varWith = resWith.variance;
    }

    setLogitsNoBase(ln);
    setLogitsWithBase(lb);
    setLastVar({ noBase: varNo, withBase: varWith });
    setSteps((s) => s + nUpdates);
  };

  const reset = () => {
    setLogitsNoBase([0, 0, 0, 0]);
    setLogitsWithBase([0, 0, 0, 0]);
    setSteps(0);
    setLastVar({ noBase: 0, withBase: 0 });
  };

  // GAE 权重分布 (gamma * lambda)^k
  const gaeWeights = useMemo(() => {
    return Array.from({ length: 10 }, (_, k) => Math.pow(gamma * gaeLambda, k));
  }, [gamma, gaeLambda]);

  const activeProbs = useBaseline ? probsWithBase : probsNoBase;

  return (
    <LabShell
      title="策略梯度 Baseline 降方差 & GAE(λ) 权重实验室"
      subtitle="给所有奖励统一加上一个常数偏移 C，观察为何没有 Baseline 时梯度方差暴涨、加上 V(s) 基线后梯度瞬间稳定！"
      toolbar={
        <>
          <button
            type="button"
            onClick={() => runBatchUpdate(5)}
            className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-slate-950 flex items-center gap-1 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" /> 执行 5 步策略梯度更新
          </button>
          <button
            type="button"
            onClick={reset}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重置
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 左侧：Baseline 降方差实时对比 */}
        <div className="lg:col-span-7 space-y-3 rounded-xl bg-slate-900/75 border border-slate-800 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-white">① Baseline 对策略梯度方差的影响（已更新 {steps} 步）</span>
            <div className="flex rounded-lg overflow-hidden border border-slate-700 text-[11px]">
              <button
                type="button"
                onClick={() => setUseBaseline(true)}
                className={`px-2.5 py-1 cursor-pointer ${useBaseline ? 'bg-emerald-500 text-slate-950 font-semibold' : 'bg-slate-800 text-slate-300'}`}
              >
                开启 Baseline (A = R - V)
              </button>
              <button
                type="button"
                onClick={() => setUseBaseline(false)}
                className={`px-2.5 py-1 cursor-pointer ${!useBaseline ? 'bg-rose-500 text-white font-semibold' : 'bg-slate-800 text-slate-300'}`}
              >
                关闭 Baseline (原始 R)
              </button>
            </div>
          </div>

          <label className="flex flex-col gap-1 text-xs">
            <span className="flex justify-between text-slate-300">
              <span>统一奖励平移常数 C（不改变最优动作，仅平移奖励零点）</span>
              <span className="font-mono text-amber-300">+{rewardShift}</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={rewardShift}
              onChange={(e) => setRewardShift(Number(e.target.value))}
              className="accent-amber-400"
            />
          </label>

          <div className="space-y-2 pt-1">
            {ACTIONS.map((act, i) => {
              const prob = activeProbs[i];
              const shiftedR = act.baseR + rewardShift;
              return (
                <div key={act.name} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-200 font-medium">
                      {act.name} <span className="font-mono text-slate-400">(R={shiftedR.toFixed(1)})</span>
                    </span>
                    <span className="font-mono font-bold text-white">{(prob * 100).toFixed(1)}%</span>
                  </div>
                  <div className="h-3 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${prob * 100}%`, backgroundColor: act.color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-2">
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2.5">
              <div className="text-[11px] text-rose-300">无 Baseline 梯度方差</div>
              <div className="font-mono text-base font-bold text-rose-200 mt-0.5">
                {lastVar.noBase.toFixed(1)}
              </div>
            </div>
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-2.5">
              <div className="text-[11px] text-emerald-300">有 Baseline 梯度方差</div>
              <div className="font-mono text-base font-bold text-emerald-200 mt-0.5">
                {lastVar.withBase.toFixed(1)}
              </div>
            </div>
          </div>
        </div>

        {/* 右侧：GAE(λ) 权重衰减直觉 */}
        <div className="lg:col-span-5 space-y-3 rounded-xl bg-slate-900/75 border border-slate-800 p-4">
          <div className="text-xs font-bold text-sky-300">② GAE(λ) 未来时序差分残差权重分布</div>
          <label className="flex flex-col gap-1 text-xs">
            <span className="flex justify-between text-slate-300">
              <span>权衡系数 λ</span>
              <span className="font-mono text-sky-300">{gaeLambda.toFixed(2)}</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={gaeLambda}
              onChange={(e) => setGaeLambda(Number(e.target.value))}
              className="accent-sky-400"
            />
          </label>

          <div className="text-[11px] px-2.5 py-2 rounded-lg bg-slate-950/70 border border-slate-800 text-slate-300 leading-relaxed">
            {gaeLambda <= 0.1
              ? 'λ ≈ 0：退化为单步 TD 优势 δ_t = r_t + γV(s_{t+1}) - V(s_t)（极低方差，但依赖 Critic 准确性，有偏差）'
              : gaeLambda >= 0.98
                ? 'λ ≈ 1：退化为蒙特卡洛优势 G_t - V(s_t)（几乎无偏差，但累积远期噪声，方差高）'
                : '工业界常用甜点区 (λ ≈ 0.95)：以 (γλ)^k 指数平滑融合多步 TD 残差，兼顾低方差与低偏差。'}
          </div>

          <div className="grid grid-cols-10 gap-1.5 h-32 items-end pt-2">
            {gaeWeights.map((w, k) => (
              <div key={k} className="flex flex-col items-center h-full justify-end">
                <div
                  className="w-full rounded-t bg-gradient-to-t from-sky-600 to-sky-300 transition-all"
                  style={{ height: `${Math.max(4, w * 100)}%` }}
                  title={`δ_{t+${k}} 权重: ${w.toFixed(3)}`}
                />
                <span className="text-[9.5px] font-mono text-slate-400 mt-1">+{k}</span>
              </div>
            ))}
          </div>
          <p className="text-[10.5px] text-slate-400 text-center font-mono">
            A_t^GAE = Σ (γλ)^k · δ_(t+k) （横轴为超前步数 k）
          </p>
        </div>
      </div>
    </LabShell>
  );
};
