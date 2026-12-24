import React from 'react';
import { M, FormulaBox, DerivationBox } from '../components/Math';
import { Callout } from '../components/Callout';
import { CodeBlock } from '../components/CodeBlock';
import { QuizBlock } from '../components/QuizBlock';
import { AlgorithmBox } from '../components/AlgorithmBox';
import { WorkedExample } from '../components/WorkedExample';
import { ActorCriticDiagram } from '../components/Diagrams';
import { DqnLab } from '../labs/DqnLab';
import { PolicyGradLab } from '../labs/PolicyGradLab';
import { PpoClipLab } from '../labs/PpoClipLab';
import ch06Code from '@code/ch06_dqn.py?raw';
import ch07Code from '@code/ch07_pg_a2c.py?raw';
import ch08Code from '@code/ch08_ppo.py?raw';

/* ============================================================================
 * 第 6 章：函数近似、DQN 与 Rainbow 六大核心演进（深度详实版）
 * ============================================================================ */
export const Ch06Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：从查表到函数近似——跨越维度灾难的代价是什么？">
      <p>
        表格 Q-Learning 为每个状态单独开一行存储，状态之间完全独立。但面对 4 维连续实数状态 CartPole 或 <M tex="210\times 160\times 3" /> 像素的 Atari 画面，状态数趋近无穷，必须用参数化函数 <M tex="Q_\theta(s, a)" /> 实现<strong>跨状态泛化</strong>——更新状态 <M tex="s_1" /> 的参数也会顺带改变相似状态 <M tex="s_2" /> 的估值！
      </p>
      <p>
        泛化带来了惊人威力，却也引爆了深度强化学习最难缠的稳定性危机。只有弄懂<strong>半梯度 TD（Semi-Gradient TD）</strong>与<strong>致命三角</strong>，你才算真正理解 DQN 及整个 Rainbow 家族的设计逻辑！
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">6.1 半梯度 TD、致命三角与 Atari 4 帧堆叠</h2>
    <p>
      在监督学习中，标签 <M tex="y" /> 是常量，最小化 <M tex="\frac{1}{2}(y - Q_\theta)^2" /> 是严格的梯度下降，保证收敛到局部极小点。但在 TD/DQN 中，回归目标 <M tex="y = r + \gamma \max_{a'} Q_\theta(s', a')" /> 自己也依赖参数 <M tex="\theta" />，我们却在反向传播时<strong>强行截断了 <M tex="y" /> 的梯度（<code>stop_gradient / torch.no_grad()</code>）</strong>：
    </p>

    <FormulaBox
      title="半梯度（Semi-Gradient）更新 vs 真实梯度：为何深度 RL 天然容易发散？"
      tex="\theta \leftarrow \theta + \alpha \Big[\, \underbrace{r + \gamma \max_{a'} Q_{\theta^-}(s', a')}_{\text{截断梯度，视作常数标签 } y} - Q_\theta(s, a) \,\Big] \nabla_\theta Q_\theta(s, a)"
      symbols={[
        { tex: '\\text{半梯度（Semi-Gradient）}', meaning: '忽略了目标值对 θ 的依赖，因此它不是任何单一标量目标函数的真实梯度！在离策略 + 函数近似下，可能出现参数范数指数爆炸（经典 Baird 7 状态反例）', color: 'rose' },
        { tex: '\\text{致命三角（Deadly Triad）}', meaning: '① 函数近似（参数耦合泛化）+ ② 自举 Bootstrapping + ③ 异策略 Off-Policy 三者同时存在即失去理论收敛保障', color: 'amber' },
        { tex: '\\text{Atari 4 帧堆叠（Frame Stacking）}', meaning: '单帧像素画面无法看出乒乓球飞向何方（POMDP）；将连续 4 帧 84×84 灰度图堆叠为 4 通道输入 CNN，让网络从帧差中恢复速度与方向，近似还原 MDP！', color: 'sky' },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">6.2 DQN 两大稳定支柱与硬/软目标网络更新</h2>
    <ul className="list-disc pl-6 space-y-2.5 text-sm">
      <li>
        <strong>支柱 ①：经验回放（Experience Replay Buffer <M tex="\mathcal{D}" />）</strong>——将转移 <M tex="(s_t, a_t, r_t, s_{t+1}, d_t)" /> 存入大容量环形池，随机抽取 Mini-batch 训练：打破相邻帧强时序相关性（恢复近似 i.i.d.），防止灾难性遗忘并大幅提高样本复用率。
      </li>
      <li>
        <strong>支柱 ②：目标网络（Target Network <M tex="\theta^-" />）</strong>——冻结一份旧网络专门算 <M tex="y_i" />，解决“移动目标追尾震荡”。同步方式有两种：
        <br />· <strong>硬更新（Hard Update，DQN 原版）</strong>：每隔 <M tex="C" /> 步直接复制 <M tex="\theta^- \leftarrow \theta" />；
        <br />· <strong>Polyak 软更新（Soft Update，DDPG/TD3/SAC 标配）</strong>：每一步都做指数滑动平均 <M tex="\theta^- \leftarrow \tau\theta + (1-\tau)\theta^-" />（常取 <M tex="\tau = 0.005" />），目标演化更加平滑。
      </li>
      <li>
        <strong>支柱 ③：Huber / Smooth L1 Loss</strong>——当 TD 误差 <M tex="|\delta| > 1" /> 时从二次损失切为线性损失，把梯度幅值封顶在 <M tex="\pm 1" />，防止偶发离群样本冲毁神经网络。
      </li>
    </ul>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">6.3 Rainbow DQN 全家桶：六大核心演进完整公式图谱</h2>
    <p>
      DeepMind 2017 年发表的 <strong>Rainbow（Hessel et al.）</strong>系统消融了 DQN 之后六大独立改进，证明它们几乎完全正交且叠加后性能碾压所有单组件变体：
    </p>

    <FormulaBox
      title="Rainbow 六大核心组件数学全景"
      tex="\begin{aligned}
\text{1. Double DQN:}\quad & y_i = r_i + \gamma(1-d_i)\,Q_{\theta^-}\!\Big(s_i',\; \arg\max_{a'} Q_\theta(s_i', a')\Big) \\[6pt]
\text{2. Dueling DQN:}\quad & Q_\theta(s, a) = V_\theta(s) + \left(A_\theta(s, a) - \frac{1}{|\mathcal{A}|}\sum_{a'} A_\theta(s, a')\right) \\[6pt]
\text{3. 优先回放 PER:}\quad & P(i) = \frac{p_i^{\alpha}}{\sum_k p_k^{\alpha}},\;\; p_i = |\delta_i| + \epsilon, \qquad w_i = \left(\frac{1}{N \cdot P(i)}\right)^\beta \\[6pt]
\text{4. 多步回报 } n\text{-Step:}\quad & y_i^{(n)} = \sum_{k=0}^{n-1} \gamma^k r_{t+k} + \gamma^n \max_{a'} Q_{\theta^-}(s_{t+n}, a') \\[6pt]
\text{5. 分布式 RL (C51):}\quad & Z_\theta(s, a) \text{ 预测回报离散概率分布（51 个原子），最小化投影交叉熵 } D_{\text{KL}}(\Phi \mathcal{T} Z_{\theta^-} \| Z_\theta)
\end{aligned}"
      symbols={[
        { tex: '\\text{PER 重要性权重 } w_i', meaning: '优先复习高误差难题会扭曲样本分布！乘上权重 w_i（β 从 0.4 线性退火至 1.0）并用 SumTree 数据结构实现 O(log N) 采样与更新', color: 'emerald' },
        { tex: '\\text{Dueling 去均值项}', meaning: '解决不可辨识性（V+c 与 A-c 之和不变）；在很多动作无关紧要的状态下，无需试遍每个动作就能迅速学准 V(s)！', color: 'sky' },
        { tex: '\\text{分布式 C51 与第 6 项 NoisyNet}', meaning: 'C51 学习完整回报分布（区分“稳拿 5 分”与“50% 拿 10 分 / 50% 拿 0 分”）大幅稳定表征；NoisyNet 在全连接层权重直接注入可学习噪声，用状态依赖的参数探索替代死板的 ε-Greedy！', color: 'violet' },
      ]}
    />

    <WorkedExample title="手算演练：Double DQN 如何挡住一次典型的 Q 值虚高？" summary="对比在线网络噪声导致 Vanilla DQN 高估 vs Double DQN 理性估值">
      <p>假设下一状态 <M tex="s'" /> 有 2 个动作，真实价值都是 <M tex="5.0" />，但带噪声的两个网络预测如下：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li>在线网络：<M tex="Q_\theta(s', a_0) = \mathbf{5.8}" />（偏高噪声），<M tex="Q_\theta(s', a_1) = 4.9" />；目标网络：<M tex="Q_{\theta^-}(s', a_0) = 4.8" />，<M tex="Q_{\theta^-}(s', a_1) = \mathbf{5.7}" />（偏高噪声）。</li>
        <li><strong>标准 DQN 目标值</strong>：直接对目标网络取最大 <M tex="\max(4.8,\, 5.7) = \mathbf{5.7}" />（系统性正偏 <M tex="+0.7" />）。</li>
        <li><strong>Double DQN 目标值</strong>：在线网络选出 <M tex="a^* = \arg\max_a Q_\theta(s', a) = a_0" />，再去目标网络查 <M tex="Q_{\theta^-}(s', a_0) = \mathbf{4.8}" />（几乎无偏！）。</li>
      </ul>
    </WorkedExample>

    <AlgorithmBox
      title="Algorithm 4 · Double DQN 两阶段标准训练伪代码"
      inputs={<>回放池 <M tex="\mathcal{D}" />，在线网络 <M tex="Q_\theta" />，目标网络 <M tex="Q_{\theta^-} \leftarrow Q_\theta" />，同步周期 <M tex="C" />，折扣 <M tex="\gamma" /></>}
      steps={[
        { content: <><strong>For</strong> 时间步 <M tex="t = 1, 2, \dots" /> <strong>do</strong>:</> },
        { indent: 1, content: <><strong>[采样阶段]</strong> 按衰减 <M tex="\varepsilon" />-Greedy 选动作 <M tex="a_t" />，执行并将 <M tex="(s_t, a_t, r_t, s_{t+1}, d_t)" /> 存入回放池 <M tex="\mathcal{D}" /></> },
        { indent: 1, content: <><strong>[学习阶段]</strong> 当 <M tex="|\mathcal{D}| \ge B" /> 时，随机采样 <M tex="B" /> 条样本 <M tex="\{(s_i, a_i, r_i, s_i', d_i)\}" />：</> },
        { indent: 2, content: <>在线网络选动作：<M tex="a_i^* = \arg\max_{a'} Q_\theta(s_i', a')" /></> },
        { indent: 2, content: <>冻结目标网络估值：<M tex="y_i = r_i + \gamma (1 - d_i)\, Q_{\theta^-}(s_i', a_i^*)" />（关闭梯度）</> },
        { indent: 2, content: <>最小化 Huber 损失：<M tex="\mathcal{L}(\theta) = \frac{1}{B}\sum_i \text{SmoothL1}\big(Q_\theta(s_i, a_i),\, y_i\big)" />，梯度裁剪并更新 <M tex="\theta" /></> },
        { indent: 1, content: <>每隔 <M tex="C" /> 步同步目标网络权重：<M tex="\theta^- \leftarrow \theta" /></> },
      ]}
    />

    <DqnLab />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">6.4 配套 Python 代码实现</h2>
    <CodeBlock
      code={ch06Code}
      filename="code/ch06_dqn.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch06_dqn.py"
      summary="PyTorch 完整实现 Double DQN（64 维两层 MLP + 10000 容量 Replay Buffer + 冻结 Target Network + Smooth L1 Loss），在纯 CPU 上数秒内稳定攻克 CartPole。"
    />

    <QuizBlock
      chapterId="ch06"
      onComplete={onQuizComplete}
      questions={[
        {
          question: '为什么说 DQN / TD 函数近似本质上是“半梯度（Semi-Gradient）”方法而非真正的梯度下降？',
          options: [
            '因为它只更新网络的前一半层',
            '因为 TD 目标 y = r + γ max Q(s\', a\') 自身也依赖参数 θ，但更新时人为阻断了 y 的梯度，导致更新向量不对应任何单一标量损失函数的真实梯度',
            '因为使用了 Adam 而不是 SGD',
          ],
          answerIndex: 1,
          explanation: '半梯度更新在 On-Policy 线性近似下能收敛到良好不动点，但在 Off-Policy + 非线性近似（致命三角）下可能发散，因此必须引入 Replay Buffer 和冻结 Target Network。',
        },
        {
          question: '优先经验回放（PER）按 |δ_i|^α 优先抽取高 TD 误差样本后，为什么要给每个样本乘以重要性采样权重 w_i = (N·P(i))^{-β}？',
          options: [
            '为了把高误差样本的梯度再放大 10 倍',
            '因为非均匀采样改变了样本分布，直接更新会引入系统偏差使 Q 网络过拟合极端噪声样本；w_i 用于无偏纠偏，并随训练令 β→1',
            '为了把损失函数变成负数',
          ],
          answerIndex: 1,
          explanation: '优先采样加快了稀有关键样本的学习速度，但打破了均匀分布；乘上 IS 权重 w_i 恰好抵消采样概率偏斜。',
        },
        {
          question: '分布式强化学习（如 Rainbow 中的 C51）相比普通 DQN 最大的范式突破是什么？',
          options: [
            '把训练分布到 51 台 GPU 上并行跑',
            '不再只预测期望标量 Q(s,a) = E[Z]，而是直接用神经网络预测完整随机回报 Z(s,a) 的概率分布，保留多峰风险信息并产生更丰富的梯度表征',
            '取消了经验回放池',
          ],
          answerIndex: 1,
          explanation: '“稳拿 5 分”和“一半概率 +100、一半概率 -90”期望相同但风险天差地别；预测完整分布为表征学习提供强得多的辅助监督信号！',
        },
      ]}
    />
  </article>
);

/* ============================================================================
 * 第 7 章：策略梯度、Actor-Critic、连续控制 DDPG/TD3/SAC（深度详实版）
 * ============================================================================ */
export const Ch07Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：为什么直接学策略 π_θ(a|s) 是通向连续控制与大模型的必经之路？">
      <p>
        直接参数化策略分布 <M tex="\pi_\theta(a \mid s)" /> 相比 DQN 具备三大不可替代的优势：① <strong>天然支持连续动作空间</strong>（输出高斯均值与方差，无需枚举 <M tex="\arg\max_a" />）；② <strong>可学真正随机最优策略</strong>（破解石头剪刀布与<strong>感知混叠 Perceptual Aliasing</strong> 死循环）；③ <strong>策略变化平滑</strong>，不会因 Q 值微小抖动导致动作剧烈跳变。
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">7.1 策略梯度定理、Reward-to-Go 与最优常数基线证明</h2>

    <DerivationBox
      title="零跳步完整推导：策略梯度定理 + 因果性去噪 + Baseline 无偏证明"
      steps={[
        {
          label: '轨迹对数概率展开（未知环境转移 P 不含 θ，求导自动消失）',
          tex: '\\log P(\\tau; \\theta) = \\log \\rho(s_0) + \\sum_{t=0}^{T}\\Big[\\log \\pi_\\theta(a_t \\mid s_t) + \\log P(s_{t+1} \\mid s_t, a_t)\\Big] \\implies \\nabla_\\theta \\log P(\\tau; \\theta) = \\sum_{t=0}^{T} \\nabla_\\theta \\log \\pi_\\theta(a_t \\mid s_t)',
        },
        {
          label: '应用对数导数技巧（Log-Derivative Trick）导出 REINFORCE 梯度',
          tex: '\\nabla_\\theta J(\\theta) = \\int \\nabla_\\theta P(\\tau; \\theta)\\, R(\\tau)\\, d\\tau = \\mathbb{E}_{\\tau \\sim \\pi_\\theta}\\!\\left[ \\sum_{t=0}^{T} \\nabla_\\theta \\log \\pi_\\theta(a_t \\mid s_t)\\, R(\\tau) \\right]',
        },
        {
          label: '因果性去噪（Reward-to-Go）与无限视界状态占用形式',
          tex: '\\nabla_\\theta J(\\theta) = \\mathbb{E}_{\\tau \\sim \\pi_\\theta}\\!\\left[ \\sum_{t=0}^{T} \\nabla_\\theta \\log \\pi_\\theta(a_t \\mid s_t)\\, G_t \\right] = \\frac{1}{1-\\gamma}\\,\\mathbb{E}_{s \\sim d^{\\pi_\\theta},\\, a \\sim \\pi_\\theta}\\!\\big[\\nabla_\\theta \\log \\pi_\\theta(a \\mid s)\\, Q^{\\pi_\\theta}(s, a)\\big]',
          note: <>时刻 <M tex="t" /> 的动作不影响过去奖励 <M tex="r_{t'}" /> (<M tex="t' < t" />)，数学可证过去奖励项期望严格为 0，去掉后方差大幅下降。</>,
        },
        {
          label: 'Baseline 无偏性严格证明（对任意只依赖状态 s_t 的基线 b(s_t)）',
          tex: '\\mathbb{E}_{a_t \\sim \\pi_\\theta}\\!\\big[ \\nabla_\\theta \\log \\pi_\\theta(a_t \\mid s_t)\\, b(s_t) \\big] = b(s_t)\\sum_{a} \\pi_\\theta(a \\mid s_t)\\frac{\\nabla_\\theta \\pi_\\theta(a \\mid s_t)}{\\pi_\\theta(a \\mid s_t)} = b(s_t)\\, \\nabla_\\theta(1) = 0',
          note: <>进一步最小化梯度方差 <M tex="\text{Var}(g)" /> 可解出最优状态无关常数基线为 <M tex="b^* = \frac{\mathbb{E}[(\nabla_\theta \log \pi)^2 G]}{\mathbb{E}[(\nabla_\theta \log \pi)^2]}" />；而在状态相关情形下，直接用状态价值函数 <M tex="V^{\pi}(s)" /> 近似即可带来极佳的降方差效果！</>,
        },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">7.2 连续动作的高斯策略梯度与 Actor-Critic (A2C / GAE)</h2>
    <p>
      在机器人连续控制中，策略网络输出高斯分布均值 <M tex="\mu_\theta(s)" />（以及标准差 <M tex="\sigma_\theta(s)" />），动作从 <M tex="a \sim \mathcal{N}(\mu_\theta(s), \sigma^2)" /> 采样。对其对数概率求导，立刻看出极其直观的物理意义：
    </p>

    <FormulaBox
      title="高斯策略的对数导数与 Actor-Critic / GAE(λ) 完整公式"
      tex="\begin{aligned}
\text{高斯策略得分函数:}\quad & \nabla_\theta \log \pi_\theta(a \mid s) = \frac{a - \mu_\theta(s)}{\sigma^2}\,\nabla_\theta \mu_\theta(s) \\[8pt]
\text{GAE}(\lambda) \text{ 反向递推:}\quad & \hat{A}_t^{\text{GAE}} = \sum_{l=0}^{\infty} (\gamma\lambda)^l \delta_{t+l} = \delta_t + (\gamma\lambda)\,\hat{A}_{t+1}^{\text{GAE}} \\[8pt]
\mathcal{L}_{\text{A2C}}(\theta, \phi) &= -\mathbb{E}_t\Big[\log \pi_\theta(a_t \mid s_t)\,\hat{A}_t^{\text{detach}}\Big] + c_1 \mathbb{E}_t\Big[\big(V_\phi(s_t) - R_t^{\text{target}}\big)^2\Big] - c_2\,\mathcal{H}(\pi_\theta)
\end{aligned}"
      symbols={[
        { tex: '\\frac{a - \\mu_\\theta(s)}{\\sigma^2}', meaning: '直观含义：若采样动作 a 比当前均值偏右且优势 Â > 0，就把均值 μ_θ 往右拉；反之往左推！方差 σ² 越小调整越剧烈', color: 'sky' },
        { tex: '\\text{A2C（同步）vs A3C（异步）}', meaning: 'A3C 多线程异步写共享参数会引入陈旧梯度噪声；现代 GPU 擅长大 Batch 矩阵算力，用多进程同步采集再批量更新的 A2C 在速度与稳定性上全面胜出！', color: 'amber' },
      ]}
    />

    <ActorCriticDiagram />
    <PolicyGradLab />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">7.3 连续控制三大工业支柱：DDPG、TD3 与 SAC（最大熵 RL）</h2>
    <p>
      A2C 属于 On-Policy 算法，每采一批数据更新一次就丢弃，在昂贵的机器人连续控制中样本效率偏低。为此深度 RL 发展出三条极具影响力的 <strong>Off-Policy Actor-Critic</strong> 演进路线（均配合经验回放池与 Polyak 软更新目标网络）：
    </p>

    <FormulaBox
      title="确定性策略梯度（DDPG / TD3）与最大熵强化学习（SAC）核心方程"
      tex="\begin{aligned}
\text{DDPG 确定性梯度:}\quad & \nabla_\theta J(\theta) = \mathbb{E}_{s \sim \mathcal{D}}\!\Big[\, \nabla_a Q_\phi(s, a)\big|_{a = \mu_\theta(s)} \, \nabla_\theta \mu_\theta(s) \,\Big] \\[8pt]
\text{TD3 双 Critic 截断:}\quad & y = r + \gamma(1-d)\,\min_{i=1,2} Q_{\phi_i^-}\!\big(s',\; \mu_{\theta^-}(s') + \text{clip}(\epsilon, -c, c)\big) \\[8pt]
\text{SAC 最大熵目标:}\quad & J_{\text{SAC}}(\pi) = \sum_{t=0}^{T} \mathbb{E}_{(s_t, a_t) \sim \rho_\pi}\!\Big[\, r(s_t, a_t) + \alpha\,\mathcal{H}\big(\pi(\cdot \mid s_t)\big) \,\Big]
\end{aligned}"
      symbols={[
        { tex: '\\text{DDPG（Lillicrap et al.）}', meaning: '把 DQN 推广到连续动作：直接让 Critic Q_φ(s, μ_θ(s)) 对动作求导回传给确定性 Actor μ_θ，但极易遭受 Q 值过估计而崩塌', color: 'slate' },
        { tex: '\\text{TD3 三板斧（Fujimoto et al.）}', meaning: '① 双 Critic 取 min 强力压制高估；② 延迟策略更新（Critic 更 2 次 Actor 才更 1 次）；③ 目标动作加平滑噪声防止过拟合 Q 尖峰！', color: 'amber' },
        { tex: '\\text{SAC（Haarnoja et al.）}', meaning: '当今机器人连续控制绝对王者：最大化“奖励 + 温度系数 α × 策略熵”，用重参数化技巧（Reparameterization Trick）端到端训练，兼具超高样本效率、鲁棒探索与自适应温度 α！', color: 'emerald' },
      ]}
    />

    <AlgorithmBox
      title="Algorithm 5 · Advantage Actor-Critic (A2C + GAE) 完整伪代码"
      inputs={<>独立策略网络 <M tex="\pi_\theta" />、价值网络 <M tex="V_\phi" />，折扣 <M tex="\gamma=0.99" />，GAE <M tex="\lambda=0.95" />，熵权重 <M tex="c_2=0.01" /></>}
      steps={[
        { content: <><strong>For</strong> 迭代 <M tex="\text{iter} = 1, 2, \dots" /> <strong>do</strong>:</> },
        { indent: 1, content: <>用当前策略 <M tex="\pi_\theta" /> 采样一批完整轨迹，记录 <M tex="\big(s_t, a_t, r_t, d_t, \log\pi_\theta(a_t|s_t), V_\phi(s_t)\big)" /></> },
        { indent: 1, content: <>倒序遍历 <M tex="t = T-1 \to 0" /> 计算 GAE：<M tex="\delta_t = r_t + \gamma(1-d_t)V_\phi(s_{t+1}) - V_\phi(s_t)" />，<M tex="\hat{A}_t = \delta_t + \gamma\lambda(1-d_t)\hat{A}_{t+1}" /></> },
        { indent: 1, content: <>构造回归目标 <M tex="R_t^{\text{target}} = \hat{A}_t + V_\phi(s_t)" />；并对 <M tex="\hat{A}_t" /> 做零均值单位方差标准化</> },
        { indent: 1, content: <>计算总损失 <M tex="\mathcal{L} = -\text{mean}\big(\log\pi_\theta \cdot \hat{A}^{\text{detach}}\big) + 0.5\,\text{MSE}(V_\phi, R^{\text{target}}) - c_2\,\text{mean}(\mathcal{H})" /> 并梯度裁剪更新</> },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">7.4 配套 Python 代码实现</h2>
    <CodeBlock
      code={ch07Code}
      filename="code/ch07_pg_a2c.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch07_pg_a2c.py"
      summary="PyTorch 实现独立 Actor/Critic 主干的 A2C + GAE(λ=0.95) + 策略熵正则化（避免 Critic 大尺度价值回归梯度干扰 Actor 策略特征），在 CartPole 上稳定收敛至接近满分。"
    />

    <QuizBlock
      chapterId="ch07"
      onComplete={onQuizComplete}
      questions={[
        {
          question: 'SAC（Soft Actor-Critic）在传统奖励目标基础上加上 α·H(π(·|s_t)) 最大熵项，带来了哪两大核心收益？',
          options: [
            '它让策略变成纯确定性策略',
            '既鼓励智能体在价值相近的动作间保持探索多样性（大幅防止陷入局部次优），又让学出的策略面对环境扰动时更加鲁棒平滑',
            '它彻底省去了 Critic 网络',
          ],
          answerIndex: 1,
          explanation: '最大熵目标促使智能体“在拿到高分的同时尽可能保持行为随机多样”，当存在多条通往目标的路径时能全部学会，抗干扰与迁移能力极强。',
        },
        {
          question: 'TD3（Twin Delayed DDPG）如何有效解决 DDPG 中严重的 Q 值过估计与策略震荡？',
          options: [
            '维护两个独立 Critic 并在构造 TD 目标时取 min(Q_1, Q_2)、延迟更新 Actor 网络、并在目标动作上加入裁剪噪声做平滑',
            '把经验回放池大小缩小到 1',
            '把折扣因子 γ 设为 0',
          ],
          answerIndex: 0,
          explanation: 'Clipped Double Q-Learning + Delayed Policy Updates + Target Policy Smoothing 合称 TD3 三板斧，将脆弱的 DDPG 变成了可靠的连续控制基线。',
        },
        {
          question: '为什么实现 A2C 时，计算 Actor 损失必须写 -(log_probs * advantages.detach()).mean()？',
          options: [
            '如果不 detach，PyTorch 会报错不能求导',
            '如果不 detach，Actor 损失的梯度会顺着 advantages = R - V_φ(s) 反向流进 Critic 网络，把本应拟合真实价值的 V_φ 拉偏去迎合策略损失',
            'detach 只是为了省一点内存，对数学结果没有影响',
          ],
          answerIndex: 1,
          explanation: 'Critic 的唯一职责是准确拟合状态价值 V(s)；优势值对 Actor 而言应当被视为常数权重，因此必须用 .detach() 阻断梯度流回 Critic。',
        },
      ]}
    />
  </article>
);

/* ============================================================================
 * 第 8 章：信任域理论（PDL/TRPO）、PPO 6 大情形与 37 项工程精髓（深度详实版）
 * ============================================================================ */
export const Ch08Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：如何从数学上保证“每改一次策略，真实回报单调上升绝不跳崖”？">
      <p>
        普通策略梯度最致命的缺陷是<strong>步长不可控</strong>：参数空间的一小步 <M tex="\Delta\theta" /> 可能导致策略分布 <M tex="\pi_\theta" /> 剧变，随后采到全是失败轨迹，策略彻底崩塌；而且数据更新一次就丢弃，样本效率低下。
      </p>
      <p>
        为了彻底讲透 PPO 的来龙去脉，我们先推导强化学习理论中最优美的恒等式之一——<strong>性能差异引理（Performance Difference Lemma）</strong>，看它如何严丝合缝地引出 <strong>TRPO 信任域单调改进定理</strong>，最终化简为工业界无往不利的 <strong>PPO-Clip</strong>！
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">8.1 性能差异引理（PDL）与 TRPO 单调改进下界推导</h2>

    <DerivationBox
      title="核心理论推导：从性能差异引理（Kakade & Langford, 2002）直达 TRPO 与 PPO"
      steps={[
        {
          label: '性能差异引理：任意新旧策略真实回报差，严格等于新策略轨迹下的旧优势期望！',
          tex: '\\begin{aligned}\nJ(\\pi\') - J(\\pi) &= \\mathbb{E}_{\\tau \\sim \\pi\'}\\!\\left[\\sum_{t=0}^{\\infty} \\gamma^t r_t - V^\\pi(s_0)\\right] = \\mathbb{E}_{\\tau \\sim \\pi\'}\\!\\left[\\sum_{t=0}^{\\infty} \\gamma^t\\big(r_t + \\gamma V^\\pi(s_{t+1}) - V^\\pi(s_t)\\big)\\right] \\\\[8pt]\n&= \\frac{1}{1-\\gamma}\\,\\mathbb{E}_{s \\sim d^{\\pi\'},\\, a \\sim \\pi\'(\\cdot|s)}\\!\\big[A^\\pi(s, a)\\big]\n\\end{aligned}',
          note: <>第一行用望远镜加减 <M tex="V^\pi(s_t)" /> 巧妙把旧价值嵌入新轨迹；该式<strong>严格精确，无任何近似</strong>！但因为含未知的新状态分布 <M tex="d^{\pi'}" />，无法直接用旧策略样本计算。</>,
        },
        {
          label: '局部一阶代理目标：用旧分布 d^π 替代 d^{π\'}，再套用重要性采样',
          tex: 'L_\\pi(\\pi\') \\triangleq J(\\pi) + \\frac{1}{1-\\gamma}\\,\\mathbb{E}_{s \\sim d^{\\pi},\\, a \\sim \\pi(\\cdot|s)}\\!\\left[\\frac{\\pi\'(a \\mid s)}{\\pi(a \\mid s)}\\,A^\\pi(s, a)\\right]',
          note: <>当 <M tex="\pi'" /> 离 <M tex="\pi" /> 很近时，<M tex="L_\pi(\pi')" /> 与真实 <M tex="J(\pi')" /> 不仅函数值相等，<strong>一阶梯度也严格相等</strong>！</>,
        },
        {
          label: 'TRPO 单调改进定理（Schulman et al., 2015）：只要 KL 散度受控，真实回报保证单调提升！',
          tex: 'J(\\pi\') \\ge L_\\pi(\\pi\') - C\\,\\max_s D_{\\text{KL}}\\big(\\pi(\\cdot \\mid s)\\,\\|\\,\\pi\'(\\cdot \\mid s)\\big), \\qquad C = \\frac{4\\epsilon_{\\max}\\gamma}{(1-\\gamma)^2}',
          note: <>只要优化目标在信任域 <M tex="D_{\text{KL}}(\pi_{\text{old}} \| \pi_\theta) \le \delta" /> 内提升，真实性能就拥有数学单调不降保障！PPO-Clip 正是用极简的一阶截断替代 TRPO 昂贵的二阶 Fisher 矩阵共轭梯度求解！</>,
        },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">8.2 PPO-Clip 6 大情形（6 Cases）全景表与 PPO-Penalty 对比</h2>
    <p>
      PPO 论文实际上提出了两个版本：① <strong>PPO-Penalty</strong>（把 KL 散度放进目标当软惩罚 <M tex="\mathbb{E}[r_t\hat{A}_t - \beta D_{\text{KL}}]" /> 并自适应调节 <M tex="\beta" />，后来被大模型 RLHF 沿用！）；② <strong>PPO-Clip</strong>（直接截断概率比 <M tex="r_t(\theta)" />，实证效果最佳且最简洁）。下表彻底拆解 PPO-Clip 在 3 个区间 × 正负优势组合出的全部 <strong>6 大情形</strong>（设 <M tex="\epsilon = 0.2" />）：
    </p>

    <FormulaBox
      title="PPO-Clip 截断代理目标函数"
      tex="L^{\text{CLIP}}(\theta) = \mathbb{E}_t \!\left[\, \min\!\Big(\, r_t(\theta)\,\hat{A}_t,\; \text{clip}\big(r_t(\theta),\, 1-\epsilon,\, 1+\epsilon\big)\,\hat{A}_t \,\Big) \,\right], \qquad r_t(\theta) = \frac{\pi_\theta(a_t \mid s_t)}{\pi_{\theta_{\text{old}}}(a_t \mid s_t)}"
    />

    <div className="my-5 rounded-xl border border-stone-200 bg-white overflow-hidden shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-stone-100/90 border-b border-stone-200 text-stone-700">
              <th className="py-2.5 px-3 font-bold">情形</th>
              <th className="py-2.5 px-3 font-bold">比率区间</th>
              <th className="py-2.5 px-3 font-bold">优势符号</th>
              <th className="py-2.5 px-3 font-bold">数值举例 (ε=0.2)</th>
              <th className="py-2.5 px-3 font-bold">min 选中项与梯度行为</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 text-stone-700">
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">Case 1</td>
              <td className="py-2.5 px-3 font-mono">[0.8, 1.2]</td>
              <td className="py-2.5 px-3 font-mono text-emerald-700 font-bold">Â &gt; 0 (好动作)</td>
              <td className="py-2.5 px-3 font-mono">r=1.1, Â=+1 → min(1.1, 1.1)</td>
              <td className="py-2.5 px-3">安全区内正常激活：<strong>提高</strong>该好动作概率</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">Case 2</td>
              <td className="py-2.5 px-3 font-mono">[0.8, 1.2]</td>
              <td className="py-2.5 px-3 font-mono text-rose-700 font-bold">Â &lt; 0 (坏动作)</td>
              <td className="py-2.5 px-3 font-mono">r=0.9, Â=-1 → min(-0.9, -0.9)</td>
              <td className="py-2.5 px-3">安全区内正常激活：<strong>压低</strong>该坏动作概率</td>
            </tr>
            <tr className="bg-amber-50/40">
              <td className="py-2.5 px-3 font-semibold text-stone-900">Case 3</td>
              <td className="py-2.5 px-3 font-mono">r &lt; 0.8</td>
              <td className="py-2.5 px-3 font-mono text-emerald-700 font-bold">Â &gt; 0 (改反了!)</td>
              <td className="py-2.5 px-3 font-mono">r=0.5, Â=+1 → min(<strong>0.5</strong>, 0.8)</td>
              <td className="py-2.5 px-3"><strong>不截断！</strong>好动作被压得太低，min 选中未截断项，用完整正梯度迅速拉回！</td>
            </tr>
            <tr className="bg-rose-50/45">
              <td className="py-2.5 px-3 font-semibold text-stone-900">Case 4</td>
              <td className="py-2.5 px-3 font-mono">r &lt; 0.8</td>
              <td className="py-2.5 px-3 font-mono text-rose-700 font-bold">Â &lt; 0 (压太狠!)</td>
              <td className="py-2.5 px-3 font-mono">r=0.5, Â=-1 → min(-0.5, <strong>-0.8</strong>)</td>
              <td className="py-2.5 px-3"><strong>触发截断（梯度=0）！</strong>坏动作已被压低超 20%，停止继续过度惩罚防坍塌！</td>
            </tr>
            <tr className="bg-rose-50/45">
              <td className="py-2.5 px-3 font-semibold text-stone-900">Case 5</td>
              <td className="py-2.5 px-3 font-mono">r &gt; 1.2</td>
              <td className="py-2.5 px-3 font-mono text-emerald-700 font-bold">Â &gt; 0 (涨太猛!)</td>
              <td className="py-2.5 px-3 font-mono">r=1.5, Â=+1 → min(1.5, <strong>1.2</strong>)</td>
              <td className="py-2.5 px-3"><strong>触发截断（梯度=0）！</strong>好动作已被放大超 20%，设平顶上限阻止步子迈太大！</td>
            </tr>
            <tr className="bg-amber-50/40">
              <td className="py-2.5 px-3 font-semibold text-stone-900">Case 6</td>
              <td className="py-2.5 px-3 font-mono">r &gt; 1.2</td>
              <td className="py-2.5 px-3 font-mono text-rose-700 font-bold">Â &lt; 0 (改反了!)</td>
              <td className="py-2.5 px-3 font-mono">r=1.5, Â=-1 → min(<strong>-1.5</strong>, -1.2)</td>
              <td className="py-2.5 px-3"><strong>不截断！</strong>坏动作反而被调高了，min 选中更负的 -1.5，保留猛烈负梯度立刻纠偏！</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <PpoClipLab />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">8.3 《The 37 Implementation Details of PPO》核心工程清单</h2>
    <p>
      强化学习界有一句名言：“PPO 的论文只有 10 行核心公式，但决定成败的是背后 37 个工程实现细节。”下面提炼出工业复现中最关键的 6 条黄金实践：
    </p>
    <div className="my-5 grid grid-cols-1 md:grid-cols-2 gap-3.5 text-sm">
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1">
        <div className="text-xs font-bold text-stone-900">① 正交初始化 + Actor 输出头 0.01 缩放</div>
        <p className="text-xs text-stone-600 leading-relaxed">
          隐藏层采用正交初始化（缩放 <M tex="\sqrt{2}" />），而 Actor 最后一层线性层权重乘以极小的 <strong>0.01</strong>——确保训练伊始策略对所有动作输出近似均匀分布，最大化初始探索！
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1">
        <div className="text-xs font-bold text-stone-900">② Mini-batch 级优势标准化与学习率线性退火</div>
        <p className="text-xs text-stone-600 leading-relaxed">
          在每个 Mini-batch 内而非整个 Rollout 上做 <M tex="(\hat{A}-\mu)/(\sigma+10^{-8})" />；同时让学习率随总步数线性退火至 0，防止训练末期策略在最优点附近来回震荡。
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1">
        <div className="text-xs font-bold text-stone-900">③ 区分真正终止（Terminated）与超时截断（Truncated）</div>
        <p className="text-xs text-stone-600 leading-relaxed">
          倒立摆倒下时下一步价值必须为 0；但若达到 200 步时间上限被迫截断，必须用 <M tex="V(s_{\text{next}})" /> 自举，否则会误导 Critic 以为第 200 步之后价值突降为 0！
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1">
        <div className="text-xs font-bold text-stone-900">④ Approx KL 早停与全局梯度裁剪</div>
        <p className="text-xs text-stone-600 leading-relaxed">
          实时监控无偏非负近似 KL <M tex="\mathbb{E}[(r-1)-\log r]" />，若超标（如 <M tex="> 0.02" />）立刻跳出剩余 Epoch；每次反向传播施加 <code>clip_grad_norm_(0.5)</code> 锁死梯度尖峰。
        </p>
      </div>
    </div>

    <AlgorithmBox
      title="Algorithm 6 · PPO-Clip 完整工业级训练伪代码（CleanRL 规范）"
      inputs={<>Rollout 步数 <M tex="N=512" />，复用轮数 <M tex="K=4" />，Mini-batch <M tex="B=64" />，截断 <M tex="\epsilon=0.2" />，<M tex="\gamma=0.99,\,\lambda=0.95" /></>}
      steps={[
        { content: <><strong>For</strong> 更新轮次 <M tex="u = 1, 2, \dots, U" /> <strong>do</strong>:</> },
        { indent: 1, content: <>冻结当前策略为 <M tex="\pi_{\text{old}}" />；交互收集 <M tex="N" /> 步轨迹，缓存 <M tex="\big(s_t, a_t, r_t, d_t, \log\pi_{\text{old}}, V_t\big)" /></> },
        { indent: 1, content: <>用末尾状态 <M tex="V(s_N)" /> 自举，倒序算 GAE <M tex="\hat{A}_t" />、价值目标 <M tex="R_t = \hat{A}_t + V_t" />，并对 <M tex="\hat{A}" /> 标准化</> },
        { indent: 1, content: <><strong>For</strong> <M tex="\text{epoch} = 1 \text{ to } K" /> <strong>do</strong>:</> },
        { indent: 2, content: <>打乱样本切分为大小为 <M tex="B" /> 的 Mini-batch；计算新策略比率 <M tex="r_t(\theta) = \exp(\log\pi_\theta - \log\pi_{\text{old}})" /></> },
        { indent: 2, content: <>计算总损失 <M tex="\mathcal{L} = -L^{\text{CLIP}}(\theta) + 0.5\,\text{MSE}(V_\phi, R) - 0.01\,\mathcal{H}(\pi_\theta)" />，梯度裁剪（<code>max_norm=0.5</code>）后 Adam 更新</> },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">8.4 配套 Python 代码实现</h2>
    <CodeBlock
      code={ch08Code}
      filename="code/ch08_ppo.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch08_ppo.py"
      summary="PyTorch 完整实现标准 PPO-Clip（固定长度 Rollout 收集 + GAE 优势标准化 + 4 Epoch Mini-batch 复用 + 策略/价值/熵联合损失），在 CPU 上 3 秒内稳定跑出接近满分的 CartPole 策略。"
    />

    <QuizBlock
      chapterId="ch08"
      onComplete={onQuizComplete}
      questions={[
        {
          question: '性能差异引理（PDL）告诉我们 J(π\') - J(π) 等于新策略分布 d^{π\'} 下的旧优势期望；为什么 TRPO/PPO 可以用旧分布 d^π 替代它来构造代理目标？',
          options: [
            '因为所有策略的状态访问分布 d^π 都完全相同',
            '因为当 π\' 足够靠近 π（KL 散度很小）时，用 d^π 替代 d^{π\'} 带来的是二阶高阶小量误差，代理目标与真实目标不仅函数值一致且一阶梯度严格相等',
            '因为 d^π 总是等于常数 1',
          ],
          answerIndex: 1,
          explanation: '这就是“局部信任域（Trust Region）”的数学本质：只有在 π 附近的极小邻域内，用旧数据构造的代理目标才准确；一旦走出邻域，误差项 C·D_KL 会迅速失控！',
        },
        {
          question: '在 PPO 的 37 项工程细节中，为什么推荐把 Actor 策略网络最后一层输出权重初始化得非常小（缩放系数 0.01）？',
          options: [
            '为了防止显存溢出',
            '让初始策略 logits 接近 0，经 Softmax 后对所有动作输出近似均匀概率分布，确保训练初期充分探索而不盲目偏向某个随机动作',
            '为了加速矩阵乘法 100 倍',
          ],
          answerIndex: 1,
          explanation: '如果随机初始化导致某个动作初始概率高达 0.9，策略很容易在刚开始就陷入局部次优；0.01 缩放让初始熵接近理论最大值。',
        },
      ]}
    />
  </article>
);
