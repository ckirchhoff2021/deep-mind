import React from 'react';
import { M, FormulaBox, DerivationBox } from '../components/Math';
import { Callout } from '../components/Callout';
import { CodeBlock } from '../components/CodeBlock';
import { QuizBlock } from '../components/QuizBlock';
import { AlgorithmBox } from '../components/AlgorithmBox';
import { WorkedExample } from '../components/WorkedExample';
import { RlLoopDiagram, BellmanBackupDiagram } from '../components/Diagrams';
import { BanditLab } from '../labs/BanditLab';
import { BellmanLab } from '../labs/BellmanLab';
import ch01Code from '@code/ch01_bandits.py?raw';
import ch02Code from '@code/ch02_mdp_bellman.py?raw';

/* ============================================================================
 * 第 1 章：强化学习全景框架与多臂老虎机（深度详实版）
 * ============================================================================ */
export const Ch01Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="核心思想：强化学习究竟在解决一类什么问题？">
      <p>
        机器学习通常分为三大范式：<strong>监督学习</strong>有逐样本标准答案，<strong>无监督学习</strong>寻找数据内在结构，而<strong>强化学习（Reinforcement Learning, RL）</strong>研究的是<strong>序贯试错决策（Sequential Decision Making under Uncertainty）</strong>——智能体没有每一步的“老师示范”，只能通过与环境持续交互、依据延迟且充满随机性的标量奖励（Reward），自主习得让长期累积收益最大化的策略。
      </p>
      <p>
        <strong>奖励假说（Reward Hypothesis, Sutton &amp; Barto）</strong>是整门学科的公理基石：<em>一切目标（Goals）都可以被形式化为最大化期望累积标量奖励</em>。从下围棋、双足机器人奔跑，到让大语言模型自主完成竞赛数学证明，无一例外都落在这个框架之内。
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">1.1 强化学习交互闭环与核心概念体系</h2>
    <p>
      在进入任何公式前，先建立完整的系统视角。下图展示了智能体与环境交互的标准闭环：每一步产生一条转移四元组 <M tex="(S_t, A_t, R_{t+1}, S_{t+1})" />，串联起来构成一条<strong>轨迹（Trajectory / Rollout）</strong> <M tex="\tau = (S_0, A_0, R_1, S_1, A_1, R_2, \dots)" />。
    </p>

    <RlLoopDiagram />

    <div className="my-6 grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-amber-800 uppercase tracking-wide">① State（完全状态）vs Observation（局部观测）</div>
        <p className="text-[13px] text-stone-700 leading-relaxed">
          <strong>状态 <M tex="S_t" /></strong>包含决定未来演化所需的全部环境信息，无任何隐藏变量（如围棋完整棋盘，构成 <strong>MDP</strong>）；<strong>观测 <M tex="O_t" /></strong>只是智能体传感器的局部视角（如扑克牌暗牌、游戏单帧画面，构成 <strong>POMDP</strong>）。实践中常用“堆叠历史 <M tex="k" /> 帧”或 RNN/Transformer 隐藏态将观测近似还原为完整状态。
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-sky-800 uppercase tracking-wide">② Episodic（回合制）vs Continuing（连续任务）</div>
        <p className="text-[13px] text-stone-700 leading-relaxed">
          <strong>回合制任务</strong>有明确终止状态（游戏通关/阵亡、LLM 输出 <code>&lt;EOS&gt;</code>），每次结束后环境重置；<strong>连续任务</strong>永无终点（服务器调度、量化做市、工业温控），必须使用折扣因子 <M tex="\gamma < 1" /> 保证无穷步总回报有界收敛。
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-violet-800 uppercase tracking-wide">③ Discrete（离散）vs Continuous（连续动作空间）</div>
        <p className="text-[13px] text-stone-700 leading-relaxed">
          <strong>离散动作</strong>有限可枚举（方向键、15 万词表 Token）；<strong>连续动作</strong>是实数向量（关节力矩、油门与转向角）。连续动作空间无法枚举 <M tex="\arg\max_a Q(s,a)" />，决定了必须采用策略梯度或 Actor-Critic 架构。
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-emerald-800 uppercase tracking-wide">④ 强化学习算法四大分类正交维度</div>
        <p className="text-[13px] text-stone-700 leading-relaxed">
          · <strong>Value-Based vs Policy-Based vs Actor-Critic</strong>（学价值、直接学策略、还是两者结合）<br />
          · <strong>Model-Free vs Model-Based</strong>（是否显式学习环境转移模型 <M tex="\hat{P}(s'|s,a)" /> 用于规划）<br />
          · <strong>On-Policy vs Off-Policy</strong>（采样策略与优化策略是否同一策略）<br />
          · <strong>Online vs Offline RL</strong>（能否实时与环境交互，还是只能从静态历史日志中学习，如 DPO）
        </p>
      </div>
    </div>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">1.2 多臂老虎机：增量均值与非平稳指数加权推导</h2>
    <p>
      完整 RL 有两大困难：① <strong>探索与利用权衡（Exploration vs. Exploitation）</strong>；② <strong>延迟奖励与状态转移</strong>。我们先剥离状态转移，研究只有 1 个状态的 <strong>K 臂老虎机（Multi-Armed Bandit）</strong>：共有 <M tex="K" /> 个动作，拉动动作 <M tex="a" /> 产生的真实期望奖励未知，记为 <M tex="q^*(a) = \mathbb{E}[R_t \mid A_t = a]" />，最优臂期望记为 <M tex="q^*(a^*) = \max_a q^*(a)" />。
    </p>
    <p>
      我们用<strong>累积遗憾（Cumulative Regret）</strong>度量一个算法从第 1 步到第 <M tex="T" /> 步因“没选最优臂”而损失的总期望收益：
    </p>

    <FormulaBox
      title="累积遗憾与动作价值估计"
      tex="\text{Regret}(T) = \sum_{t=1}^{T}\Big(q^*(a^*) - q^*(A_t)\Big) = \sum_{a=1}^{K} \Delta_a\,\mathbb{E}[N_T(a)], \qquad \Delta_a \triangleq q^*(a^*) - q^*(a)"
      symbols={[
        { tex: '\\Delta_a \\ge 0', meaning: '次优间隙（Suboptimality Gap）：动作 a 比最优臂平均少赚多少', color: 'rose' },
        { tex: 'N_T(a)', meaning: '前 T 步中拉动动作 a 的累计次数；好算法必须让次优臂的拉动次数增长极慢（O(ln T)）', color: 'sky' },
      ]}
    />

    <DerivationBox
      title="推导 1：平稳环境 O(1) 增量更新 vs 非平稳环境指数近因加权"
      steps={[
        {
          label: '样本均值化为 O(1) 内存增量递推（平稳环境步长 α_n = 1/n）',
          tex: 'Q_{n+1} = \\frac{1}{n}\\sum_{i=1}^{n} R_i = \\frac{1}{n}\\Big(R_n + (n-1)Q_n\\Big) = Q_n + \\frac{1}{n}\\big(R_n - Q_n\\big)',
        },
        {
          label: '若真实中奖率随时间漂移（非平稳环境），改用固定常数步长 α ∈ (0, 1] 并递归展开',
          tex: '\\begin{aligned}\nQ_{n+1} &= Q_n + \\alpha(R_n - Q_n) = \\alpha R_n + (1 - \\alpha) Q_n \\\\[6pt]\n&= (1 - \\alpha)^n Q_1 + \\sum_{i=1}^{n} \\alpha(1 - \\alpha)^{n-i} R_i\n\\end{aligned}',
          note: <>权重总和满足 <M tex="(1-\alpha)^n + \sum_{i=1}^n \alpha(1-\alpha)^{n-i} = 1" />，越早的陈旧样本权重以 <M tex="(1-\alpha)^{n-i}" /> 指数级衰减，这正是<strong>指数近因加权平均（Exponential Recency-Weighted Average）</strong>，也是整个 TD / Q-Learning 采用常数 <M tex="\alpha" /> 的根本原因！</>,
        },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">1.3 四大经典探索机制深度解析</h2>
    <p>
      如何平衡“继续拉当前最好的臂”与“去试试没摸透的臂”？业界和学术界演化出四类代表性机制：
    </p>
    <ol className="list-decimal pl-6 space-y-2.5 text-sm">
      <li>
        <strong><M tex="\varepsilon" />-Greedy 与衰减 <M tex="\varepsilon_t" /></strong>：固定 <M tex="\varepsilon" /> 带来 <M tex="O(T)" /> 线性遗憾；若按 <M tex="\varepsilon_t \propto 1/t" /> 衰减可达到对数遗憾，但衰减系数极难事先设定（依赖未知最小间隙 <M tex="\Delta_{\min}" />）。
      </li>
      <li>
        <strong>乐观初始值（Optimistic Initial Values）</strong>：把所有臂的初始估值 <M tex="Q_1(a)" /> 设为远高于真实上限的数（如伯努利老虎机设为 <M tex="+5" />）。即便纯贪心，每次拉完某臂得到 0 或 1 都会让它“大失所望”而下调估值，从而被迫在前期把所有臂轮番试遍！缺点是仅在开局有效，无法适应非平稳变化。
      </li>
      <li>
        <strong>UCB1（面对不确定性的乐观原则）</strong>：基于概率论 <strong>Hoeffding 不等式</strong>，为每条臂构造真值 <M tex="q^*(a)" /> 的高概率置信上界：
      </li>
    </ol>

    <FormulaBox
      title="UCB1 的 Hoeffding 不等式推导与 Thompson Sampling 后验更新"
      tex="\begin{aligned}
\mathbb{P}\!\big(q^*(a) - Q_t(a) \ge u\big) &\le e^{-2 N_t(a) u^2} = t^{-4} \;\Longrightarrow\; u = \sqrt{\frac{2\ln t}{N_t(a)}} \\[8pt]
A_t^{\text{UCB1}} &= \arg\max_{a \in \{1,\dots,K\}} \left[\, Q_t(a) + c\sqrt{\frac{\ln t}{N_t(a)}} \,\right] \\[8pt]
\text{Thompson Sampling:}\quad \tilde{p}_a &\sim \text{Beta}(\alpha_a, \beta_a), \qquad A_t^{\text{TS}} = \arg\max_a \tilde{p}_a
\end{aligned}"
      symbols={[
        { tex: 'Q_t(a)', meaning: '利用项（Exploitation）：观测均值越高越优先', color: 'amber' },
        { tex: 'c\\sqrt{\\ln t / N_t(a)}', meaning: '不确定性加成：N_t(a) 越少置信区间越宽；分子 ln t 确保久未拉动的臂最终一定会被复查', color: 'sky' },
        { tex: '\\text{Beta}(\\alpha_a, \\beta_a)', meaning: '伯努利似然的共轭先验：赢一次 α_a ← α_a + 1，输一次 β_a ← β_a + 1，按“成为最优臂的后验概率”精确采样探索！', color: 'emerald' },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">1.4 梯度老虎机与上下文老虎机：通向完整 RL 的两座桥梁</h2>
    <p>
      <strong>桥梁 ① — 梯度老虎机（Gradient Bandit，直通第 7 章策略梯度！）</strong>：与其估计每个动作值多少分，不如直接为每个动作维护一个数值<strong>偏好（Preference）<M tex="H_t(a)" /></strong>，通过 Softmax 转化为动作概率 <M tex="\pi_t(a) = \frac{e^{H_t(a)}}{\sum_b e^{H_t(b)}}" />，并直接做随机梯度上升：
    </p>

    <FormulaBox
      title="梯度老虎机更新规则（策略梯度 + Baseline 的最早雏形）"
      tex="\begin{aligned}
H_{t+1}(A_t) &= H_t(A_t) + \alpha \big(R_t - \bar{R}_t\big)\big(1 - \pi_t(A_t)\big) \\[6pt]
H_{t+1}(a) &= H_t(a) - \alpha \big(R_t - \bar{R}_t\big)\,\pi_t(a), \qquad \forall\, a \ne A_t
\end{aligned}"
      symbols={[
        { tex: '\\bar{R}_t', meaning: '历史平均奖励基线（Baseline）：高于平均水平则抬高当前动作偏好、压低其余动作；低于平均则反向调整！', color: 'emerald' },
        { tex: '1 - \\pi_t(A_t)', meaning: '这正是对 Softmax 对数概率求导的结果：∇_{H(a)} log π(A_t) = I(a = A_t) - π(a)！', color: 'violet' },
      ]}
    />

    <p>
      <strong>桥梁 ② — 上下文老虎机（Contextual Bandits）</strong>：在推荐系统与在线广告中，每步决策前会先看到用户画像/搜索词特征 <M tex="x_t" />（上下文），不同上下文下最优臂不同（需要学 <M tex="Q(x, a)" />），但你的动作依然不会改变下一个用户的到来。一旦把“动作改变下一个状态”加回来，我们就正式进入第 2 章的<strong>完整马尔可夫决策过程（MDP）</strong>！
    </p>

    <WorkedExample title="手算演练：UCB1 第 5 步如何决定继续利用还是切回探索？（设 c = 1.0）" summary="代入具体数值直观看到不确定性加成如何压倒暂时领先的臂">
      <p>假设有 3 条臂，前 3 步每条臂各试 1 次（总步数 <M tex="t = 3" />）：臂 1 赢了 <M tex="Q(1)=1.00" />，臂 2 与臂 3 均为 <M tex="0.00" />。第 4 步选臂 1 再赢一次，此时 <M tex="N(1)=2,\; Q(1)=1.00" />。</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li>
          <strong>第 5 步</strong>（<M tex="t = 5,\; \ln 5 \approx 1.61" />）：
          臂 1 得分 <M tex="1.00 + \sqrt{1.61/2} = \mathbf{1.90}" />；
          臂 2 得分 <M tex="0.00 + \sqrt{1.61/1} = \mathbf{1.27}" /> → 继续利用臂 1。
        </li>
        <li>
          <strong>若臂 1 随后连输</strong>（降至 <M tex="Q(1) = 0.50,\; N(1) = 5,\; t = 8,\; \ln 8 \approx 2.08" />）：
          臂 1 得分 <M tex="0.50 + \sqrt{2.08/5} = \mathbf{1.14}" />；
          臂 2 得分 <M tex="0.00 + \sqrt{2.08/1} = \mathbf{1.44} > 1.14" /> → UCB1 自动切回探索久未拉动的臂 2！
        </li>
      </ul>
    </WorkedExample>

    <AlgorithmBox
      title="Algorithm 1 · UCB1 与 Thompson Sampling 通用流程"
      inputs={<>臂数 <M tex="K" />，探索系数 <M tex="c > 0" />（UCB1）或先验 <M tex="\alpha_a = \beta_a = 1" />（Thompson）</>}
      steps={[
        { content: <><strong>Initialize：</strong>对所有 <M tex="a \in \{1,\dots,K\}" />，令 <M tex="N(a)=0,\; Q(a)=0,\; \alpha_a = \beta_a = 1" /></> },
        { content: <><strong>For</strong> <M tex="t = 1, 2, \dots, T" /> <strong>do</strong>:</> },
        { indent: 1, content: <><strong>[UCB1]</strong> 若存在 <M tex="N(a)=0" /> 则优先拉动；否则 <M tex="A_t = \arg\max_a \big[Q(a) + c\sqrt{\ln t / N(a)}\big]" /></> },
        { indent: 1, content: <><strong>[Thompson]</strong> 采样 <M tex="\tilde{p}_a \sim \text{Beta}(\alpha_a, \beta_a)" />，选 <M tex="A_t = \arg\max_a \tilde{p}_a" /></> },
        { indent: 1, content: <>执行动作 <M tex="A_t" />，从环境观测伯努利奖励 <M tex="R_t \in \{0, 1\}" /></> },
        { indent: 1, content: <>更新计数与估值：<M tex="N(A_t) \leftarrow N(A_t)+1,\quad Q(A_t) \leftarrow Q(A_t) + \frac{1}{N(A_t)}\big(R_t - Q(A_t)\big)" /></> },
        { indent: 1, content: <><strong>[Thompson]</strong> 更新后验：<M tex="\alpha_{A_t} \leftarrow \alpha_{A_t} + R_t,\quad \beta_{A_t} \leftarrow \beta_{A_t} + (1 - R_t)" /></> },
      ]}
    />

    <BanditLab />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">1.5 配套 Python 代码实现</h2>
    <CodeBlock
      code={ch01Code}
      filename="code/ch01_bandits.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch01_bandits.py"
      summary="纯 NumPy 实现 Greedy、ε-Greedy、UCB1 和 Thompson Sampling，在 10 臂伯努利老虎机上进行 100 次蒙特卡洛独立实验并统计累积遗憾与末期最优臂命中率。"
    />

    <QuizBlock
      chapterId="ch01"
      onComplete={onQuizComplete}
      questions={[
        {
          question: '在非平稳多臂老虎机（各臂真实中奖率随时间缓慢漂移）中，为什么应该用固定常数步长 α 替代样本平均步长 1/n？',
          options: [
            '因为常数步长 α 计算更省内存',
            '因为 1/n 给所有历史样本赋予相同权重，无法遗忘早已过时的旧概率；而常数步长 α 实现指数近因加权，近期样本权重呈指数级更高',
            '因为 1/n 在第一步会除以 0',
          ],
          answerIndex: 1,
          explanation: '展开递推式可得近期样本权重为 α(1-α)^{n-i}，天然遗忘陈旧分布，持续跟踪非平稳变化；这也正是 TD / Q-Learning 普遍采用常数学习率 α 的原因。',
        },
        {
          question: '在强化学习建模中，“状态（State）”与“观测（Observation）”的核心区别是什么？',
          options: [
            '状态是连续变量，观测是离散变量',
            '状态包含环境的完整无隐藏信息（构成 MDP）；观测只是智能体可见的局部信息（构成部分可观测 POMDP）',
            '两者只是不同教材的叫法，数学上毫无区别',
          ],
          answerIndex: 1,
          explanation: '例如国际象棋棋盘是完整状态 S_t，而第一人称射击或《超级马里奥》的单帧像素是局部观测 O_t，需要堆叠历史帧或记忆网络近似恢复完整状态。',
        },
        {
          question: '梯度老虎机更新公式中减去历史平均奖励基线 R̄_t 具有什么作用？',
          options: [
            '如果所有奖励都统一加上 +1000，有基线后偏好更新方向完全不受平移影响，极大降低方差',
            '让动作概率之和不再等于 1',
            '把梯度老虎机变成纯贪心算法',
          ],
          answerIndex: 0,
          explanation: '奖励减去平均基线 R̄_t 后，高于平均的动作获正推力、低于平均的动作被压低，彻底不受奖励零点平移干扰，直接预示了第 7 章策略梯度的 Baseline 降方差定理！',
        },
      ]}
    />
  </article>
);

/* ============================================================================
 * 第 2 章：马尔可夫决策过程（MDP）、贝尔曼方程与奖励塑形（深度详实版）
 * ============================================================================ */
export const Ch02Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：动作不仅带来眼前得分，更决定了你下一秒身处何方">
      <p>
        多臂老虎机里每次拉杆后世界原封不动；但在真实序贯决策中，<strong>当前动作会改变未来状态</strong>——围棋弃子换取全局厚势、自动驾驶提前变道避开拥堵、大语言模型在草稿纸上写下正确的辅助线思路。
      </p>
      <p>
        为了用严密数学把“眼前奖励 + 远期后果 + 策略选择”统一起来，我们先从没有动作的 <strong>MRP（马尔可夫奖励过程）</strong>出发，再引入动作与策略建立完整的 <strong>MDP（马尔可夫决策过程）</strong>，最后导出贯穿整门课的<strong>贝尔曼方程</strong>与<strong>势能奖励塑形定理</strong>。
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">2.1 递进建模：马尔可夫链 → MRP → MDP 五元组</h2>
    <p>
      <strong>马尔可夫性（Markov Property）</strong>要求未来只依赖现在、与过去路径条件独立：
      <M tex="\mathbb{P}(S_{t+1}=s' \mid S_t, A_t, S_{t-1}, \dots, S_0) = \mathbb{P}(S_{t+1}=s' \mid S_t, A_t)" />。
      沿着复杂度的阶梯，三类随机过程层层递进：
    </p>
    <ul className="list-disc pl-6 space-y-2 text-sm">
      <li><strong>马尔可夫链（Markov Chain）</strong> <M tex="(\mathcal{S}, P)" />：只有状态空间与转移概率矩阵 <M tex="P_{ss'} = \mathbb{P}(S_{t+1}=s' \mid S_t=s)" />，像天气晴雨演变，没有奖惩也没有决策。</li>
      <li><strong>马尔可夫奖励过程（MRP）</strong> <M tex="(\mathcal{S}, P, R, \gamma)" />：给每个状态加上期望奖励 <M tex="R_s = \mathbb{E}[R_{t+1} \mid S_t=s]" /> 和折扣因子 <M tex="\gamma \in [0, 1)" />，可以计算每个状态的期望折扣回报 <M tex="V(s) = \mathbb{E}[G_t \mid S_t=s]" />。</li>
      <li><strong>马尔可夫决策过程（MDP）</strong> <M tex="(\mathcal{S}, \mathcal{A}, P, R, \gamma)" />：加入智能体动作空间 <M tex="\mathcal{A}" /> 与策略 <M tex="\pi(a \mid s)" />。神奇的是，<strong>一旦固定某个策略 <M tex="\pi" />，MDP 立刻折叠回一个等效 MRP</strong>：
        <M tex="P^\pi_{ss'} = \sum_a \pi(a|s)P(s'|s,a),\; R^\pi_s = \sum_a \pi(a|s)R(s,a)" />！
      </li>
    </ul>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">2.2 折扣因子 γ 的三重含义与状态占用度量 d^π(s)</h2>
    <p>
      折扣回报定义为 <M tex="G_t = \sum_{k=0}^\infty \gamma^k R_{t+k+1} = R_{t+1} + \gamma G_{t+1}" />。折扣因子 <M tex="\gamma" /> 同时承担三重角色：① 若每步奖励有界 <M tex="|R| \le R_{\max}" />，确保无穷级数绝对收敛于 <M tex="\frac{R_{\max}}{1-\gamma}" />；② 等价于每步有 <M tex="1-\gamma" /> 概率回合意外终止的不确定性折现；③ 决定智能体的<strong>有效前瞻视界（Effective Horizon）</strong>约 <M tex="\frac{1}{1-\gamma}" /> 步。
    </p>
    <p>
      除了价值函数，现代策略优化（TRPO / PPO / 离线 RL）还频繁使用一个核心概念——<strong>折扣状态占用度量（Discounted State Occupancy Measure）<M tex="d^\pi(s)" /></strong>，它衡量策略 <M tex="\pi" /> 长期停留在每个状态 <M tex="s" /> 的归一化时间占比：
    </p>

    <FormulaBox
      title="状态占用度量 d^π(s) 与目标函数 J(π) 的对偶等价形式"
      tex="d^\pi(s) \triangleq (1 - \gamma)\sum_{t=0}^{\infty} \gamma^t\,\mathbb{P}(S_t = s \mid \pi), \qquad J(\pi) = \mathbb{E}_{s_0 \sim \rho_0}[V^\pi(s_0)] = \frac{1}{1-\gamma}\,\mathbb{E}_{s \sim d^\pi,\, a \sim \pi(\cdot|s)}\big[R(s, a)\big]"
      symbols={[
        { tex: '\\sum_{s \\in \\mathcal{S}} d^\\pi(s) = 1', meaning: '归一化系数 (1-γ) 使 d^π(s) 成为状态空间上的合法概率分布！', color: 'sky' },
        { tex: '\\text{分布偏移根源}', meaning: '当策略从 π_old 改成 π_new，不仅动作变了，访问状态的分布 d^π 也会随之改变——这正是第 8 章 TRPO/PPO 信任域和第 10 章离线 DPO 分布偏移的数学源头！', color: 'amber' },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">2.3 贝尔曼期望与最优方程完整推导及最优策略存在性</h2>

    <BellmanBackupDiagram />

    <DerivationBox
      title="一步不跳：推导贝尔曼期望方程（V 与 Q 互表）及矩阵精确解"
      steps={[
        {
          label: '由定义对当前动作按策略展开',
          tex: 'V^\\pi(s) = \\mathbb{E}_\\pi[G_t \\mid S_t = s] = \\sum_{a \\in \\mathcal{A}} \\pi(a \\mid s)\\, \\mathbb{E}_\\pi[G_t \\mid S_t = s, A_t = a] = \\sum_{a \\in \\mathcal{A}} \\pi(a \\mid s)\\, Q^\\pi(s, a)',
        },
        {
          label: '代入回报递归式 G_t = R_{t+1} + γ G_{t+1} 并对环境转移展开',
          tex: 'Q^\\pi(s, a) = \\sum_{s\' \\in \\mathcal{S}} P(s\' \\mid s, a) \\Big[ R(s, a, s\') + \\gamma\\, \\mathbb{E}_\\pi[G_{t+1} \\mid S_{t+1}=s\'] \\Big] = \\sum_{s\' \\in \\mathcal{S}} P(s\' \\mid s, a) \\big[ R(s, a, s\') + \\gamma V^\\pi(s\') \\big]',
        },
        {
          label: '写成矩阵线性方程并求逆（因为 γ < 1 且 P^π 为随机矩阵，I - γP^π 严格可逆！）',
          tex: '\\mathbf{V}^\\pi = \\mathbf{R}^\\pi + \\gamma \\mathbf{P}^\\pi \\mathbf{V}^\\pi \\;\Longrightarrow\\; (\\mathbf{I} - \\gamma \\mathbf{P}^\\pi)\\mathbf{V}^\\pi = \\mathbf{R}^\\pi \\;\Longrightarrow\\; \\mathbf{V}^\\pi = (\\mathbf{I} - \\gamma \\mathbf{P}^\\pi)^{-1}\\mathbf{R}^\\pi',
          note: <>谱半径 <M tex="\rho(\gamma \mathbf{P}^\pi) \le \gamma < 1" /> 保证矩阵 <M tex="(\mathbf{I} - \gamma \mathbf{P}^\pi)" /> 严格非奇异，且可用 Neumann 级数展开 <M tex="\sum_{k=0}^\infty \gamma^k (\mathbf{P}^\pi)^k \mathbf{R}^\pi" />，清晰呼应折扣回报定义！</>,
        },
      ]}
    />

    <FormulaBox
      title="贝尔曼期望方程（固定策略 π）与贝尔曼最优方程（最优策略 π*）完整四式"
      tex="\begin{aligned}
V^\pi(s) &= \sum_{a} \pi(a \mid s) \sum_{s'} P(s' \mid s, a)\big[R(s,a,s') + \gamma V^\pi(s')\big] \\[6pt]
Q^\pi(s, a) &= \sum_{s'} P(s' \mid s, a)\Big[R(s,a,s') + \gamma \sum_{a'} \pi(a' \mid s') Q^\pi(s', a')\Big] \\[10pt]
V^*(s) &= \max_{a \in \mathcal{A}} \sum_{s'} P(s' \mid s, a)\big[R(s,a,s') + \gamma V^*(s')\big] \\[6pt]
Q^*(s, a) &= \sum_{s'} P(s' \mid s, a)\Big[R(s,a,s') + \gamma \max_{a' \in \mathcal{A}} Q^*(s', a')\Big]
\end{aligned}"
      symbols={[
        { tex: '\\pi \\ge \\pi\' \\iff \\forall s,\\, V^\\pi(s) \\ge V^{\\pi\'}(s)', meaning: '策略间的偏序关系：看似不同状态可能互相冲突，但 MDP 基本定理严格证明必然存在至少一个确定性平稳最优策略 π*，在所有状态上同时达到最大值 V*(s)！', color: 'emerald' },
        { tex: '\\pi^*(s) = \\arg\\max_a Q^*(s, a)', meaning: '最优价值函数 V* 和 Q* 唯一（但若多个动作并列最高分，最优策略 π* 可以不唯一）', color: 'amber' },
      ]}
    />

    <WorkedExample title="手算演练：用 2 行线性方程精确解出 2 状态迷你 MDP 的 V^π" summary="亲自验证 (I - γP^π)V^π = R^π 为什么能一键算出无穷步折扣总和">
      <p>设有一个极简学习机器人，在两个状态间循环（<M tex="\gamma = 0.5" />）：状态 <M tex="S_1" />（专注学习，得分 <M tex="+2" />）与状态 <M tex="S_2" />（刷手机，得分 <M tex="0" />），每个状态都各有 50% 概率留在原地或跳到对方：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li>列出贝尔曼期望方程组：
          <M tex="V(S_1) = 2 + 0.5\big[0.5 V(S_1) + 0.5 V(S_2)\big]" />，
          <M tex="V(S_2) = 0 + 0.5\big[0.5 V(S_1) + 0.5 V(S_2)\big]" />。
        </li>
        <li>由第 2 式立即解得 <M tex="0.75 V(S_2) = 0.25 V(S_1) \implies V(S_2) = \frac{1}{3}V(S_1)" />。</li>
        <li>代回第 1 式：<M tex="V(S_1) = 2 + \frac{1}{4}V(S_1) + \frac{1}{12}V(S_1) = 2 + \frac{1}{3}V(S_1) \implies \mathbf{V(S_1) = 3.0,\; V(S_2) = 1.0}" />。无需展开无穷条轨迹，两行代数即可得精确解！</li>
      </ul>
    </WorkedExample>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">2.4 奖励设计暗礁与势能奖励塑形定理（Ng et al., 1999）</h2>
    <p>
      新手落地 RL 最常犯的致命错误是<strong>随意添加“好心”的中间密集奖励（Naive Reward Shaping）</strong>：例如为了让扫地机器人走向终点，每向终点靠近一步奖励 <M tex="+1" />，却忘了远离一步要扣分——结果机器人学会了“向前一步拿 +1，再退回一步拿 0，原地反复横跳刷出无穷高分”而永远不到终点（这就是经典赛艇游戏 <em>CoastRunners</em> 绕圈刷加速道具不冲线的原型！）。
    </p>

    <FormulaBox
      title="势能奖励塑形定理（Potential-Based Reward Shaping, PBRS）"
      tex="R'(s, a, s') = R(s, a, s') + F(s, s'), \qquad F(s, s') = \gamma\,\Phi(s') - \Phi(s)"
      symbols={[
        { tex: '\\Phi: \\mathcal{S} \\to \\mathbb{R}', meaning: '任意只依赖状态的势能函数（如“到终点的负欧氏距离”）', color: 'sky' },
        { tex: '\\text{严格策略不变性（充要条件）}', meaning: '沿任意轨迹累加折扣塑形奖励：Σ γ^t (γΦ(s_{t+1}) - Φ(s_t)) 发生望远镜相消，只剩常数 -Φ(s_0)！故新旧 MDP 的最优策略集合严格完全一致！', color: 'emerald' },
      ]}
      caption="记住这一条工业铁律：如果必须在稀疏奖励任务中加中间引导分，务必构造势能差 γΦ(s') - Φ(s)，确保绕圈刷分净收益恒 ≤ 0！"
    />

    <BellmanLab />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">2.5 配套 Python 代码实现</h2>
    <CodeBlock
      code={ch02Code}
      filename="code/ch02_mdp_bellman.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch02_mdp_bellman.py"
      summary="在 4×4 滑移网格世界构造完整转移矩阵 P^π，对比矩阵求逆精确解 (I - γP^π)^{-1}R^π 与贝尔曼算子迭代解，并校验 V^π(s) = Σ π(a|s)Q^π(s,a) 恒等式。"
    />

    <QuizBlock
      chapterId="ch02"
      onComplete={onQuizComplete}
      questions={[
        {
          question: '按照 Ng 等人的势能奖励塑形定理（PBRS），为什么随便给靠近终点的动作加 +1 奖励可能破坏最优策略，而加上 F(s,s\') = γΦ(s\') - Φ(s) 绝对安全？',
          options: [
            '因为 γΦ(s\') - Φ(s) 数值总是非常小',
            '因为沿任意轨迹求和时，γΦ(s\') - Φ(s) 发生望远镜相消（仅剩与动作无关的初始常数 -Φ(s_0)），因此绕圈刷分净收益非正，严格保持新旧 MDP 最优策略不变',
            '因为 Φ(s) 必须等于真实的 V*(s)',
          ],
          answerIndex: 1,
          explanation: '任意改变奖励函数往往创造出“刷分循环”的 Reward Hacking 漏洞；势能差形式是保证在任意 MDP 下最优策略不变的数学充要条件！',
        },
        {
          question: '为什么在固定策略 π 且 γ < 1 时，线性方程组 (I - γP^π)V^π = R^π 一定存在唯一精确解？',
          options: [
            '因为转移矩阵 P^π 是对称矩阵',
            '因为行随机矩阵 P^π 特征值模长 ≤ 1，乘以 γ < 1 后谱半径严格小于 1，故矩阵 I - γP^π 严格满秩可逆',
            '因为所有奖励 R^π 都是正数',
          ],
          answerIndex: 1,
          explanation: '这是线性代数中的 Neumann 级数定理：当矩阵谱半径 ρ(γP^π) < 1 时，(I - γP^π)^{-1} = Σ_{k=0}^∞ γ^k (P^π)^k 必然收敛且唯一存在。',
        },
        {
          question: '折扣状态占用度量 d^π(s) 描述了什么物理含义？为什么它在深度 RL 中至关重要？',
          options: [
            '它表示每个状态的内存占用字节数',
            '它是策略 π 在状态空间上的折扣访问概率分布；策略一旦改变，d^π(s) 也会随之漂移（分布偏移），导致用旧数据直接评估新策略出现偏差',
            '它与策略 π 无关，只取决于环境初始分布',
          ],
          answerIndex: 1,
          explanation: '目标函数 J(π) 可等价写成在 d^π 分布下的期望奖励；策略变化引发的状态分布偏移是 TRPO/PPO 信任域与离线 RL 的核心难点。',
        },
      ]}
    />
  </article>
);
