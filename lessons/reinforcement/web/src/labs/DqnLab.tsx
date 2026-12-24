import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Zap } from 'lucide-react';
import { LabShell } from '../components/LabShell';
import { MiniChart } from '../components/MiniChart';

// 精确 CartPole 物理状态
interface CPState {
  x: number;
  xDot: number;
  theta: number;
  thetaDot: number;
}

const GRAVITY = 9.8;
const MASS_CART = 1.0;
const MASS_POLE = 0.1;
const TOTAL_MASS = MASS_CART + MASS_POLE;
const LENGTH = 0.5;
const POLE_ML = MASS_POLE * LENGTH;
const FORCE_MAG = 10.0;
const TAU = 0.02;
const THETA_LIMIT = (12 * Math.PI) / 180;
const X_LIMIT = 2.4;

function resetCP(): CPState {
  return {
    x: (Math.random() - 0.5) * 0.08,
    xDot: (Math.random() - 0.5) * 0.08,
    theta: (Math.random() - 0.5) * 0.08,
    thetaDot: (Math.random() - 0.5) * 0.08,
  };
}

function stepCP(s: CPState, action: number): { next: CPState; done: boolean } {
  const force = action === 1 ? FORCE_MAG : -FORCE_MAG;
  const cosT = Math.cos(s.theta);
  const sinT = Math.sin(s.theta);
  const temp = (force + POLE_ML * s.thetaDot * s.thetaDot * sinT) / TOTAL_MASS;
  const thetaAcc =
    (GRAVITY * sinT - cosT * temp) / (LENGTH * (4 / 3 - (MASS_POLE * cosT * cosT) / TOTAL_MASS));
  const xAcc = temp - (POLE_ML * thetaAcc * cosT) / TOTAL_MASS;
  const next: CPState = {
    x: s.x + TAU * s.xDot,
    xDot: s.xDot + TAU * xAcc,
    theta: s.theta + TAU * s.thetaDot,
    thetaDot: s.thetaDot + TAU * thetaAcc,
  };
  const done =
    Math.abs(next.x) > X_LIMIT || Math.abs(next.theta) > THETA_LIMIT;
  return { next, done };
}

// 轻量 2 层 MLP Q 网络（纯 TS 实现前向与反向传播，实时在浏览器内跑真 DQN！）
class TinyMLP {
  inDim = 4;
  hid = 16;
  outDim = 2;
  w1: Float64Array;
  b1: Float64Array;
  w2: Float64Array;
  b2: Float64Array;

  constructor() {
    this.w1 = new Float64Array(this.inDim * this.hid);
    this.b1 = new Float64Array(this.hid);
    this.w2 = new Float64Array(this.hid * this.outDim);
    this.b2 = new Float64Array(this.outDim);
    for (let i = 0; i < this.w1.length; i++) this.w1[i] = (Math.random() - 0.5) * 0.6;
    for (let i = 0; i < this.w2.length; i++) this.w2[i] = (Math.random() - 0.5) * 0.4;
  }

  copyFrom(other: TinyMLP) {
    this.w1.set(other.w1);
    this.b1.set(other.b1);
    this.w2.set(other.w2);
    this.b2.set(other.b2);
  }

  forward(s: number[]): { h: number[]; q: [number, number] } {
    const h = new Array<number>(this.hid);
    for (let j = 0; j < this.hid; j++) {
      let sum = this.b1[j];
      for (let i = 0; i < this.inDim; i++) sum += s[i] * this.w1[i * this.hid + j];
      h[j] = Math.tanh(sum);
    }
    const q: [number, number] = [this.b2[0], this.b2[1]];
    for (let k = 0; k < this.outDim; k++) {
      let sum = this.b2[k];
      for (let j = 0; j < this.hid; j++) sum += h[j] * this.w2[j * this.outDim + k];
      q[k] = sum;
    }
    return { h, q };
  }

  trainSample(s: number[], action: number, target: number, lr: number): number {
    const { h, q } = this.forward(s);
    const err = q[action] - target;
    const clippedErr = Math.max(-2, Math.min(2, err));

    // 更新输出层 w2, b2
    this.b2[action] -= lr * clippedErr;
    const dh = new Array<number>(this.hid).fill(0);
    for (let j = 0; j < this.hid; j++) {
      const idx = j * this.outDim + action;
      dh[j] = clippedErr * this.w2[idx];
      this.w2[idx] -= lr * clippedErr * h[j];
    }

    // 更新隐藏层 w1, b1
    for (let j = 0; j < this.hid; j++) {
      const dPre = dh[j] * (1 - h[j] * h[j]);
      this.b1[j] -= lr * dPre;
      for (let i = 0; i < this.inDim; i++) {
        this.w1[i * this.hid + j] -= lr * dPre * s[i];
      }
    }
    return err * err;
  }
}

interface Transition {
  s: number[];
  a: number;
  r: number;
  ns: number[];
  done: boolean;
}

function feat(cp: CPState): number[] {
  return [cp.x / 2.4, cp.xDot / 2.0, cp.theta / 0.21, cp.thetaDot / 2.5];
}

export const DqnLab: React.FC = () => {
  const [useTargetNet, setUseTargetNet] = useState(true);
  const [useReplay, setUseReplay] = useState(true);
  const [running, setRunning] = useState(false);
  const [episode, setEpisode] = useState(0);
  const [curSteps, setCurSteps] = useState(0);
  const [bufSize, setBufSize] = useState(0);
  const [qReadout, setQReadout] = useState<[number, number]>([0, 0]);
  const [returns, setReturns] = useState<number[]>([0]);
  const [cpVis, setCpVis] = useState<CPState>(() => resetCP());

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef({
    online: new TinyMLP(),
    target: new TinyMLP(),
    buffer: [] as Transition[],
    cp: resetCP(),
    epSteps: 0,
    ep: 0,
    totalSteps: 0,
  });

  const cfgRef = useRef({ useTargetNet, useReplay });
  cfgRef.current = { useTargetNet, useReplay };

  const resetAll = () => {
    setRunning(false);
    const online = new TinyMLP();
    const target = new TinyMLP();
    target.copyFrom(online);
    engineRef.current = {
      online,
      target,
      buffer: [],
      cp: resetCP(),
      epSteps: 0,
      ep: 0,
      totalSteps: 0,
    };
    setEpisode(0);
    setCurSteps(0);
    setBufSize(0);
    setReturns([0]);
    setCpVis(engineRef.current.cp);
  };

  const stepEngine = (stepsPerTick: number) => {
    const eng = engineRef.current;
    const newReturns: number[] = [];

    for (let k = 0; k < stepsPerTick; k++) {
      const sFeat = feat(eng.cp);
      const eps = Math.max(0.05, 0.85 * Math.pow(0.985, eng.ep));
      const { q } = eng.online.forward(sFeat);
      const action = Math.random() < eps ? (Math.random() < 0.5 ? 0 : 1) : q[1] > q[0] ? 1 : 0;

      const { next, done } = stepCP(eng.cp, action);
      eng.epSteps += 1;
      eng.totalSteps += 1;
      const truncated = eng.epSteps >= 200;
      const finished = done || truncated;
      const reward = done ? -1.0 : 1.0;

      const tr: Transition = { s: sFeat, a: action, r: reward, ns: feat(next), done };
      if (eng.buffer.length >= 2000) eng.buffer.shift();
      eng.buffer.push(tr);

      // 训练一步
      const batch = cfgRef.current.useReplay
        ? Array.from({ length: Math.min(16, eng.buffer.length) }, () =>
            eng.buffer[Math.floor(Math.random() * eng.buffer.length)]
          )
        : [tr];

      const evalNet = cfgRef.current.useTargetNet ? eng.target : eng.online;
      for (const b of batch) {
        const nextBestA = eng.online.forward(b.ns).q[1] > eng.online.forward(b.ns).q[0] ? 1 : 0;
        const nextQ = b.done ? 0 : evalNet.forward(b.ns).q[nextBestA];
        const targetVal = b.r + 0.97 * nextQ;
        eng.online.trainSample(b.s, b.a, targetVal, 0.015);
      }

      if (eng.totalSteps % 80 === 0) {
        eng.target.copyFrom(eng.online);
      }

      if (finished) {
        newReturns.push(eng.epSteps);
        eng.ep += 1;
        eng.epSteps = 0;
        eng.cp = resetCP();
      } else {
        eng.cp = next;
      }
    }

    setCpVis({ ...eng.cp });
    setEpisode(eng.ep);
    setCurSteps(eng.epSteps);
    setBufSize(eng.buffer.length);
    setQReadout(eng.online.forward(feat(eng.cp)).q);
    if (newReturns.length > 0) {
      setReturns((prev) => [...prev.slice(-140), ...newReturns]);
    }
  };

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => stepEngine(4), 35);
    return () => window.clearInterval(id);
  }, [running]);

  // 绘制 CartPole Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // 轨道
    const trackY = h * 0.74;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(24, trackY);
    ctx.lineTo(w - 24, trackY);
    ctx.stroke();

    // 边界警示线
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.45)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(32, trackY - 80);
    ctx.lineTo(32, trackY + 12);
    ctx.moveTo(w - 32, trackY - 80);
    ctx.lineTo(w - 32, trackY + 12);
    ctx.stroke();
    ctx.setLineDash([]);

    // 小车位置映射
    const scale = (w - 84) / (2 * X_LIMIT);
    const cartX = w / 2 + cpVis.x * scale;
    const cartW = 54;
    const cartH = 26;

    // 车轮
    ctx.fillStyle = '#94A3B8';
    ctx.beginPath();
    ctx.arc(cartX - 15, trackY, 6, 0, Math.PI * 2);
    ctx.arc(cartX + 15, trackY, 6, 0, Math.PI * 2);
    ctx.fill();

    // 车身
    ctx.fillStyle = '#38BDF8';
    ctx.beginPath();
    ctx.roundRect(cartX - cartW / 2, trackY - cartH - 2, cartW, cartH, 6);
    ctx.fill();

    // 摆杆
    const poleLen = 92;
    const pivotY = trackY - cartH + 4;
    const tipX = cartX + Math.sin(cpVis.theta) * poleLen;
    const tipY = pivotY - Math.cos(cpVis.theta) * poleLen;

    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cartX, pivotY);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();

    // 枢轴圆点
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.arc(cartX, pivotY, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }, [cpVis]);

  const smoothReturns = returns.map((_, i) => {
    const start = Math.max(0, i - 9);
    const sl = returns.slice(start, i + 1);
    return sl.reduce((a, b) => a + b, 0) / sl.length;
  });

  return (
    <LabShell
      title="DQN 实时倒立摆（CartPole）物理训练台"
      subtitle="浏览器内真实运行 2 层神经网络 + 经验回放 + 目标网络，亲手开关 DQN 两大核心稳定机制，对比训练曲线差异。"
      toolbar={
        <>
          <button
            type="button"
            onClick={() => stepEngine(120)}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-amber-300 flex items-center gap-1 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" /> 加速训练 +120 步
          </button>
          <button
            type="button"
            onClick={() => setRunning((r) => !r)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer ${
              running ? 'bg-amber-400 text-slate-950' : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {running ? '暂停' : '开始训练'}
          </button>
          <button
            type="button"
            onClick={resetAll}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 重置网络
          </button>
        </>
      }
    >
      {/* 两大机制开关 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
        <button
          type="button"
          onClick={() => setUseReplay((v) => !v)}
          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
            useReplay
              ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold">
            <span>① 经验回放（Experience Replay）</span>
            <span className="font-mono">{useReplay ? 'ON ✓' : 'OFF ✕'}</span>
          </div>
          <p className="text-[11px] opacity-80 mt-1">
            {useReplay ? '从 2000 容量回放池随机抽样，打破样本强时序相关性' : '仅用当前单步样本更新，容易灾难性遗忘'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setUseTargetNet((v) => !v)}
          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
            useTargetNet
              ? 'bg-sky-500/15 border-sky-500/50 text-sky-200'
              : 'bg-rose-500/10 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold">
            <span>② 目标网络（Target Network θ⁻）</span>
            <span className="font-mono">{useTargetNet ? 'ON ✓' : 'OFF ✕'}</span>
          </div>
          <p className="text-[11px] opacity-80 mt-1">
            {useTargetNet ? '每 80 步同步冻结目标网络，抑制移动目标震荡' : '自举目标与在线网络同步变动，容易追尾发散'}
          </p>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-6 space-y-3">
          <div className="rounded-xl bg-slate-950 border border-slate-800 p-2">
            <canvas ref={canvasRef} width={440} height={190} className="w-full h-auto block" />
          </div>

          {/* 实时神经网络 Q 输出 + Buffer 状态 */}
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2.5">
              <div className="text-[10.5px] text-slate-400">向左推 Q(s, ←)</div>
              <div className={`font-mono font-bold mt-0.5 ${qReadout[0] >= qReadout[1] ? 'text-amber-300' : 'text-slate-300'}`}>
                {qReadout[0].toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2.5">
              <div className="text-[10.5px] text-slate-400">向右推 Q(s, →)</div>
              <div className={`font-mono font-bold mt-0.5 ${qReadout[1] > qReadout[0] ? 'text-amber-300' : 'text-slate-300'}`}>
                {qReadout[1].toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2.5">
              <div className="text-[10.5px] text-slate-400">回放池样本数</div>
              <div className="font-mono font-bold text-sky-300 mt-0.5">{bufSize} / 2000</div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 space-y-3">
          <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-900/80 border border-slate-800 text-xs">
            <span className="text-slate-400">
              已完成回合：<strong className="font-mono text-white">{episode}</strong>
            </span>
            <span className="text-slate-400">
              当前坚持步数：<strong className="font-mono text-emerald-300">{curSteps} / 200</strong>
            </span>
          </div>
          <MiniChart
            title="回合存活步数（10 回合滑动平均，越高越稳 ↑）"
            xLabel="回合数"
            yMin={0}
            yMax={200}
            series={[
              { name: '单回合步数', color: '#475569', values: returns },
              { name: '滑动平均', color: '#34D399', values: smoothReturns },
            ]}
          />
        </div>
      </div>
    </LabShell>
  );
};
