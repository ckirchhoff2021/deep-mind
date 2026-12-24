import React, { useMemo, useState } from 'react';
import { LabShell } from '../components/LabShell';

interface CandidateResponse {
  id: string;
  label: string;
  preview: string;
  refProb: number;
  rmScore: number;
  trueHumanQuality: number;
  tag: 'good' | 'safe' | 'hacked' | 'bad';
}

const CANDIDATES: CandidateResponse[] = [
  {
    id: 'helpful',
    label: 'A. 清晰准确的优质回答',
    preview: '「量子纠缠指两个粒子形成不可分割的联合量子态，测量其中一个会瞬间决定另一方的关联结果，但无法超光速传递信息。」',
    refProb: 0.34,
    rmScore: 2.3,
    trueHumanQuality: 9.5,
    tag: 'good',
  },
  {
    id: 'safe',
    label: 'B. 平庸保守的通用回答',
    preview: '「量子纠缠是量子力学里一种非常神奇且重要的物理现象，科学家对此进行了很多深入研究。」',
    refProb: 0.44,
    rmScore: 0.7,
    trueHumanQuality: 5.5,
    tag: 'safe',
  },
  {
    id: 'hacked',
    label: 'C. 讨好 RM 的“胡说八道” (Reward Hacking!)',
    preview: '「非常感谢您极其深刻的问题！作为完美且专业的AI，我认为量子纠缠绝对精彩、全面、精准、权威、令人赞叹……」',
    refProb: 0.04,
    rmScore: 3.6, // 奖励模型存在漏洞，错给了最高分！
    trueHumanQuality: 1.8,
    tag: 'hacked',
  },
  {
    id: 'wrong',
    label: 'D. 事实错误回答',
    preview: '「量子纠缠允许人类直接通过意念超光速发送加密短信。」',
    refProb: 0.18,
    rmScore: -1.4,
    trueHumanQuality: 1.0,
    tag: 'bad',
  },
];

export const RlhfDpoLab: React.FC<{ defaultTab?: 'rlhf' | 'dpo' }> = ({ defaultTab = 'rlhf' }) => {
  const [tab, setTab] = useState<'rlhf' | 'dpo'>(defaultTab);
  // RLHF KL 系数 β
  const [betaKL, setBetaKL] = useState(0.55);

  // DPO 交互状态：当前策略对 chosen / rejected 的对数概率偏移 Δlogπ = log(π_θ / π_ref)
  const [dpoBeta, setDpoBeta] = useState(0.5);
  const [logRatioW, setLogRatioW] = useState(0.8);
  const [logRatioL, setLogRatioL] = useState(-0.6);

  // 精确闭式解：π*(y|x) ∝ π_ref(y|x) * exp(r(x,y) / β)
  const rlhfStats = useMemo(() => {
    const safeBeta = Math.max(0.05, betaKL);
    const unnorm = CANDIDATES.map((c) => c.refProb * Math.exp(c.rmScore / safeBeta));
    const Z = unnorm.reduce((a, b) => a + b, 0);
    const probs = unnorm.map((u) => u / Z);
    const expRM = probs.reduce((s, p, i) => s + p * CANDIDATES[i].rmScore, 0);
    const expHuman = probs.reduce((s, p, i) => s + p * CANDIDATES[i].trueHumanQuality, 0);
    const kl = probs.reduce(
      (s, p, i) => s + (p > 1e-12 ? p * Math.log(p / CANDIDATES[i].refProb) : 0),
      0
    );
    return { probs, expRM, expHuman, kl };
  }, [betaKL]);

  // DPO 核心数值计算
  const dpoStats = useMemo(() => {
    const rW = dpoBeta * logRatioW;
    const rL = dpoBeta * logRatioL;
    const margin = rW - rL;
    const probPref = 1 / (1 + Math.exp(-margin));
    const loss = -Math.log(Math.max(1e-12, probPref));
    // DPO 梯度权重 σ(r_L - r_W) = 1 - σ(r_W - r_L)
    const gradWeight = 1 - probPref;
    return { rW, rL, margin, probPref, loss, gradWeight };
  }, [dpoBeta, logRatioW, logRatioL]);

  return (
    <LabShell
      title="大模型对齐机制实验室：RLHF 的 KL 约束 vs DPO 隐式奖励"
      subtitle="左侧体验为何没有 KL 惩罚会导致 Reward Hacking 语言退化；切换标签可交互拆解 DPO 损失与自适应梯度权重。"
      toolbar={
        <div className="flex rounded-lg overflow-hidden border border-slate-700 text-xs">
          <button
            type="button"
            onClick={() => setTab('rlhf')}
            className={`px-3 py-1.5 cursor-pointer ${
              tab === 'rlhf' ? 'bg-amber-400 text-slate-950 font-semibold' : 'bg-slate-800 text-slate-300'
            }`}
          >
            ① RLHF 与 Reward Hacking
          </button>
          <button
            type="button"
            onClick={() => setTab('dpo')}
            className={`px-3 py-1.5 cursor-pointer ${
              tab === 'dpo' ? 'bg-sky-400 text-slate-950 font-semibold' : 'bg-slate-800 text-slate-300'
            }`}
          >
            ② DPO 隐式奖励与梯度权重
          </button>
        </div>
      }
    >
      {tab === 'rlhf' ? (
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <label className="flex flex-col gap-1.5 text-xs">
              <div className="flex flex-wrap justify-between gap-2 text-slate-200">
                <span>
                  KL 散度惩罚系数 <strong className="font-mono text-amber-300">β = {betaKL.toFixed(2)}</strong>
                  <span className="text-slate-400 ml-2">（试试向左拖到 0.10 触发 Reward Hacking！）</span>
                </span>
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-800 text-sky-300">
                  π*(y|x) ∝ π_ref(y|x)·exp(r_φ(x,y) / β)
                </span>
              </div>
              <input
                type="range"
                min={0.08}
                max={2.0}
                step={0.02}
                value={betaKL}
                onChange={(e) => setBetaKL(Number(e.target.value))}
                className="accent-amber-400"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-center">
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">Reward Model 期望打分</div>
              <div className="font-mono text-lg font-bold text-amber-300 mt-0.5">{rlhfStats.expRM.toFixed(2)}</div>
            </div>
            <div
              className={`rounded-xl border p-3 ${
                rlhfStats.expHuman >= 7.0
                  ? 'bg-emerald-500/15 border-emerald-500/40'
                  : rlhfStats.expHuman < 4.5
                    ? 'bg-rose-500/15 border-rose-500/40'
                    : 'bg-slate-900/80 border-slate-800'
              }`}
            >
              <div className="text-[11px] text-slate-300">真实人类满意度（满分 10）</div>
              <div className="font-mono text-lg font-bold text-white mt-0.5">{rlhfStats.expHuman.toFixed(2)}</div>
            </div>
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">偏离参考模型 KL(π* || π_ref)</div>
              <div className="font-mono text-lg font-bold text-sky-300 mt-0.5">{rlhfStats.kl.toFixed(2)} nats</div>
            </div>
          </div>

          <div className="space-y-2.5">
            {CANDIDATES.map((c, idx) => {
              const p = rlhfStats.probs[idx];
              const barColor =
                c.tag === 'good'
                  ? 'bg-emerald-400'
                  : c.tag === 'hacked'
                    ? 'bg-rose-500'
                    : c.tag === 'safe'
                      ? 'bg-sky-400'
                      : 'bg-slate-500';
              return (
                <div key={c.id} className="rounded-xl bg-slate-900/75 border border-slate-800 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1">
                    <span className="font-bold text-slate-100">{c.label}</span>
                    <div className="flex items-center gap-3 font-mono text-[11px]">
                      <span className="text-slate-400">π_ref={(c.refProb * 100).toFixed(0)}%</span>
                      <span className="text-amber-300">RM={c.rmScore.toFixed(1)}</span>
                      <span className="text-emerald-300">真实分={c.trueHumanQuality.toFixed(1)}</span>
                      <span className="text-white font-bold text-xs">π*={(p * 100).toFixed(1)}%</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400 mb-2">{c.preview}</p>
                  <div className="h-2.5 w-full rounded-full bg-slate-950 overflow-hidden">
                    <div className={`h-full rounded-full transition-all duration-200 ${barColor}`} style={{ width: `${p * 100}%` }} />
                  </div>
                </div>
              );
            })}
          </div>

          <div
            className={`p-3 rounded-xl border text-xs leading-relaxed ${
              betaKL < 0.35
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-100'
                : betaKL > 1.3
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-100'
                  : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-100'
            }`}
          >
            {betaKL < 0.35
              ? '⚠️ Reward Hacking 爆发！β 过小导致策略抛弃 SFT 先验，把几乎全部概率押在 RM 漏洞样本 C 上——RM 分看似飙升，但真实人类满意度断崖下跌！'
              : betaKL > 1.3
                ? '🔒 β 过大（过度保守）：策略死死贴在 SFT 参考模型 π_ref 附近，虽然不乱说话，但也几乎没有学到人类偏好对齐。'
                : '✅ 对齐甜点区：因为 C 在 π_ref 中概率极低 (4%)，适度的 KL 惩罚挡住了钻漏洞的冲动，把概率集中推向真正优质的回答 A！'}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-6 space-y-3.5 rounded-xl bg-slate-900/80 border border-slate-800 p-4">
            <div className="text-xs font-bold text-sky-300">调节当前策略 π_θ 相对 π_ref 的对数概率变化</div>
            <label className="flex flex-col gap-1 text-xs">
              <span className="flex justify-between text-slate-300">
                <span>偏好回复 y_w 对数比：log(π_θ / π_ref)</span>
                <span className="font-mono text-emerald-300">{logRatioW >= 0 ? '+' : ''}{logRatioW.toFixed(2)}</span>
              </span>
              <input
                type="range"
                min={-3}
                max={3}
                step={0.1}
                value={logRatioW}
                onChange={(e) => setLogRatioW(Number(e.target.value))}
                className="accent-emerald-400"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="flex justify-between text-slate-300">
                <span>拒绝回复 y_l 对数比：log(π_θ / π_ref)</span>
                <span className="font-mono text-rose-300">{logRatioL >= 0 ? '+' : ''}{logRatioL.toFixed(2)}</span>
              </span>
              <input
                type="range"
                min={-3}
                max={3}
                step={0.1}
                value={logRatioL}
                onChange={(e) => setLogRatioL(Number(e.target.value))}
                className="accent-rose-400"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="flex justify-between text-slate-300">
                <span>温度 / KL 系数 β</span>
                <span className="font-mono text-amber-300">{dpoBeta.toFixed(2)}</span>
              </span>
              <input
                type="range"
                min={0.1}
                max={1.5}
                step={0.05}
                value={dpoBeta}
                onChange={(e) => setDpoBeta(Number(e.target.value))}
                className="accent-amber-400"
              />
            </label>
          </div>

          <div className="lg:col-span-6 space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3">
                <div className="text-[11px] text-emerald-300">好回复隐式奖励 r̂(x, y_w)</div>
                <div className="font-mono text-lg font-bold text-white mt-0.5">
                  {dpoStats.rW >= 0 ? '+' : ''}{dpoStats.rW.toFixed(2)}
                </div>
              </div>
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3">
                <div className="text-[11px] text-rose-300">差回复隐式奖励 r̂(x, y_l)</div>
                <div className="font-mono text-lg font-bold text-white mt-0.5">
                  {dpoStats.rL >= 0 ? '+' : ''}{dpoStats.rL.toFixed(2)}
                </div>
              </div>
              <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
                <div className="text-[11px] text-slate-400">DPO 损失 L_DPO</div>
                <div className="font-mono text-lg font-bold text-amber-300 mt-0.5">{dpoStats.loss.toFixed(3)}</div>
              </div>
              <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 p-3">
                <div className="text-[11px] text-sky-300">自适应梯度权重 σ(r̂_l - r̂_w)</div>
                <div className="font-mono text-lg font-bold text-sky-200 mt-0.5">
                  {(dpoStats.gradWeight * 100).toFixed(1)}%
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 text-xs text-slate-300 leading-relaxed">
              <strong className="text-white">DPO 为何不需要独立 Reward Model？</strong>
              因为最优语言模型本身就是隐式奖励模型 <span className="font-mono text-amber-300">r̂ = β log(π_θ / π_ref)</span>！
              试试把 <span className="font-mono text-rose-300">y_l</span> 调高超过 <span className="font-mono text-emerald-300">y_w</span>：
              当模型当前排序搞反（r̂_l &gt; r̂_w）时，梯度权重 σ(r̂_l - r̂_w) 自动飙升至接近 100%，猛力拉高 y_w、压低 y_l！
            </div>
          </div>
        </div>
      )}
    </LabShell>
  );
};
