import React, { useMemo, useState } from 'react';
import { RefreshCw, Sparkles, Cpu } from 'lucide-react';
import { LabShell } from '../components/LabShell';
import { MiniChart } from '../components/MiniChart';

interface ReasoningSample {
  id: number;
  cot: string;
  answer: string;
  formatOk: boolean;
  correct: boolean;
  reward: number;
}

const PROBLEMS = [
  {
    prompt: '计算 17 × 13 的值，并将推理放在 <think> 中，最终结果放在 <answer> 中。',
    truth: '221',
    goodCots: [
      '<think>17×10=170，17×3=51，170+51=221</think><answer>221</answer>',
      '<think>(15+2)(15-2)=225-4=221</think><answer>221</answer>',
    ],
    wrongCots: [
      '<think>17×10=170，17×3=41，合计211</think><answer>211</answer>',
      '<think>17×13≈17×12=204，再加13得217</think><answer>217</answer>',
    ],
    badFormat: '答案大概是 221 吧（缺少标签）',
  },
  {
    prompt: '解一元一次方程 3x + 7 = 25，写出推理步骤并给出 x 的值。',
    truth: '6',
    goodCots: [
      '<think>3x = 25 - 7 = 18，两边除以 3 得 x = 6</think><answer>6</answer>',
      '<think>移项得 3x=18，因此 x=18/3=6</think><answer>6</answer>',
    ],
    wrongCots: [
      '<think>3x = 25 + 7 = 32，x ≈ 10.6</think><answer>10.6</answer>',
      '<think>25 - 7 = 19，x = 19/3</think><answer>6.33</answer>',
    ],
    badFormat: '直接心算得出 x 等于 6',
  },
];

function sampleGroup(probIdx: number, groupSize: number, skillProb: number): ReasoningSample[] {
  const prob = PROBLEMS[probIdx];
  return Array.from({ length: groupSize }, (_, i) => {
    const u = Math.random();
    if (u < skillProb) {
      const cot = prob.goodCots[i % prob.goodCots.length];
      return { id: i + 1, cot, answer: prob.truth, formatOk: true, correct: true, reward: 1.0 };
    }
    if (u < skillProb + 0.14) {
      return { id: i + 1, cot: prob.badFormat, answer: prob.truth, formatOk: false, correct: true, reward: 0.5 };
    }
    const cot = prob.wrongCots[i % prob.wrongCots.length];
    return { id: i + 1, cot, answer: '错误', formatOk: true, correct: false, reward: 0.1 };
  });
}

export const GrpoLab: React.FC = () => {
  const [probIdx, setProbIdx] = useState(0);
  const [groupSize, setGroupSize] = useState(6);
  const [skillProb, setSkillProb] = useState(0.28);
  const [step, setStep] = useState(0);
  const [accHistory, setAccHistory] = useState<number[]>([28]);
  const [samples, setSamples] = useState<ReasoningSample[]>(() => sampleGroup(0, 6, 0.28));

  const groupStats = useMemo(() => {
    const rs = samples.map((s) => s.reward);
    const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
    const variance = rs.reduce((a, r) => a + (r - mean) ** 2, 0) / rs.length;
    const std = Math.sqrt(variance);
    const advantages = rs.map((r) => (std < 1e-6 ? 0 : (r - mean) / (std + 1e-8)));
    return { mean, std, advantages };
  }, [samples]);

  const rolloutAndUpdate = () => {
    const newGroup = sampleGroup(probIdx, groupSize, skillProb);
    setSamples(newGroup);
    // 只有组内有区分度（std > 0）时，GRPO 才能产生有效正负优势信号推动策略提升
    const rs = newGroup.map((s) => s.reward);
    const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
    const std = Math.sqrt(rs.reduce((a, r) => a + (r - mean) ** 2, 0) / rs.length);
    const nextSkill =
      std > 1e-4 ? Math.min(0.96, skillProb + (1 - skillProb) * 0.16) : skillProb;
    setSkillProb(nextSkill);
    setStep((s) => s + 1);
    setAccHistory((h) => [...h, Number((nextSkill * 100).toFixed(1))]);
  };

  const reset = () => {
    setSkillProb(0.28);
    setStep(0);
    setAccHistory([28]);
    setSamples(sampleGroup(probIdx, groupSize, 0.28));
  };

  return (
    <LabShell
      title="GRPO（Group Relative Policy Optimization）与 RLVR 推理训练台"
      subtitle="无需 Critic 价值网络！对同一道题并行采样 G 条推理链，用规则验证器打分并计算组内相对优势 A_i = (r_i - mean) / std。"
      toolbar={
        <>
          <button
            type="button"
            onClick={rolloutAndUpdate}
            className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-slate-950 flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" /> 组采样 + GRPO 更新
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
      {/* 题目选择与组大小 G 控制 */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 mb-4 p-3 rounded-xl bg-slate-900/80 border border-slate-800 items-center">
        <div className="md:col-span-7 space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-amber-300">当前数学推理 Prompt</span>
            {PROBLEMS.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setProbIdx(i);
                  setSamples(sampleGroup(i, groupSize, skillProb));
                }}
                className={`px-2 py-0.5 rounded text-[10.5px] cursor-pointer ${
                  probIdx === i ? 'bg-sky-500 text-slate-950 font-semibold' : 'bg-slate-800 text-slate-400'
                }`}
              >
                例题 {i + 1}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-200">{PROBLEMS[probIdx].prompt}</p>
        </div>
        <label className="md:col-span-5 flex flex-col gap-1 text-xs">
          <span className="flex justify-between text-slate-300">
            <span>同 Prompt 采样组大小 G</span>
            <span className="font-mono font-bold text-amber-300">G = {groupSize}</span>
          </span>
          <input
            type="range"
            min={4}
            max={12}
            step={2}
            value={groupSize}
            onChange={(e) => {
              const g = Number(e.target.value);
              setGroupSize(g);
              setSamples(sampleGroup(probIdx, g, skillProb));
            }}
            className="accent-amber-400"
          />
        </label>
      </div>

      {/* 组内统计与零方差提示 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4 text-center">
        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-2.5">
          <div className="text-[11px] text-slate-400">组内均值 mean(r)</div>
          <div className="font-mono text-base font-bold text-white">{groupStats.mean.toFixed(2)}</div>
        </div>
        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-2.5">
          <div className="text-[11px] text-slate-400">组内标准差 std(r)</div>
          <div className={`font-mono text-base font-bold ${groupStats.std < 1e-4 ? 'text-rose-400' : 'text-sky-300'}`}>
            {groupStats.std.toFixed(2)}
          </div>
        </div>
        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-2.5">
          <div className="text-[11px] text-slate-400">当前推理正确率</div>
          <div className="font-mono text-base font-bold text-emerald-300">{(skillProb * 100).toFixed(1)}%</div>
        </div>
        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-2.5">
          <div className="text-[11px] text-slate-400">GRPO 更新步数</div>
          <div className="font-mono text-base font-bold text-amber-300">{step}</div>
        </div>
      </div>

      {groupStats.std < 1e-4 && (
        <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-200">
          💡 <strong>边界现象捕捉（全对或全错）：</strong>本组所有 {groupSize} 条输出得分完全相同，标准差为 0，所有相对优势 A_i = 0 —— 这正是 GRPO 工程实践中需要过滤“零方差 Prompt”或增大组大小 G 的根本原因！
        </div>
      )}

      {/* G 条思维链样本列表与相对优势条 */}
      <div className="space-y-2 mb-4">
        {samples.map((s, idx) => {
          const adv = groupStats.advantages[idx];
          const isPos = adv > 0.01;
          const isNeg = adv < -0.01;
          return (
            <div
              key={s.id}
              className="rounded-xl bg-slate-900/75 border border-slate-800 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px] mb-0.5">
                  <span className="font-mono font-bold text-slate-400">输出 o_{s.id}</span>
                  <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${s.correct ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
                    {s.correct ? '答案正确 ✓' : '答案错误 ✕'}
                  </span>
                  <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${s.formatOk ? 'bg-sky-500/20 text-sky-300' : 'bg-amber-500/20 text-amber-300'}`}>
                    {s.formatOk ? '标签合规' : '格式缺失'}
                  </span>
                </div>
                <p className="font-mono text-[11.5px] text-slate-200 truncate">{s.cot}</p>
              </div>

              <div className="flex items-center gap-3 shrink-0 font-mono text-xs">
                <span className="text-slate-300 w-14 text-right">r={s.reward.toFixed(1)}</span>
                <div
                  className={`px-2.5 py-1 rounded-lg font-bold w-24 text-center ${
                    isPos
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : isNeg
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                        : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  A={adv >= 0 ? '+' : ''}{adv.toFixed(2)}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* 底部：显存架构对比 + 正确率曲线 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-6 rounded-xl bg-slate-900/75 border border-slate-800 p-3.5 text-xs space-y-2.5">
          <div className="font-bold text-white flex items-center gap-1.5">
            <Cpu className="w-4 h-4 text-sky-400" />
            为何 DeepSeek-R1 用 GRPO 替代 PPO？（显存对比）
          </div>
          <div className="space-y-2">
            <div>
              <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                <span>传统 PPO-RLHF（4 个大模型常驻显存）</span>
                <span className="font-mono text-rose-300">~4× 模型体量</span>
              </div>
              <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px]">
                <div className="py-1.5 rounded bg-sky-500/25 border border-sky-400/40 text-sky-200">Policy (训练)</div>
                <div className="py-1.5 rounded bg-rose-500/25 border border-rose-400/40 text-rose-200">Critic (训练)</div>
                <div className="py-1.5 rounded bg-slate-800 border border-slate-700 text-slate-300">Ref (冻结)</div>
                <div className="py-1.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200">RM (冻结)</div>
              </div>
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                <span>GRPO + RLVR（省去 Critic 与 RM！）</span>
                <span className="font-mono text-emerald-300">~2× 模型体量 ↓50%</span>
              </div>
              <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px]">
                <div className="py-1.5 rounded bg-sky-500/25 border border-sky-400/40 text-sky-200">Policy (训练)</div>
                <div className="py-1.5 rounded bg-slate-800 border border-slate-700 text-slate-300">Ref (冻结)</div>
                <div className="col-span-2 py-1.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200">
                  组内均值基线 + 规则验证器 (0 显存!)
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6">
          <MiniChart
            title="RLVR 可验证推理准确率演化 (%)"
            xLabel="GRPO 更新步"
            yMin={0}
            yMax={100}
            series={[{ name: '推理准确率 %', color: '#34D399', values: accHistory }]}
          />
        </div>
      </div>
    </LabShell>
  );
};
