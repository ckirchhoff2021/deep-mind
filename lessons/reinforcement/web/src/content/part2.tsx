import React from 'react';
import { M, FormulaBox, DerivationBox } from '../components/Math';
import { Callout } from '../components/Callout';
import { CodeBlock } from '../components/CodeBlock';
import { QuizBlock } from '../components/QuizBlock';
import { AlgorithmBox } from '../components/AlgorithmBox';
import { WorkedExample } from '../components/WorkedExample';
import { GpiDiagram } from '../components/Diagrams';
import { DpGridLab } from '../labs/DpGridLab';
import { McTdLab } from '../labs/McTdLab';
import { CliffLab } from '../labs/CliffLab';
import ch03Code from '@code/ch03_dp.py?raw';
import ch04Code from '@code/ch04_mc_td.py?raw';
import ch05Code from '@code/ch05_sarsa_qlearning.py?raw';

/* ============================================================================
 * 第 3 章：动态规划：策略迭代、价值迭代、修正策略迭代与 GPI（深度详实版）
 * ============================================================================ */
export const Ch03Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：动态规划为何适用 MDP？——最优子结构与重叠子问题">
      <p>
        算法导论告诉我们，一个问题能用<strong>动态规划（Dynamic Programming, DP）</strong>求解，必须满足两大条件：① <strong>最优子结构</strong>（贝尔曼最优方程正是将全局最优解拆成“第一步 + 剩余子问题最优解”）；② <strong>重叠子问题</strong>（无数条不同路径都会反复经过同一个状态 <M tex="s'" />，把 <M tex="V(s')" /> 缓存起来复用即可避免指数爆炸）。
      </p>
      <p>
        尽管 DP 假设已知完整环境模型 <M tex="(P, R)" />，但它确立了整门强化学习的统一架构——<strong>广义策略迭代（GPI）</strong>。
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">3.1 策略迭代（PI）与策略改进定理严格证明</h2>
    <p>
      策略迭代交替执行<strong>策略评估</strong>（固定 <M tex="\pi_k" /> 反复应用贝尔曼期望算子 <M tex="\mathcal{T}^{\pi_k}" /> 求出精确 <M tex="V^{\pi_k}" />）与<strong>策略改进</strong>（对所有状态贪心更新 <M tex="\pi_{k+1}(s) = \arg\max_a Q^{\pi_k}(s,a)" />）。
    </p>

    <DerivationBox
      title="逐行证明：策略改进定理（Policy Improvement Theorem）"
      intro={<>设新贪心策略 <M tex="\pi'(s) = \arg\max_a Q^\pi(s, a)" />，显然对任意状态 <M tex="s" /> 满足 <M tex="Q^\pi(s, \pi'(s)) \ge Q^\pi(s, \pi(s)) = V^\pi(s)" />。</>}
      steps={[
        {
          label: '展开一步转移并用同一不等式放缩下一步状态价值',
          tex: 'V^\\pi(s) \\le Q^\\pi(s, \\pi\'(s)) = \\mathbb{E}_{\\pi\'} \\big[ R_{t+1} + \\gamma V^\\pi(S_{t+1}) \\mid S_t = s \\big] \\le \\mathbb{E}_{\\pi\'} \\big[ R_{t+1} + \\gamma Q^\\pi(S_{t+1}, \\pi\'(S_{t+1})) \\mid S_t = s \\big]',
        },
        {
          label: '持续递归展开至无穷远期，即得新策略的真实价值',
          tex: 'V^\\pi(s) \\le \\mathbb{E}_{\\pi\'} \\big[ R_{t+1} + \\gamma R_{t+2} + \\gamma^2 R_{t+3} + \\cdots \\mid S_t = s \\big] = V^{\\pi\'}(s)',
        },
      ]}
      conclusion={<>因为有限 MDP 仅有有限个确定性策略（至多 <M tex="|\mathcal{A}|^{|\mathcal{S}|}" /> 个）且每步单调不降，策略迭代必在有限步内停止；停止时恰满足贝尔曼最优方程，保证到达全局最优 <M tex="\pi^*" />。更惊人的是，在数值优化视角下<strong>策略迭代等价于求解非线性贝尔曼最优方程的半光滑牛顿法（Newton-Raphson Method）</strong>，因此呈局部<strong>超线性/二次收敛</strong>，实证中哪怕上万状态往往 5~10 轮外循环即完全收敛！</>}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">3.2 价值迭代（VI）、γ-压缩映射与修正策略迭代（MPI）</h2>
    <p>
      策略迭代每轮都要耗费大量扫描把策略评估算到 <M tex="10^{-8}" /> 精度；<strong>价值迭代（VI）</strong>则干脆每轮只评估 <strong>1 步</strong>并立即套用 <M tex="\max_a" />。更一般地，如果每轮策略改进前只做 <strong><M tex="m" /> 次评估扫描</strong>，就得到了统一二者的<strong>修正策略迭代（Modified Policy Iteration, Puterman）</strong>：<M tex="m=1" /> 即价值迭代，<M tex="m=\infty" /> 即策略迭代！
    </p>

    <FormulaBox
      title="贝尔曼最优算子与 γ-压缩映射收敛界"
      tex="\begin{aligned}
(\mathcal{T}^* V)(s) &\triangleq \max_{a \in \mathcal{A}} \sum_{s'} P(s' \mid s, a)\Big[R(s, a, s') + \gamma V(s')\Big] \\[8pt]
\|\mathcal{T}^* U - \mathcal{T}^* V\|_\infty &\le \gamma \|U - V\|_\infty \;\Longrightarrow\; \|V_k - V^*\|_\infty \le \gamma^k \|V_0 - V^*\|_\infty \\[8pt]
\text{停止误差上界:}\quad \|V_k - V^*\|_\infty &\le \frac{\gamma}{1-\gamma}\|V_k - V_{k-1}\|_\infty
\end{aligned}"
      symbols={[
        { tex: '\\gamma^k \\text{ 线性收敛}', meaning: '价值迭代每扫一轮误差最多乘以 γ；当 γ=0.99 时需要约 460 轮误差才缩小 100 倍，此时策略迭代优势明显', color: 'amber' },
        { tex: '\\frac{\\gamma}{1-\\gamma}\\|V_k - V_{k-1}\\|_\\infty', meaning: '工程实用停机准则：用相邻两轮的最大差值 Δ = ||V_k - V_{k-1}||_∞ 即可严格控制离未知真值 V* 的绝对误差！', color: 'emerald' },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">3.3 广义策略迭代（GPI）与异步加速技巧</h2>
    <GpiDiagram />
    <p>
      除了同步全表扫描（每轮把整张旧表复制一份算新表），工业动态规划还广泛采用三类<strong>异步 DP（Asynchronous DP）</strong>大幅提速：
    </p>
    <ul className="list-disc pl-6 space-y-1.5 text-sm">
      <li><strong>就地更新（In-Place DP）</strong>：直接在原数组 <M tex="V(s)" /> 上覆盖写入，后续状态立刻用上同一轮刚刚更新的新值，通常可省一半迭代次数。</li>
      <li><strong>优先级扫描（Prioritized Sweeping）</strong>：维护一个优先队列，总是优先更新贝尔曼残差 <M tex="|\mathcal{T}^* V(s) - V(s)|" /> 最大的状态及其前驱状态，把算力集中在“信息刚传到的波前”。</li>
      <li><strong>实时动态规划（RTDP）</strong>：只对智能体真实轨迹高频经过的状态做贝尔曼备份，彻底忽略永远走不到的死角状态。</li>
    </ul>

    <WorkedExample title="手算演练：1×3 迷你走廊中价值迭代前 3 轮的数值传播（γ=0.9，无滑移）" summary="亲眼见证同步扫描 vs 就地更新的传播速度差异">
      <p>走廊共 3 格：<code>[S₀] — [S₁] — [终点 G, 进入得 +10]</code>，普通移动奖励 <M tex="0" />，初始 <M tex="V_0 = [0,\, 0,\, 0]" />：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li><strong>同步更新第 1 轮</strong>：<M tex="S_1" /> 向右一步即达终点得 <M tex="+10" />，故 <M tex="V_1(S_1) = 10.0" />；而 <M tex="S_0" /> 读到旧值 <M tex="V_0(S_1)=0" />，故 <M tex="V_1(S_0)=0.0" />。</li>
        <li><strong>同步更新第 2 轮</strong>：<M tex="S_0" /> 吸收 <M tex="V_1(S_1)=10.0" />，得 <M tex="V_2(S_0) = 0.9 \times 10.0 = \mathbf{9.0}" />。</li>
        <li><strong>就地更新（逆序 <M tex="S_1 \to S_0" />）</strong>：算完 <M tex="V(S_1)=10.0" /> 立刻覆盖内存，紧接着算 <M tex="S_0" /> 直接得 <M tex="9.0" />——<strong>1 轮扫描直接收敛</strong>！</li>
      </ul>
    </WorkedExample>

    <AlgorithmBox
      title="Algorithm 2 · 价值迭代（Value Iteration）标准伪代码"
      inputs={<>完整 MDP 模型 <M tex="P(s'|s,a),\, R(s,a,s')" />，折扣因子 <M tex="\gamma < 1" />，收敛阈值 <M tex="\theta > 0" /></>}
      steps={[
        { content: <><strong>Initialize：</strong>对所有非终止状态初始化 <M tex="V(s) \leftarrow 0" />（终止状态恒为 <M tex="0" />）</> },
        { content: <><strong>Repeat：</strong></> },
        { indent: 1, content: <><M tex="\Delta \leftarrow 0" /></> },
        { indent: 1, content: <><strong>For</strong> 每个非终止状态 <M tex="s \in \mathcal{S}" /> <strong>do</strong>:</> },
        { indent: 2, content: <><M tex="v_{\text{old}} \leftarrow V(s)" />；<M tex="V(s) \leftarrow \max_{a \in \mathcal{A}} \sum_{s'} P(s'|s,a)\big[R(s,a,s') + \gamma V(s')\big]" /></> },
        { indent: 2, content: <><M tex="\Delta \leftarrow \max\big(\Delta,\; |v_{\text{old}} - V(s)|\big)" /></> },
        { content: <><strong>Until</strong> <M tex="\Delta < \theta" />；输出最优策略 <M tex="\pi^*(s) = \arg\max_a \sum_{s'} P(s'|s,a)\big[R(s,a,s') + \gamma V(s')\big]" /></> },
      ]}
    />

    <DpGridLab />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">3.4 配套 Python 代码实现</h2>
    <CodeBlock
      code={ch03Code}
      filename="code/ch03_dp.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch03_dp.py"
      summary="在 4×4 滑移网格世界完整实现策略迭代（PI）与价值迭代（VI），打印最优价值热图与最优策略箭头场，并验证两者收敛到完全一致的最优解。"
    />

    <QuizBlock
      chapterId="ch03"
      onComplete={onQuizComplete}
      questions={[
        {
          question: '为什么在 γ 非常接近 1（如 γ=0.99）时，策略迭代（PI）的外层迭代轮数远少于价值迭代（VI）？',
          options: [
            '因为策略迭代不需要计算期望',
            '因为价值迭代误差按 γ^k 线性衰减（γ=0.99 时极慢），而策略迭代在数值上等价于半光滑牛顿法，呈局部超线性/二次收敛',
            '因为策略迭代忽略了折扣因子 γ',
          ],
          answerIndex: 1,
          explanation: '策略迭代每轮通过精确求解当前策略价值做出大幅全局跳跃，往往几轮即可锁定最优策略；折中的修正策略迭代（MPI）每轮只做 m 次评估，兼顾两者之长。',
        },
        {
          question: '在价值迭代中，如果相邻两轮的最大差值 Δ = ||V_k - V_{k-1}||_∞ 已经很小，我们如何估计当前 V_k 离未知真值 V* 的最大误差？',
          options: [
            '误差一定小于 Δ 本身',
            '由压缩映射性质严格保证 ||V_k - V*||_∞ ≤ (γ / (1-γ)) · Δ',
            '无法估计，必须知道真值 V* 才能停止',
          ],
          answerIndex: 1,
          explanation: '利用三角不等式与等比级数求和 ||V_k - V*|| ≤ Σ_{j=1}^∞ γ^j ||V_k - V_{k-1}|| = (γ/(1-γ))Δ，这是工业 DP 求解器设定停止阈值的黄金公式。',
        },
      ]}
    />
  </article>
);

/* ============================================================================
 * 第 4 章：无模型预测：MC、TD、资格迹 TD(λ) 与重要性采样（深度详实版）
 * ============================================================================ */
export const Ch04Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：没有环境说明书时，样本如何替代全期望？">
      <p>
        现实中几乎拿不到转移概率 <M tex="P(s'|s,a)" />，因此进入<strong>无模型预测（Model-Free Prediction）</strong>：亲自在环境中采样轨迹 <M tex="\tau" /> 估计 <M tex="V^\pi(s)" />。
      </p>
      <p>
        <strong>蒙特卡洛（MC）</strong>用“整条轨迹走完后的真实回报 <M tex="G_t" />”当监督标签（无偏但高方差、且不依赖马尔可夫性）；<strong>时序差分（TD）</strong>则引入自举，每走一步立刻用 <M tex="R_{t+1} + \gamma V(S_{t+1})" /> 更新（低方差、在线学习、充分利用马尔可夫结构）。
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">4.1 MC vs TD(0)：更新规则与批更新最大似然本质</h2>

    <FormulaBox
      title="MC 与 TD(0) 更新目标与性质全维对照"
      tex="\begin{aligned}
\text{MC:}\quad & V(S_t) \leftarrow V(S_t) + \alpha \Big[\, \underbrace{G_t}_{\text{无偏, 高方差, 非自举}} - V(S_t) \,\Big] \\[8pt]
\text{TD(0):}\quad & V(S_t) \leftarrow V(S_t) + \alpha \Big[\, \underbrace{R_{t+1} + \gamma V(S_{t+1})}_{\text{初始有偏, 低方差, 单步自举}} - V(S_t) \,\Big]
\end{aligned}"
      symbols={[
        { tex: '\\text{First-Visit vs Every-Visit MC}', meaning: 'First-Visit 仅统计每回合首次经过 s 的回报（样本独立、严格无偏）；Every-Visit 每次经过均计入（略偏但渐近无偏且常方差更低）', color: 'amber' },
        { tex: '\\text{非马尔可夫鲁棒性}', meaning: '当环境存在隐藏状态（POMDP）时，MC 依然收敛到正确期望，而 TD(0) 因强依赖马尔可夫自举可能产生系统偏差', color: 'sky' },
      ]}
    />

    <Callout kind="derivation" title="经典思想实验（Sutton & Barto 例 6.4）：为何 TD 在马尔可夫环境统计效率碾压 MC？">
      <p>
        假设你一共只观测到 8 条短轨迹（<M tex="\gamma=1" />）：<strong>1 条</strong> <M tex="A \xrightarrow{0} B \xrightarrow{0} \text{终}" />，<strong>6 条</strong> <M tex="B \xrightarrow{+1} \text{终}" />，<strong>1 条</strong> <M tex="B \xrightarrow{0} \text{终}" />。重复用这 8 条数据批处理更新至收敛：
      </p>
      <p>
        · <strong>批处理 MC 算出 <M tex="V(A) = 0" /></strong>：它最小化的是训练集上的历史经验 MSE，完全无视了“A 之后会去到 B，而 B 有 75% 概率赢”的结构；<br />
        · <strong>批处理 TD(0) 算出 <M tex="V(A) = 0.75" /></strong>：严格收敛到<strong>最大似然马尔可夫模型（Certainty-Equivalence Estimate）</strong>的精确解！因此对未来未见新轨迹的预测误差远低于 MC。
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">4.2 统一谱系：n-Step TD、前向 λ-Return 与后向资格迹（Eligibility Traces）</h2>
    <p>
      前向视图的 <M tex="\text{TD}(\lambda)" /> 将所有 <M tex="n" />-Step 回报按 <M tex="(1-\lambda)\lambda^{n-1}" /> 加权平均，但前向视图仍需等到回合结束才知道未来奖励！<strong>资格迹（Eligibility Traces）</strong>给出了令人拍案叫绝的<strong>后向在线实现</strong>——为每个状态维护一条随时间衰减的“信用记忆迹” <M tex="E_t(s)" />：
    </p>

    <FormulaBox
      title="前向视图 λ-Return 与后向视图资格迹（在线实现多步信用分配）"
      tex="\begin{aligned}
\text{前向视图:}\quad G_t^\lambda &= (1 - \lambda)\sum_{n=1}^{\infty} \lambda^{n-1} G_{t:t+n} \\[8pt]
\text{后向资格迹:}\quad E_t(s) &= \gamma\lambda E_{t-1}(s) + \mathbb{I}(S_t = s) \\[8pt]
\text{在线全局更新:}\quad \forall s \in \mathcal{S},\quad V(s) &\leftarrow V(s) + \alpha\,\delta_t\,E_t(s), \qquad \delta_t = R_{t+1} + \gamma V(S_{t+1}) - V(S_t)
\end{aligned}"
      symbols={[
        { tex: 'E_t(s) \\text{ 的双重启发式}', meaning: '同时编码“高频启发式（访问越多迹越高）”与“近因启发式（刚访问过迹越高）”，当一步大惊喜 δ_t 发生时，按资格迹一次性把功劳/黑锅精确分摊给前面所有相关状态！', color: 'emerald' },
        { tex: '\\lambda = 0 \\text{ vs } \\lambda = 1', meaning: 'λ=0 时 E_t(s) 仅在当前状态为 1，精确退化为 TD(0)；λ=1 时在离线更新下严格等价于 Every-Visit MC！', color: 'violet' },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">4.3 异策略预测与重要性采样（为 PPO 与离线 RL 奠基）</h2>
    <p>
      如果我们手里的轨迹是用行为策略 <M tex="b(a|s)" /> 采来的，却想评估另一个目标策略 <M tex="\pi(a|s)" /> 的价值，就必须用<strong>重要性采样比（Importance Sampling Ratio）</strong>校正分布差异：
    </p>

    <FormulaBox
      title="轨迹重要性采样比：普通 IS（无偏但方差可无穷大）vs 加权 IS（有偏但方差有界）"
      tex="\begin{aligned}
\rho_{t:T-1} &= \prod_{k=t}^{T-1} \frac{\pi(A_k \mid S_k)}{b(A_k \mid S_k)} \\[8pt]
V_{\text{OIS}}(s) &= \frac{\sum_{i \in \mathcal{J}(s)} \rho_i G_i}{|\mathcal{J}(s)|}, \qquad V_{\text{WIS}}(s) = \frac{\sum_{i \in \mathcal{J}(s)} \rho_i G_i}{\sum_{i \in \mathcal{J}(s)} \rho_i}
\end{aligned}"
      symbols={[
        { tex: '\\prod_{k=t}^{T-1} \\frac{\\pi}{b}', meaning: '连乘项随轨迹长度呈指数级剧烈震荡！这正是第 8 章 PPO 仅做单步比率且强制 Clip 截断的直接数学教训', color: 'rose' },
        { tex: 'V_{\\text{WIS}}', meaning: '加权重要性采样虽有小样本偏差（偏向 b 的估计），但单样本估计值恒落在合法回报区间内、方差极低且渐近一致，工程中几乎总是优于普通 IS', color: 'sky' },
      ]}
    />

    <WorkedExample title="手算演练：同一条随机游走轨迹，MC 与 TD(0) 更新结果有何不同？" summary="设 α = 0.1, γ = 1.0，状态 A~E 初始估值全为 0.50">
      <p>假设第 1 回合采到轨迹：<M tex="C \to D \to E \to \text{右终点}(R=+1)" />（前两步奖励为 <M tex="0" />，终点价值恒为 <M tex="0" />）：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li>
          <strong>TD(0) 每走一步立刻自举更新</strong>：
          <M tex="C \to D" /> 时 <M tex="\delta = 0 + 0.50 - 0.50 = 0 \implies V(C)=0.50" />；
          <M tex="D \to E" /> 同理 <M tex="V(D)=0.50" />；
          <M tex="E \to \text{终点}" /> 时 <M tex="\delta = 1.0 + 0 - 0.50 = +0.50 \implies V(E) \leftarrow 0.50 + 0.1 \times 0.50 = \mathbf{0.55}" />。
        </li>
        <li>
          <strong>MC 等回合结束后一次性回传</strong>：整条轨迹真实回报 <M tex="G_C = G_D = G_E = 1.0" />，因此 <M tex="V(C),\, V(D),\, V(E)" /> 同时更新为 <M tex="0.50 + 0.1 \times (1.0 - 0.50) = \mathbf{0.55}" />。
        </li>
      </ul>
    </WorkedExample>

    <McTdLab />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">4.4 配套 Python 代码实现</h2>
    <CodeBlock
      code={ch04Code}
      filename="code/ch04_mc_td.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch04_mc_td.py"
      summary="在 Sutton & Barto 经典 5 状态随机游走环境（解析真值严格为 [1/6, 2/6, 3/6, 4/6, 5/6]）上对比 First-Visit MC、TD(0) 与 3-Step TD 的 RMSE 收敛速度。"
    />

    <QuizBlock
      chapterId="ch04"
      onComplete={onQuizComplete}
      questions={[
        {
          question: '在 TD(λ) 的后向视图中，资格迹 E_t(s) = γλ E_{t-1}(s) + I(S_t = s) 解决了什么核心问题？',
          options: [
            '把无模型预测变成了有模型规划',
            '在不等待回合结束的前提下，通过记录各状态“近期被访问的频次与新鲜度”，将当前单步 TD 误差 δ_t 在线实时回传分配给此前相关状态，实现在线多步信用分配',
            '彻底消除了学习率 α 的作用',
          ],
          answerIndex: 1,
          explanation: '前向 λ-Return 必须预知未来奖励才能算，无法在线更新；后向资格迹仅用 O(|S|) 衰减向量即可在每一步在线近似等价地完成信用分配。',
        },
        {
          question: '为什么在长轨迹上直接使用普通重要性采样（Ordinary IS）做 Off-Policy 评估极其危险？',
          options: [
            '因为普通 IS 是有偏估计',
            '因为轨迹重要性比 ρ_{t:T-1} 是多步策略概率比的连乘积，极易随轨迹长度呈指数级方差爆炸（甚至方差无穷大）',
            '因为普通 IS 要求行为策略和目标策略完全相同',
          ],
          answerIndex: 1,
          explanation: '只要轨迹长几十步，连乘比就会出现极少数样本权重几百万、其余样本权重为 0 的严重退化；这启发了加权 IS 以及后续 PPO 的单步截断机制。',
        },
      ]}
    />
  </article>
);

/* ============================================================================
 * 第 5 章：无模型控制：SARSA、Q-Learning、收敛理论与 Dyna-Q（深度详实版）
 * ============================================================================ */
export const Ch05Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：从预测迈向控制——为何必须学习 Q(s,a) 与 GLIE 条件？">
      <p>
        不知环境转移 <M tex="P" /> 时，单有 <M tex="V(s)" /> 无法贪心选动作，因此必须直接学习动作价值表 <M tex="Q(s, a)" />。但随之而来的是探索与收敛的矛盾：既要持续探索以免错过最优动作，最终又要收敛到确定性最优策略。<strong>GLIE（Greedy in the Limit with Infinite Exploration）</strong>给出严格要求：① 每个 <M tex="(s,a)" /> 被访问无穷次；② 随着训练推进，策略收敛至贪心策略（如 <M tex="\varepsilon_k = 1/k" />）。
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">5.1 TD 控制三剑客：SARSA、Q-Learning 与 Expected SARSA</h2>

    <FormulaBox
      title="SARSA（On-Policy）、Q-Learning（Off-Policy）与 Expected SARSA 对比"
      tex="\begin{aligned}
\text{SARSA:}\quad & Q(S_t, A_t) \leftarrow Q(S_t, A_t) + \alpha \Big[ R_{t+1} + \gamma \, Q(S_{t+1}, \color{#0284c7}{A_{t+1}}) - Q(S_t, A_t) \Big] \\[6pt]
\text{Q-Learning:}\quad & Q(S_t, A_t) \leftarrow Q(S_t, A_t) + \alpha \Big[ R_{t+1} + \gamma \, \color{#d97706}{\max_{a'} Q(S_{t+1}, a')} - Q(S_t, A_t) \Big] \\[6pt]
\text{Expected SARSA:}\quad & Q(S_t, A_t) \leftarrow Q(S_t, A_t) + \alpha \Big[ R_{t+1} + \gamma \, \color{#059669}{\sum_{a'} \pi(a' \mid S_{t+1}) Q(S_{t+1}, a')} - Q(S_t, A_t) \Big]
\end{aligned}"
      symbols={[
        { tex: '\\text{Robbins-Monro 收敛条件}', meaning: 'Watkins (1992) 严格证明：只要所有 (s,a) 被无穷次访问，且学习率满足 Σ α_t = ∞（能走任意远）与 Σ α_t² < ∞（噪声最终衰减为 0），表格 Q-Learning 以概率 1 收敛到 Q*！', color: 'emerald' },
        { tex: '\\text{Expected SARSA 的双重身份}', meaning: '当 π 为行为策略 ε-Greedy 时它是零下一步采样方差的 On-Policy 改进版（允许使用更大的 α=1.0 不震荡！）；当 π 设为纯贪心策略时，它精确退化为 Q-Learning！', color: 'sky' },
      ]}
    />

    <div className="my-5 rounded-xl border border-stone-200 bg-white overflow-hidden shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-stone-100/90 border-b border-stone-200 text-stone-700">
              <th className="py-2.5 px-3 font-bold">算法</th>
              <th className="py-2.5 px-3 font-bold">策略属性</th>
              <th className="py-2.5 px-3 font-bold">更新方差</th>
              <th className="py-2.5 px-3 font-bold">悬崖漫步在线表现</th>
              <th className="py-2.5 px-3 font-bold">部署时（ε=0）最优性</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 text-stone-700">
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">SARSA</td>
              <td className="py-2.5 px-3">On-Policy</td>
              <td className="py-2.5 px-3">较高（含 <M tex="A_{t+1}" /> 采样噪声）</td>
              <td className="py-2.5 px-3 text-emerald-700 font-medium">高（绕行安全上道）</td>
              <td className="py-2.5 px-3">次优（略绕远，除非 <M tex="\varepsilon \to 0" />）</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">Q-Learning</td>
              <td className="py-2.5 px-3">Off-Policy</td>
              <td className="py-2.5 px-3">中（有最大化正偏差）</td>
              <td className="py-2.5 px-3 text-rose-700">低（探索期不时掉崖 -100）</td>
              <td className="py-2.5 px-3 text-emerald-700 font-medium">理论最优（贴崖最短路）</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">Expected SARSA</td>
              <td className="py-2.5 px-3">通用（可 On/Off）</td>
              <td className="py-2.5 px-3 text-emerald-700 font-medium">极低（消去动作采样方差）</td>
              <td className="py-2.5 px-3 text-emerald-700 font-medium">极高且对大 <M tex="\alpha" /> 极稳</td>
              <td className="py-2.5 px-3">取决于目标策略 <M tex="\pi" /> 设定</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <WorkedExample title="手算演练（参考 HF Unit 2）：全 0 的 Q 表怎样一步步“学会”避开悬崖并找到终点？" summary="设 α = 0.5, γ = 0.9，亲手演算前两步 Q-Learning 更新">
      <p>初始整张 Q 表全为 <M tex="0" />。智能体站在终点左侧紧邻格 <M tex="s_{\text{near}}" />，旁边还有一格悬崖 <M tex="s_{\text{cliff}}" />：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li><strong>第 1 次探索</strong>：在 <M tex="s_{\text{near}}" /> 向右走进入终点（<M tex="R=+10,\,\text{done}=\text{True}" />），TD 目标为 <M tex="10 + 0.9 \times 0 = 10" />，更新 <M tex="Q(s_{\text{near}}, \to) \leftarrow 0 + 0.5 \times (10 - 0) = \mathbf{+5.0}" />。</li>
        <li><strong>第 2 次探索</strong>：在前一格 <M tex="s_{\text{prev}}" /> 向右走到 <M tex="s_{\text{near}}" />（<M tex="R=-1" />），查表得 <M tex="\max_a Q(s_{\text{near}}, a) = 5.0" />，TD 目标为 <M tex="-1 + 0.9 \times 5.0 = 3.5" />，更新 <M tex="Q(s_{\text{prev}}, \to) \leftarrow 0 + 0.5 \times (3.5 - 0) = \mathbf{+1.75}" />——终点信息成功向前传递一格！</li>
        <li><strong>若不慎踩入悬崖（<M tex="R=-100" />）</strong>：立即更新 <M tex="Q(s_{\text{edge}}, \downarrow) \leftarrow 0 + 0.5 \times (-100 - 0) = \mathbf{-50.0}" />，之后贪心策略绝不再主动向下迈出！</li>
      </ul>
    </WorkedExample>

    <AlgorithmBox
      title="Algorithm 3 · Q-Learning（Off-Policy TD 控制）标准伪代码"
      inputs={<>学习率 <M tex="\alpha \in (0, 1]" />，折扣因子 <M tex="\gamma" />，衰减探索率 <M tex="\varepsilon" /></>}
      steps={[
        { content: <><strong>Initialize：</strong>对所有 <M tex="(s, a)" /> 初始化 <M tex="Q(s, a) \leftarrow 0" />（终止状态恒为 <M tex="0" />）</> },
        { content: <><strong>For</strong> 回合 <M tex="\text{episode} = 1, 2, \dots, M" /> <strong>do</strong>:</> },
        { indent: 1, content: <>重置环境得到初始状态 <M tex="S" />；按 GLIE 计划更新当前探索率 <M tex="\varepsilon" /></> },
        { indent: 1, content: <><strong>While</strong> <M tex="S" /> 不是终止状态 <strong>do</strong>:</> },
        { indent: 2, content: <><strong>[行为策略]</strong> 用 <M tex="\varepsilon" />-Greedy 从 <M tex="Q(S, \cdot)" /> 中选择动作 <M tex="A" /></> },
        { indent: 2, content: <>执行动作 <M tex="A" />，观测即时奖励 <M tex="R" /> 与下一状态 <M tex="S'" /></> },
        { indent: 2, content: <><strong>[目标策略取 max]</strong> <M tex="y \leftarrow R + \gamma \max_{a'} Q(S', a')" />（若 <M tex="S'" /> 终止则仅 <M tex="R" />）</> },
        { indent: 2, content: <>更新 Q 表：<M tex="Q(S, A) \leftarrow Q(S, A) + \alpha \big(y - Q(S, A)\big)" />；令 <M tex="S \leftarrow S'" /></> },
      ]}
    />

    <CliffLab />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">5.2 最大化偏差、Double Q-Learning 与 Dyna-Q 规划融合</h2>
    <Callout kind="pitfall" title="最大化偏差（Maximization Bias）与 Double Q-Learning 解耦">
      <p>
        假设状态 <M tex="s'" /> 下有 10 个真实价值全为 <M tex="0" /> 的动作，但估计值带有零均值随机噪声。由 Jensen 不等式必然有
        <M tex="\mathbb{E}\!\left[\max_a \hat{Q}(s', a)\right] > \max_a \mathbb{E}\!\left[\hat{Q}(s', a)\right] = 0" />——用同一张带噪声的 Q 表既选最大又估值必然产生系统性高估！<strong>Double Q-Learning</strong> 维护两张独立表 <M tex="Q_1, Q_2" />，每步以 50% 概率执行：
        <M tex="Q_1(S,A) \leftarrow Q_1(S,A) + \alpha\big[R + \gamma Q_2(S', \arg\max_a Q_1(S', a)) - Q_1(S,A)\big]" />（反之对称更新 <M tex="Q_2" />），彻底解耦“选择”与“评估”！
      </p>
    </Callout>

    <Callout kind="connection" title="融合有模型规划与无模型学习：Dyna-Q（通向世界模型与 AlphaZero）">
      <p>
        真实环境交互极其昂贵（如真机机器人或昂贵仿真器）。<strong>Dyna-Q（Sutton, 1990）</strong>把 Model-Free Q-Learning 与 Model-Based 规划优雅结合：智能体每与真实环境交互 <strong>1 步</strong>，做两件事——① 直接做 1 次 Q-Learning 更新并把 <M tex="(S, A) \mapsto (R, S')" /> 记入内部环境模型 <M tex="\text{Model}(S, A)" />；② 在大脑内部随机抽取此前经历过的 <M tex="(S, A)" />，用内部模型“空想推演” <M tex="n" /> 步（如 <M tex="n=50" />）做模拟 Q-Learning 更新！这使样本效率提升一个数量级，也是当代 <strong>MuZero / Dreamer 世界模型</strong>的经典原型。
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">5.3 配套 Python 代码实现</h2>
    <CodeBlock
      code={ch05Code}
      filename="code/ch05_sarsa_qlearning.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch05_sarsa_qlearning.py"
      summary="在 4×12 CliffWalking 环境中分别训练 SARSA 与 Q-Learning 600 回合，输出在线训练回报对比，并在终端直观打印两条截然不同的贪心路径。"
    />

    <QuizBlock
      chapterId="ch05"
      onComplete={onQuizComplete}
      questions={[
        {
          question: 'Watkins 的表格 Q-Learning 收敛定理对学习率序列 {α_t} 提出了哪两条 Robbins-Monro 条件？',
          options: [
            'α_t 必须恒等于 1',
            'Σ α_t = ∞（确保能跨过任意大的初始误差）且 Σ α_t² < ∞（确保后期随机采样噪声最终归零）',
            'Σ α_t < 1 且 α_t 必须递增',
          ],
          answerIndex: 1,
          explanation: '例如 α_t = 1/t 恰好满足调和级数发散（Σ 1/t = ∞）且平方和收敛（Σ 1/t² = π²/6 < ∞），这是随机逼近理论的经典充分条件。',
        },
        {
          question: 'Expected SARSA 相比标准 SARSA 在悬崖漫步上为何能承受更大的学习率 α（甚至 α=1.0）而不剧烈震荡？',
          options: [
            '因为 Expected SARSA 用解析加权平均 Σ π(a\'|S\')Q(S\',a\') 替代了单次随机采样 A_{t+1}，彻底消除了下一步动作选择带来的方差',
            '因为 Expected SARSA 不做探索',
            '因为 Expected SARSA 每次只更新起点',
          ],
          answerIndex: 0,
          explanation: '在确定性转移环境（如悬崖漫步）中，一旦消去下一步动作的随机性，Expected SARSA 的目标完全无噪声，因此甚至可用 α=1.0 极速收敛！',
        },
        {
          question: 'Dyna-Q 如何利用极少的真实环境交互步数大幅加速 Q-Learning 收敛？',
          options: [
            '它把奖励全部乘以 100',
            '每真实交互 1 步同时学习一个内部环境模型，并在两次真实交互之间用内部模型做 n 步模拟规划（Planning）来复用经验',
            '它同时运行 100 个真实机器人',
          ],
          answerIndex: 1,
          explanation: 'Direct RL（直接从真实经验学）+ Model Learning + Planning（从模拟经验学）三者合一，构成 Model-Based RL 的经典蓝图。',
        },
      ]}
    />
  </article>
);
