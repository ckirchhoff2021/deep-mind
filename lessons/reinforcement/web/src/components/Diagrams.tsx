import React from 'react';

const DiagramFrame: React.FC<{ title: string; caption?: string; children: React.ReactNode }> = ({
  title,
  caption,
  children,
}) => (
  <figure className="my-8 rounded-2xl border border-stone-200/90 bg-white p-5 sm:p-6 shadow-[0_2px_8px_rgba(0,0,0,0.03)]">
    <div className="text-xs font-semibold text-stone-500 uppercase tracking-wide mb-4">{title}</div>
    <div className="overflow-x-auto flex justify-center py-1">{children}</div>
    {caption && <figcaption className="mt-4 pt-3 border-t border-stone-100 text-xs sm:text-[13px] text-stone-600 leading-relaxed">{caption}</figcaption>}
  </figure>
);

/** Ch01: 强化学习 Agent-Environment 核心交互闭环图 */
export const RlLoopDiagram: React.FC = () => (
  <DiagramFrame
    title="图 1.1 · 强化学习交互闭环（Agent-Environment Loop）"
    caption="智能体在时刻 t 接收状态/观测 S_t，依据策略 π 做出动作 A_t；环境状态随之演化至 S_{t+1} 并反馈标量奖励 R_{t+1}。循环往复形成一条轨迹 τ = (S_0, A_0, R_1, S_1, A_1, R_2, ...)。"
  >
    <svg viewBox="0 0 640 215" className="w-full max-w-[760px] h-auto">
      <defs>
        <marker id="arr-dark" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#334155" />
        </marker>
        <marker id="arr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#D97706" />
        </marker>
        <marker id="arr-emerald" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#059669" />
        </marker>
      </defs>

      {/* Agent Box */}
      <rect x="200" y="16" width="240" height="62" rx="14" fill="#FEF3C7" stroke="#D97706" strokeWidth="2" />
      <text x="320" y="42" textAnchor="middle" fontSize="14" fontWeight="700" fill="#78350F">智能体 Agent</text>
      <text x="320" y="62" textAnchor="middle" fontSize="11.5" fill="#92400E">策略 π(a|s) · 价值函数 V(s) / Q(s,a)</text>

      {/* Environment Box */}
      <rect x="200" y="138" width="240" height="62" rx="14" fill="#E0F2FE" stroke="#0284C7" strokeWidth="2" />
      <text x="320" y="164" textAnchor="middle" fontSize="14" fontWeight="700" fill="#0C4A6E">环境 Environment</text>
      <text x="320" y="184" textAnchor="middle" fontSize="11.5" fill="#0369A1">状态转移 P(s&apos;|s,a) · 奖励函数 R(s,a,s&apos;)</text>

      {/* Action arrow (right side: Agent -> Env) */}
      <path d="M 440 47 L 548 47 L 548 169 L 444 169" fill="none" stroke="#D97706" strokeWidth="2.5" markerEnd="url(#arr-amber)" />
      <rect x="488" y="88" width="122" height="40" rx="8" fill="#FFFBEB" stroke="#FCD34D" />
      <text x="549" y="105" textAnchor="middle" fontSize="12" fontWeight="700" fill="#B45309">动作 Action A_t</text>
      <text x="549" y="121" textAnchor="middle" fontSize="10.5" fill="#92400E">离散 / 连续 / Token</text>

      {/* State & Reward arrows (left side: Env -> Agent) */}
      <path d="M 200 156 L 96 156 L 96 36 L 196 36" fill="none" stroke="#334155" strokeWidth="2.3" markerEnd="url(#arr-dark)" />
      <path d="M 200 182 L 64 182 L 64 60 L 196 60" fill="none" stroke="#059669" strokeWidth="2.3" strokeDasharray="5 3" markerEnd="url(#arr-emerald)" />

      {/* Labels on left */}
      <rect x="18" y="74" width="154" height="58" rx="8" fill="#F8FAFC" stroke="#CBD5E1" />
      <text x="95" y="94" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#1E293B">下一状态 S_(t+1) / 观测 O_(t+1)</text>
      <text x="95" y="114" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#047857">即时奖励 Reward R_(t+1)</text>
    </svg>
  </DiagramFrame>
);

/** Ch02: 贝尔曼方程两层期望回溯树（Backup Diagram） */
export const BellmanBackupDiagram: React.FC = () => (
  <DiagramFrame
    title="图 2.1 · 贝尔曼回溯图（Backup Diagram）：两层嵌套期望如何连接 V(s)、Q(s,a) 与 V(s')"
    caption="空心圆代表状态 s，实心黑点代表状态-动作对 (s, a)。第一层按智能体策略 π(a|s) 分叉（可控），第二层按环境随机性 P(s'|s,a) 分叉（不可控）。价值从底层 s' 反向“回传”汇总到顶层 s。"
  >
    <svg viewBox="0 0 600 220" className="w-full max-w-[740px] h-auto">
      {/* Top node V(s) */}
      <circle cx="300" cy="30" r="18" fill="#FEF3C7" stroke="#D97706" strokeWidth="2.5" />
      <text x="300" y="34" textAnchor="middle" fontSize="13" fontWeight="700" fill="#78350F">s</text>
      <text x="358" y="34" fontSize="12" fontWeight="600" fill="#B45309">V^π(s) = Σ_a π(a|s) Q^π(s,a)</text>

      {/* Level 1 edges: policy pi(a|s) */}
      <line x1="286" y1="43" x2="175" y2="96" stroke="#D97706" strokeWidth="2" />
      <line x1="314" y1="43" x2="425" y2="96" stroke="#D97706" strokeWidth="2" />
      <text x="206" y="68" fontSize="11" fontWeight="600" fill="#B45309">π(a_1|s)</text>
      <text x="372" y="68" fontSize="11" fontWeight="600" fill="#B45309">π(a_2|s)</text>

      {/* Level 1 nodes Q(s, a) */}
      <circle cx="170" cy="102" r="9" fill="#0F172A" />
      <circle cx="430" cy="102" r="9" fill="#0F172A" />
      <text x="108" y="106" fontSize="11.5" fontWeight="700" fill="#0F172A">Q(s, a_1)</text>
      <text x="448" y="106" fontSize="11.5" fontWeight="700" fill="#0F172A">Q(s, a_2)</text>

      {/* Level 2 edges: environment P(s'|s,a) */}
      <line x1="165" y1="110" x2="95" y2="170" stroke="#0284C7" strokeWidth="2" />
      <line x1="175" y1="110" x2="235" y2="170" stroke="#0284C7" strokeWidth="2" />
      <line x1="425" y1="110" x2="365" y2="170" stroke="#0284C7" strokeWidth="2" />
      <line x1="435" y1="110" x2="505" y2="170" stroke="#0284C7" strokeWidth="2" />

      <text x="86" y="144" fontSize="10.5" fill="#0369A1">P(s&apos;_1|s,a_1), r</text>
      <text x="210" y="144" fontSize="10.5" fill="#0369A1">P(s&apos;_2|s,a_1), r</text>
      <text x="342" y="144" fontSize="10.5" fill="#0369A1">P(s&apos;_3|s,a_2), r</text>
      <text x="478" y="144" fontSize="10.5" fill="#0369A1">P(s&apos;_4|s,a_2), r</text>

      {/* Level 2 nodes V(s') */}
      {[
        { x: 90, lbl: "s'_1" },
        { x: 240, lbl: "s'_2" },
        { x: 360, lbl: "s'_3" },
        { x: 510, lbl: "s'_4" },
      ].map((n) => (
        <g key={n.lbl}>
          <circle cx={n.x} cy="184" r="16" fill="#E0F2FE" stroke="#0284C7" strokeWidth="2" />
          <text x={n.x} y="188" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#0C4A6E">{n.lbl}</text>
        </g>
      ))}
    </svg>
  </DiagramFrame>
);

/** Ch03: 广义策略迭代（GPI）双向逼近图 */
export const GpiDiagram: React.FC = () => (
  <DiagramFrame
    title="图 3.1 · 广义策略迭代（GPI）统一视角：评估与改进的协同螺旋"
    caption="几乎所有强化学习算法（DP、SARSA、Q-Learning、Actor-Critic、PPO）都在两条线之间交替折返：一方面把价值函数 V 拉向当前策略的真实价值（评估），另一方面把策略 π 拉向当前价值的贪心方向（改进），最终在交点 (V*, π*) 达成唯一平衡。"
  >
    <svg viewBox="0 0 600 185" className="w-full max-w-[720px] h-auto">
      <defs>
        <marker id="gpi-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
        </marker>
      </defs>
      {/* Two converging lines representing V = V^pi and pi = greedy(V) */}
      <line x1="60" y1="150" x2="510" y2="92" stroke="#0284C7" strokeWidth="2.5" />
      <line x1="60" y1="35" x2="510" y2="92" stroke="#D97706" strokeWidth="2.5" />
      <text x="85" y="28" fontSize="11.5" fontWeight="700" fill="#B45309">策略最优线：π = greedy(V)</text>
      <text x="85" y="168" fontSize="11.5" fontWeight="700" fill="#0369A1">价值精确线：V = V^π</text>

      {/* Zig-zag path */}
      <polyline
        fill="none"
        stroke="#334155"
        strokeWidth="2"
        strokeDasharray="4 2"
        points="120,142 165,49 235,127 290,65 365,110 420,81 495,92"
        markerEnd="url(#gpi-arr)"
      />
      <text x="150" y="96" fontSize="10.5" fill="#334155">改进 ↑</text>
      <text x="208" y="96" fontSize="10.5" fill="#334155">评估 ↓</text>

      {/* Optimal intersection */}
      <circle cx="510" cy="92" r="10" fill="#10B981" stroke="#065F46" strokeWidth="2" />
      <text x="530" y="88" fontSize="12.5" fontWeight="700" fill="#065F46">全局最优</text>
      <text x="530" y="105" fontSize="11.5" fontFamily="monospace" fill="#047857">(V*, π*)</text>
    </svg>
  </DiagramFrame>
);

/** Ch07: Actor-Critic 协同架构图 */
export const ActorCriticDiagram: React.FC = () => (
  <DiagramFrame
    title="图 7.1 · Actor-Critic（演员-评论家）协同更新机制"
    caption="Actor（策略网络 π_θ）负责做动作决策，Critic（价值网络 V_φ）负责评估当前状态有多好并计算 TD 优势信号 A_t / δ_t；这个低方差优势信号同时用来指导 Actor 更新策略，也用于 Critic 自身回归修正。"
  >
    <svg viewBox="0 0 620 205" className="w-full max-w-[760px] h-auto">
      <defs>
        <marker id="ac-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
        </marker>
      </defs>

      {/* Env */}
      <rect x="20" y="72" width="128" height="62" rx="12" fill="#E0F2FE" stroke="#0284C7" strokeWidth="2" />
      <text x="84" y="98" textAnchor="middle" fontSize="13" fontWeight="700" fill="#0C4A6E">环境 Env</text>
      <text x="84" y="117" textAnchor="middle" fontSize="11" fill="#0369A1">输出 s_t, r_t, s_(t+1)</text>

      {/* Actor */}
      <rect x="225" y="16" width="175" height="62" rx="12" fill="#FEF3C7" stroke="#D97706" strokeWidth="2" />
      <text x="312" y="42" textAnchor="middle" fontSize="13" fontWeight="700" fill="#78350F">Actor（策略网络 π_θ）</text>
      <text x="312" y="61" textAnchor="middle" fontSize="11" fill="#92400E">采样动作 a_t ~ π_θ(·|s_t)</text>

      {/* Critic */}
      <rect x="225" y="128" width="175" height="62" rx="12" fill="#EDE9FE" stroke="#7C3AED" strokeWidth="2" />
      <text x="312" y="154" textAnchor="middle" fontSize="13" fontWeight="700" fill="#4C1D95">Critic（价值网络 V_φ）</text>
      <text x="312" y="173" textAnchor="middle" fontSize="11" fill="#5B21B6">估计状态价值 V_φ(s_t)</text>

      {/* TD / GAE Box */}
      <rect x="462" y="72" width="142" height="62" rx="12" fill="#ECFDF5" stroke="#059669" strokeWidth="2" />
      <text x="533" y="96" textAnchor="middle" fontSize="12" fontWeight="700" fill="#065F46">优势信号 Â_t (GAE)</text>
      <text x="533" y="115" textAnchor="middle" fontSize="10.5" fontFamily="monospace" fill="#047857">δ_t = r + γV(s&apos;) - V(s)</text>

      {/* Arrows */}
      <path d="M 148 92 L 221 55" fill="none" stroke="#475569" strokeWidth="2" markerEnd="url(#ac-arr)" />
      <path d="M 148 114 L 221 152" fill="none" stroke="#475569" strokeWidth="2" markerEnd="url(#ac-arr)" />
      <path d="M 225 32 L 84 32 L 84 68" fill="none" stroke="#D97706" strokeWidth="2" markerEnd="url(#ac-arr)" />
      <text x="148" y="25" fontSize="10.5" fontWeight="600" fill="#B45309">执行动作 a_t</text>

      <path d="M 400 159 L 458 116" fill="none" stroke="#7C3AED" strokeWidth="2" markerEnd="url(#ac-arr)" />
      <path d="M 533 72 L 533 47 L 404 47" fill="none" stroke="#059669" strokeWidth="2.2" markerEnd="url(#ac-arr)" />
      <text x="470" y="39" fontSize="10.5" fontWeight="700" fill="#047857">指导 Actor 梯度</text>

      <path d="M 533 134 L 533 172 L 404 172" fill="none" stroke="#059669" strokeWidth="2" strokeDasharray="4 3" markerEnd="url(#ac-arr)" />
      <text x="470" y="188" fontSize="10.5" fill="#047857">MSE 修正 Critic</text>
    </svg>
  </DiagramFrame>
);

/** Ch09: RLHF 四模型协同架构图 */
export const RlhfArchitectureDiagram: React.FC = () => (
  <DiagramFrame
    title="图 9.1 · 经典 RLHF (PPO) 四大模型协同与逐 Token KL 惩罚数据流"
    caption="传统 RLHF 需同时维护 4 个大型 Transformer：可训练的 Actor 与 Critic，以及参数冻结的 SFT Reference 与 Reward Model。每个 Token 产生 KL 惩罚，序列末尾叠加 RM 标量打分，共同驱动 PPO 更新。"
  >
    <svg viewBox="0 0 650 220" className="w-full max-w-[780px] h-auto">
      <defs>
        <marker id="rlhf-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
        </marker>
      </defs>

      {/* Prompt */}
      <rect x="12" y="88" width="84" height="44" rx="10" fill="#F5F5F4" stroke="#78716C" strokeWidth="1.8" />
      <text x="54" y="114" textAnchor="middle" fontSize="12" fontWeight="700" fill="#292524">Prompt x</text>

      {/* Actor */}
      <rect x="130" y="20" width="150" height="52" rx="10" fill="#FEF3C7" stroke="#D97706" strokeWidth="2" />
      <text x="205" y="42" textAnchor="middle" fontSize="12" fontWeight="700" fill="#78350F">1. Actor π_θ (训练)</text>
      <text x="205" y="60" textAnchor="middle" fontSize="10.5" fill="#92400E">生成回复 y, 算 log π_θ</text>

      {/* Ref */}
      <rect x="130" y="88" width="150" height="44" rx="10" fill="#F1F5F9" stroke="#64748B" strokeWidth="1.8" strokeDasharray="4 2" />
      <text x="205" y="107" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#334155">2. Ref π_ref (冻结)</text>
      <text x="205" y="123" textAnchor="middle" fontSize="10" fill="#64748B">计算基准 log π_ref(y|x)</text>

      {/* RM */}
      <rect x="130" y="150" width="150" height="48" rx="10" fill="#FCE7F3" stroke="#DB2777" strokeWidth="1.8" strokeDasharray="4 2" />
      <text x="205" y="171" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#831843">3. RM r_φ (冻结)</text>
      <text x="205" y="187" textAnchor="middle" fontSize="10" fill="#9D174D">对完整 (x, y) 给标量分</text>

      {/* Total Reward */}
      <rect x="330" y="76" width="156" height="68" rx="12" fill="#ECFDF5" stroke="#059669" strokeWidth="2" />
      <text x="408" y="99" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#065F46">合成对齐奖励 R_total</text>
      <text x="408" y="118" textAnchor="middle" fontSize="10.5" fontFamily="monospace" fill="#047857">r_φ(x,y) - β·KL(π||π_ref)</text>
      <text x="408" y="134" textAnchor="middle" fontSize="9.5" fill="#065F46">防止 Reward Hacking</text>

      {/* Critic + PPO */}
      <rect x="518" y="20" width="120" height="60" rx="10" fill="#E0F2FE" stroke="#0284C7" strokeWidth="2" />
      <text x="578" y="45" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0C4A6E">PPO-Clip 更新</text>
      <text x="578" y="64" textAnchor="middle" fontSize="10" fill="#0369A1">回传更新 Actor</text>

      <rect x="518" y="138" width="120" height="58" rx="10" fill="#EDE9FE" stroke="#7C3AED" strokeWidth="2" />
      <text x="578" y="162" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#4C1D95">4. Critic V_ψ (训练)</text>
      <text x="578" y="180" textAnchor="middle" fontSize="10" fill="#5B21B6">逐 Token 算 GAE Â_t</text>

      {/* Lines */}
      <path d="M 96 100 L 126 46" fill="none" stroke="#475569" strokeWidth="1.8" markerEnd="url(#rlhf-arr)" />
      <path d="M 96 110 L 126 110" fill="none" stroke="#475569" strokeWidth="1.8" markerEnd="url(#rlhf-arr)" />
      <path d="M 96 120 L 126 170" fill="none" stroke="#475569" strokeWidth="1.8" markerEnd="url(#rlhf-arr)" />

      <path d="M 280 54 L 326 94" fill="none" stroke="#D97706" strokeWidth="1.8" markerEnd="url(#rlhf-arr)" />
      <path d="M 280 110 L 326 110" fill="none" stroke="#64748B" strokeWidth="1.8" markerEnd="url(#rlhf-arr)" />
      <path d="M 280 174 L 326 128" fill="none" stroke="#DB2777" strokeWidth="1.8" markerEnd="url(#rlhf-arr)" />

      <path d="M 486 100 L 514 60" fill="none" stroke="#059669" strokeWidth="2" markerEnd="url(#rlhf-arr)" />
      <path d="M 486 120 L 514 158" fill="none" stroke="#7C3AED" strokeWidth="2" markerEnd="url(#rlhf-arr)" />
      <path d="M 578 138 L 578 84" fill="none" stroke="#7C3AED" strokeWidth="2" markerEnd="url(#rlhf-arr)" />
    </svg>
  </DiagramFrame>
);

/** Ch10: DPO 离线偏好训练架构图 */
export const DpoPipelineDiagram: React.FC = () => (
  <DiagramFrame
    title="图 10.1 · DPO 偏好优化架构：仅 2 个模型，无需在线采样与 Reward Model"
    caption="给定离线偏好三元组 (x, y_w, y_l)，策略模型 π_θ 与冻结参考模型 π_ref 并行前向计算好/坏回复的条件对数概率之和，直接合成隐式奖励边际并反向传播更新 π_θ（工业界常提前缓存 π_ref 的 logp 以省去参考模型显存）。"
  >
    <svg viewBox="0 0 650 195" className="w-full max-w-[780px] h-auto">
      <defs>
        <marker id="dpo-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
        </marker>
      </defs>

      {/* Dataset */}
      <rect x="14" y="64" width="124" height="68" rx="12" fill="#F5F5F4" stroke="#78716C" strokeWidth="1.8" />
      <text x="76" y="88" textAnchor="middle" fontSize="12" fontWeight="700" fill="#292524">偏好数据集 D</text>
      <text x="76" y="106" textAnchor="middle" fontSize="10.5" fontFamily="monospace" fill="#57534E">(x, y_w, y_l)</text>
      <text x="76" y="122" textAnchor="middle" fontSize="10" fill="#78716C">静态/迭代偏好对</text>

      {/* Actor */}
      <rect x="166" y="18" width="200" height="62" rx="12" fill="#FEF3C7" stroke="#D97706" strokeWidth="2" />
      <text x="266" y="42" textAnchor="middle" fontSize="12" fontWeight="700" fill="#78350F">策略模型 π_θ（训练）</text>
      <text x="266" y="62" textAnchor="middle" fontSize="9.8" fontFamily="monospace" fill="#92400E">log π_θ(y_w|x), log π_θ(y_l|x)</text>

      {/* Ref */}
      <rect x="166" y="114" width="200" height="62" rx="12" fill="#F1F5F9" stroke="#64748B" strokeWidth="1.8" strokeDasharray="4 2" />
      <text x="266" y="138" textAnchor="middle" fontSize="12" fontWeight="700" fill="#334155">参考模型 π_ref（冻结）</text>
      <text x="266" y="158" textAnchor="middle" fontSize="9.8" fontFamily="monospace" fill="#64748B">log π_ref(y_w|x), log π_ref(y_l|x)</text>

      {/* Implicit Reward & Loss */}
      <rect x="404" y="48" width="234" height="100" rx="14" fill="#ECFDF5" stroke="#059669" strokeWidth="2" />
      <text x="521" y="73" textAnchor="middle" fontSize="12" fontWeight="700" fill="#065F46">隐式奖励差值与 DPO 损失</text>
      <text x="521" y="94" textAnchor="middle" fontSize="10.2" fontFamily="monospace" fill="#047857">r̂_w - r̂_l = β(Δlog π_w - Δlog π_l)</text>
      <text x="521" y="114" textAnchor="middle" fontSize="10.2" fontFamily="monospace" fill="#065F46">L_DPO = -log σ(r̂_w - r̂_l)</text>
      <text x="521" y="135" textAnchor="middle" fontSize="10" fill="#047857">反向传播仅更新 π_θ（省去 Critic 与 RM）</text>

      {/* Arrows */}
      <path d="M 138 86 L 162 52" fill="none" stroke="#475569" strokeWidth="1.8" markerEnd="url(#dpo-arr)" />
      <path d="M 138 110 L 162 144" fill="none" stroke="#475569" strokeWidth="1.8" markerEnd="url(#dpo-arr)" />
      <path d="M 366 49 L 400 84" fill="none" stroke="#D97706" strokeWidth="2" markerEnd="url(#dpo-arr)" />
      <path d="M 366 145 L 400 114" fill="none" stroke="#64748B" strokeWidth="1.8" markerEnd="url(#dpo-arr)" />
    </svg>
  </DiagramFrame>
);

/** Ch11: GRPO + RLVR 无 Critic 组采样推理训练流水线 */
export const GrpoPipelineDiagram: React.FC = () => (
  <DiagramFrame
    title="图 11.1 · GRPO + RLVR 端到端推理训练流水线（DeepSeek-R1 范式）"
    caption="彻底取消 Critic 与 Reward Model：每个 Prompt 经推理引擎并行生成 G 条思维链，由确定性规则验证器打分并在组内 Z-Score 归一化得出相对优势 Â_i，再与冻结 π_ref 计算 Schulman k3 KL 正则共同更新策略。"
  >
    <svg viewBox="0 0 660 205" className="w-full max-w-[790px] h-auto">
      <defs>
        <marker id="grpo-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
        </marker>
      </defs>

      {/* Prompt */}
      <rect x="10" y="72" width="78" height="58" rx="10" fill="#F5F5F4" stroke="#78716C" strokeWidth="1.8" />
      <text x="49" y="97" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#292524">题目 q</text>
      <text x="49" y="114" textAnchor="middle" fontSize="9.5" fill="#57534E">数学/代码</text>

      {/* Rollout */}
      <rect x="114" y="42" width="128" height="118" rx="12" fill="#FEF3C7" stroke="#D97706" strokeWidth="2" />
      <text x="178" y="65" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#78350F">并行组采样 π_old</text>
      <text x="178" y="84" textAnchor="middle" fontSize="10" fontFamily="monospace" fill="#92400E">o_1: &lt;think&gt;...&lt;/ans&gt;</text>
      <text x="178" y="102" textAnchor="middle" fontSize="10" fontFamily="monospace" fill="#92400E">o_2: &lt;think&gt;...&lt;/ans&gt;</text>
      <text x="178" y="119" textAnchor="middle" fontSize="10" fill="#B45309">⋮ (共 G 条)</text>
      <text x="178" y="138" textAnchor="middle" fontSize="10" fontFamily="monospace" fill="#92400E">o_G: &lt;think&gt;...&lt;/ans&gt;</text>

      {/* Rule Verifier */}
      <rect x="272" y="22" width="146" height="72" rx="12" fill="#ECFDF5" stroke="#059669" strokeWidth="2" />
      <text x="345" y="45" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#065F46">规则验证器 (0 显存)</text>
      <text x="345" y="63" textAnchor="middle" fontSize="10" fill="#047857">答案等价 + 标签格式</text>
      <text x="345" y="80" textAnchor="middle" fontSize="10" fontFamily="monospace" fill="#065F46">r_1, r_2, ..., r_G</text>

      {/* Frozen Ref */}
      <rect x="272" y="118" width="146" height="62" rx="12" fill="#F1F5F9" stroke="#64748B" strokeWidth="1.8" strokeDasharray="4 2" />
      <text x="345" y="142" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#334155">参考模型 π_ref（冻结）</text>
      <text x="345" y="162" textAnchor="middle" fontSize="10" fontFamily="monospace" fill="#64748B">Schulman k3 KL 正则</text>

      {/* Group Advantage & Update */}
      <rect x="450" y="42" width="198" height="118" rx="14" fill="#E0F2FE" stroke="#0284C7" strokeWidth="2" />
      <text x="549" y="66" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0C4A6E">组内相对优势 + GRPO 更新</text>
      <text x="549" y="88" textAnchor="middle" fontSize="10.5" fontFamily="monospace" fill="#0369A1">Â_i = (r_i - mean) / std</text>
      <text x="549" y="109" textAnchor="middle" fontSize="10" fontFamily="monospace" fill="#0C4A6E">Clip(r_it·Â_i) - β·D_KL^k3</text>
      <text x="549" y="132" textAnchor="middle" fontSize="10" fill="#0369A1">仅更新策略 π_θ（省去 Critic！）</text>
      <text x="549" y="148" textAnchor="middle" fontSize="9.5" fill="#0284C7">显存较 PPO 下降 ~50%</text>

      {/* Arrows */}
      <path d="M 88 101 L 110 101" fill="none" stroke="#475569" strokeWidth="1.8" markerEnd="url(#grpo-arr)" />
      <path d="M 242 78 L 268 62" fill="none" stroke="#059669" strokeWidth="1.8" markerEnd="url(#grpo-arr)" />
      <path d="M 242 124 L 268 144" fill="none" stroke="#64748B" strokeWidth="1.8" markerEnd="url(#grpo-arr)" />
      <path d="M 418 58 L 446 84" fill="none" stroke="#059669" strokeWidth="2" markerEnd="url(#grpo-arr)" />
      <path d="M 418 149 L 446 122" fill="none" stroke="#64748B" strokeWidth="1.8" markerEnd="url(#grpo-arr)" />
    </svg>
  </DiagramFrame>
);
