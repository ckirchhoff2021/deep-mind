import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Terminal,
  Sparkles,
  Compass,
  Layers,
  BookOpen,
  FlaskConical,
  Code2,
  Palette,
} from 'lucide-react';
import { CHAPTERS, PARTS } from '../content/chapters';

interface OverviewHomeProps {
  completedIds: Set<string>;
  onSelectChapter: (id: string) => void;
}

const COMPARE_ROWS = [
  {
    algo: 'UCB1 / Thompson',
    ch: 'Ch 01',
    model: '无状态转移',
    policy: '在线探索',
    keyIdea: 'Hoeffding 置信上界乐观原则 / Beta 后验采样，对数级累积遗憾 O(ln T)',
    scene: '推荐系统、A/B 测试、广告出价',
  },
  {
    algo: '策略迭代 / 价值迭代',
    ch: 'Ch 03',
    model: 'Model-Based',
    policy: '精确规划',
    keyIdea: '策略改进定理与 γ-压缩映射迭代，直接求精确全局最优 V* 与 π*',
    scene: '已知精确动力学的小规模离散规划',
  },
  {
    algo: 'MC vs TD(0) / TD(λ)',
    ch: 'Ch 04',
    model: 'Model-Free',
    policy: '预测评估',
    keyIdea: 'MC 无偏高方差；TD 每步自举低方差，批更新隐式求最大似然马尔可夫模型',
    scene: '策略价值评估、构成所有现代 TD 算法基石',
  },
  {
    algo: 'SARSA / Expected SARSA',
    ch: 'Ch 05',
    model: 'Model-Free',
    policy: 'On-Policy',
    keyIdea: '用实际策略下一动作更新 Q，主动规避探索失足风险，在线回报更稳',
    scene: '高风险安全敏感的在线控制',
  },
  {
    algo: 'Q-Learning / Double Q',
    ch: 'Ch 05',
    model: 'Model-Free',
    policy: 'Off-Policy',
    keyIdea: '用 max_a Q(s\', a) 逼近 Q*，支持复用异策略数据；Double 解耦消除过估计',
    scene: '离散空间求理论最短最优路径',
  },
  {
    algo: 'DQN / Double / Dueling',
    ch: 'Ch 06',
    model: 'Model-Free',
    policy: 'Off-Policy',
    keyIdea: '4 帧堆叠 + 经验回放 + 冻结目标网络 + 优势去均值可辨识结构',
    scene: '连续状态/图像输入的离散动作控制（Atari、CartPole）',
  },
  {
    algo: 'A2C + GAE(λ)',
    ch: 'Ch 07',
    model: 'Model-Free',
    policy: 'On-Policy',
    keyIdea: '直接优化随机策略 π_θ，Reward-to-Go + 无偏 Baseline 降方差 + GAE 递推',
    scene: '高维/连续动作控制、感知混叠与随机策略场景',
  },
  {
    algo: 'PPO-Clip',
    ch: 'Ch 08',
    model: 'Model-Free',
    policy: '近端 On-Policy',
    keyIdea: '重要性采样 + 6 情形非对称截断护栏，安全多轮复用数据不崩塌',
    scene: '机器人控制、游戏 AI、通用强化学习工业绝对主力',
  },
  {
    algo: 'LLM PPO-RLHF',
    ch: 'Ch 09',
    model: 'Model-Free',
    policy: 'Token 级在线 RL',
    keyIdea: 'RM + 逐 Token KL 奖励塑形 + Token 级 GAE + Clipped Actor/Critic 四模型协同',
    scene: '开放对话对齐、安全性与复杂多轮指令遵循',
  },
  {
    algo: 'DPO / cDPO / RPO / SimPO',
    ch: 'Ch 10',
    model: 'Model-Free',
    policy: '离线/迭代偏好',
    keyIdea: '变分闭式解省去 RM 与 Critic；RPO 抗概率双降；SimPO 去参考与长度归一',
    scene: '高性价比工业界通用对话与风格对齐',
  },
  {
    algo: 'GRPO + RLVR / DAPO',
    ch: 'Ch 11',
    model: 'Model-Free',
    policy: '组相对在线 RL',
    keyIdea: '去掉 Critic 与 RM，同题组采样相对优势 + 规则验证器 + Schulman k3 KL',
    scene: 'DeepSeek-R1 范式：数学证明、代码生成与长思维链推理',
  },
];

export const OverviewHome: React.FC<OverviewHomeProps> = ({ completedIds, onSelectChapter }) => {
  const pct = Math.round((completedIds.size / CHAPTERS.length) * 100);

  return (
    <div className="space-y-12 pb-14">
      {/* 宽幅双栏 Hero Banner：充分利用桌面视野 */}
      <section className="rounded-3xl border border-stone-200/90 bg-white p-7 sm:p-10 lg:p-12 shadow-[0_3px_18px_rgba(0,0,0,0.03)] relative overflow-hidden">
        <div className="absolute -right-24 -top-24 w-96 h-96 rounded-full bg-amber-100/45 blur-3xl pointer-events-none" />
        <div className="absolute -left-20 -bottom-20 w-80 h-80 rounded-full bg-sky-100/40 blur-3xl pointer-events-none" />

        <div className="relative grid grid-cols-1 xl:grid-cols-12 gap-8 xl:gap-10 items-center">
          <div className="xl:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-50 border border-amber-200/80 text-xs font-semibold text-amber-900">
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              11 章深度精讲 · 纯 KaTeX 严谨推导 &amp; 手算演练 · 实时实验台 · 11 份可运行代码
            </div>

            <h1 className="editorial-heading text-3xl sm:text-5xl font-bold text-stone-950 leading-tight">
              强化学习完整课程
              <span className="block text-xl sm:text-2xl font-normal text-stone-600 mt-3 leading-snug">
                从多臂老虎机与贝尔曼方程，一路贯通到大模型 PPO-RLHF、DPO 与 GRPO
              </span>
            </h1>

            <p className="text-sm sm:text-[15.5px] text-stone-600 leading-relaxed">
              告别死记公式与黑盒调包。本课程将每一代核心算法还原为<strong>清晰的直觉动机</strong>、<strong>零跳步的 KaTeX 数学推导</strong>、<strong>代入数字的手算演练</strong>、<strong>打开即玩的实时可视化实验台</strong>，以及<strong>对应章节独立可运行的 NumPy / PyTorch 代码实现</strong>。
            </p>

            <div className="flex flex-wrap items-center gap-3.5 pt-2">
              <button
                type="button"
                onClick={() => onSelectChapter('ch01')}
                className="px-6 py-3 rounded-xl theme-primary-btn text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer shadow-xs"
              >
                从第 1 章开始学习
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onSelectChapter('ch09')}
                className="px-6 py-3 rounded-xl bg-white hover:bg-stone-50 border border-stone-300 text-stone-800 text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                直达第四篇：大模型 PPO / DPO / GRPO
              </button>
            </div>
          </div>

          {/* 右侧课程全景数据仪表盘卡片 */}
          <div className="xl:col-span-5 grid grid-cols-2 gap-3.5">
            <div className="rounded-2xl border border-stone-200/80 bg-stone-50/70 p-4 space-y-1.5">
              <BookOpen className="w-5 h-5 text-amber-600" />
              <div className="font-mono text-2xl font-bold text-stone-900">4 篇 · 11 章</div>
              <div className="text-xs text-stone-600 leading-snug">涵盖传统表格 RL、深度 RL 与前沿 LLM 后训练</div>
            </div>
            <div className="rounded-2xl border border-stone-200/80 bg-stone-50/70 p-4 space-y-1.5">
              <FlaskConical className="w-5 h-5 text-sky-600" />
              <div className="font-mono text-2xl font-bold text-stone-900">10 个实验台</div>
              <div className="text-xs text-stone-600 leading-snug">纯前端实时引擎，打开即玩、单步调参零依赖</div>
            </div>
            <div className="rounded-2xl border border-stone-200/80 bg-stone-50/70 p-4 space-y-1.5">
              <Code2 className="w-5 h-5 text-emerald-600" />
              <div className="font-mono text-2xl font-bold text-stone-900">11 份源码</div>
              <div className="text-xs text-stone-600 leading-snug">NumPy / PyTorch 纯手写，CPU 40 秒全量验收通过</div>
            </div>
            <div className="rounded-2xl border border-stone-200/80 bg-stone-50/70 p-4 space-y-1.5">
              <Palette className="w-5 h-5 text-violet-600" />
              <div className="font-mono text-2xl font-bold text-stone-900">{pct}% 已掌握</div>
              <div className="text-xs text-stone-600 leading-snug">支持 5 套色彩主题与顶部进度实时记录</div>
            </div>
          </div>
        </div>
      </section>

      {/* 四大篇演进路线图：宽敞双栏卡片 */}
      <section className="space-y-5">
        <div className="flex items-center gap-2.5">
          <Compass className="w-5 h-5 text-amber-600" />
          <h2 className="editorial-heading text-2xl sm:text-3xl font-bold text-stone-900">
            全课程演进路线图（4 大篇 · 11 章）
          </h2>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {PARTS.map((part) => {
            const partChapters = CHAPTERS.filter((c) => c.part === part.id);
            return (
              <div
                key={part.id}
                className="rounded-2xl border border-stone-200/90 bg-white p-6 flex flex-col justify-between shadow-[0_2px_6px_rgba(0,0,0,0.02)]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <span className={`px-3 py-1 rounded-full text-xs font-semibold border ${part.accent}`}>
                      {part.label} · {part.title}
                    </span>
                    <span className="text-xs font-mono text-stone-400">{partChapters.length} 章</span>
                  </div>
                  <p className="text-xs sm:text-sm text-stone-600 leading-relaxed mb-5">{part.desc}</p>

                  <div className="space-y-2.5">
                    {partChapters.map((ch) => {
                      const done = completedIds.has(ch.id);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => onSelectChapter(ch.id)}
                          className="w-full text-left p-3.5 rounded-xl border border-stone-200/80 hover:border-stone-400 hover:bg-stone-50/80 transition-all flex items-start justify-between gap-3 group cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-bold text-stone-400 shrink-0">Ch {ch.number}</span>
                              <span className="text-sm font-semibold text-stone-900 group-hover:text-amber-800 truncate">
                                {ch.title}
                              </span>
                            </div>
                            <p className="text-xs text-stone-500 mt-1 line-clamp-1">{ch.subtitle}</p>
                          </div>
                          {done ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          ) : (
                            <ArrowRight className="w-4 h-4 text-stone-300 group-hover:text-stone-700 shrink-0 mt-0.5 transition-colors" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 全景算法对比总表：舒展满屏 */}
      <section className="space-y-5">
        <div className="flex items-center gap-2.5">
          <Layers className="w-5 h-5 text-sky-600" />
          <h2 className="editorial-heading text-2xl sm:text-3xl font-bold text-stone-900">
            强化学习核心算法全景对比总表
          </h2>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden shadow-[0_2px_8px_rgba(0,0,0,0.02)]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
              <thead>
                <tr className="bg-stone-50 border-b border-stone-200 text-stone-600">
                  <th className="py-3.5 px-5 font-semibold">算法</th>
                  <th className="py-3.5 px-3 font-semibold">章节</th>
                  <th className="py-3.5 px-3 font-semibold">模型依赖</th>
                  <th className="py-3.5 px-3 font-semibold">策略类型</th>
                  <th className="py-3.5 px-4 font-semibold">核心突破思想</th>
                  <th className="py-3.5 px-5 font-semibold">典型场景</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 text-stone-700">
                {COMPARE_ROWS.map((row) => (
                  <tr key={row.algo} className="hover:bg-amber-50/40 transition-colors">
                    <td className="py-3.5 px-5 font-semibold text-stone-900 whitespace-nowrap">{row.algo}</td>
                    <td className="py-3.5 px-3 font-mono text-stone-500 whitespace-nowrap">{row.ch}</td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <span className="px-2.5 py-0.5 rounded-md bg-stone-100 text-stone-700 font-medium text-xs">
                        {row.model}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap text-stone-600">{row.policy}</td>
                    <td className="py-3.5 px-4 min-w-[260px] leading-relaxed">{row.keyIdea}</td>
                    <td className="py-3.5 px-5 min-w-[200px] text-stone-500">{row.scene}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 本地 Python 代码运行指引 */}
      <section className="rounded-2xl border border-slate-800 bg-[#0F172A] text-slate-100 p-6 sm:p-7">
        <div className="flex items-center gap-2 text-emerald-300 font-semibold text-sm mb-2">
          <Terminal className="w-4 h-4" />
          配套本地 Python 代码一键复现（CPU 数秒收敛）
        </div>
        <p className="text-xs sm:text-sm text-slate-400 mb-4 leading-relaxed">
          仓库内 <code>code/</code> 目录包含全部 11 章独立可运行脚本（NumPy + PyTorch 轻量自包含环境），每章正文底部均可直接展开阅读或复制。在终端根目录运行：
        </p>
        <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 font-mono text-xs sm:text-[13px] text-slate-200 overflow-x-auto leading-6">
{`# 方式 A：直接使用 research-cli 预装环境（含 torch/numpy，免重复安装）
/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/run_all.py
/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch11_grpo_rlvr.py

# 方式 B：使用当前项目独立的 uv 虚拟环境
uv sync && uv run python code/run_all.py`}
        </pre>
      </section>
    </div>
  );
};
