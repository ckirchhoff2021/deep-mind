import React from 'react';
import { M, FormulaBox, DerivationBox } from '../components/Math';
import { Callout } from '../components/Callout';
import { CodeBlock } from '../components/CodeBlock';
import { QuizBlock } from '../components/QuizBlock';
import { AlgorithmBox } from '../components/AlgorithmBox';
import { WorkedExample } from '../components/WorkedExample';
import { DpoPipelineDiagram } from '../components/Diagrams';
import { RlhfDpoLab } from '../labs/RlhfDpoLab';
import ch10Code from '@code/ch10_dpo_variants.py?raw';

export const Ch10Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：如何把四模型在线 PPO 压缩成一条纯监督偏好损失？">
      <p>
        第 9 章的四模型 PPO-RLHF 显存开销巨大、采样缓慢、超参敏感。<strong>DPO（Direct Preference Optimization, Rafailov et al., 2023）</strong>洞察到一个惊艳的数学对偶：<strong>在带 KL 约束的 RLHF 优化中，最优策略与奖励函数存在一一对应的闭式映射——语言模型本身就是隐式奖励模型！</strong>
      </p>
      <p>
        本章将带你零跳步完成 DPO 变分证明，拆解张量级损失计算与<strong>概率双降</strong>暗礁，横评 <strong>7 大现代偏好优化算法（DPO / cDPO / IPO / KTO / ORPO / SimPO / RPO）</strong>，并剖析离线 DPO 的理论短板与迭代 DPO 破局方案。
      </p>
    </Callout>

    <DpoPipelineDiagram />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">10.1 从 RLHF 到 DPO：四步零跳步完整变分证明</h2>

    <DerivationBox
      title="严格数学证明：DPO 如何与带 KL 约束的最优 RLHF 完全等价"
      steps={[
        {
          label: '引入配分函数 Z(x)，把 RLHF 最大化目标配凑成 KL 散度最小化',
          tex: '\\begin{aligned}\nZ(x) &\\triangleq \\sum_{y} \\pi_{\\text{ref}}(y \\mid x)\\exp\\!\\left(\\frac{1}{\\beta} r(x, y)\\right), \\qquad \\pi^*(y \\mid x) \\triangleq \\frac{1}{Z(x)}\\,\\pi_{\\text{ref}}(y \\mid x)\\exp\\!\\left(\\frac{1}{\\beta} r(x, y)\\right) \\\\[10pt]\nJ_{\\text{RLHF}}(\\pi) &= \\mathbb{E}_{y \\sim \\pi}\\!\\left[r(x,y) - \\beta\\log\\frac{\\pi(y \\mid x)}{\\pi_{\\text{ref}}(y \\mid x)}\\right] = -\\beta\\,D_{\\text{KL}}\\big(\\pi(\\cdot \\mid x)\\,\\|\\,\\pi^*(\\cdot \\mid x)\\big) + \\beta\\log Z(x)\n\\end{aligned}',
          note: <>由于 <M tex="D_{\text{KL}} \ge 0" /> 且仅当两分布完全一致时取等号，无论奖励函数 <M tex="r" /> 长什么样，RLHF 的唯一全局最优策略必为玻尔兹曼分布 <M tex="\pi^*(y|x)" />。</>,
        },
        {
          label: '两边取对数，用最优策略反解出奖励函数（重参数化技巧）',
          tex: 'r(x, y) = \\beta\\log\\frac{\\pi^*(y \\mid x)}{\\pi_{\\text{ref}}(y \\mid x)} + \\beta\\log Z(x)',
        },
        {
          label: '代入 Bradley-Terry 偏好模型，难算的配分函数 Z(x) 精确抵消！',
          tex: 'P^*(y_w \\succ y_l \\mid x) = \\sigma\\big(r(x, y_w) - r(x, y_l)\\big) = \\sigma\\!\\left( \\beta\\log\\frac{\\pi^*(y_w \\mid x)}{\\pi_{\\text{ref}}(y_w \\mid x)} - \\beta\\log\\frac{\\pi^*(y_l \\mid x)}{\\pi_{\\text{ref}}(y_l \\mid x)} \\right)',
          note: <>项 <M tex="\beta \log Z(x)" /> 只依赖提示词 <M tex="x" /> 而与回复 <M tex="y" /> 无关，在 <M tex="r(x, y_w) - r(x, y_l)" /> 作差时精确消去！</>,
        },
        {
          label: <>对参数化策略 <M tex="\pi_\theta" /> 做最大似然并求梯度——洞见自适应加权机制</>,
          tex: '\\nabla_\\theta \\mathcal{L}_{\\text{DPO}}(\\theta) = -\\beta\\,\\mathbb{E}_{(x,y_w,y_l)}\\!\\Big[\\, \\underbrace{\\sigma\\big(\\hat{r}_\\theta(x, y_l) - \\hat{r}_\\theta(x, y_w)\\big)}_{\\text{排序越错，权重越接近 }1}\\Big(\\nabla_\\theta \\log \\pi_\\theta(y_w \\mid x) - \\nabla_\\theta \\log \\pi_\\theta(y_l \\mid x)\\Big) \\,\\Big]',
          note: <>隐式奖励定义为 <M tex="\hat{r}_\theta(x, y) = \beta \log \frac{\pi_\theta(y|x)}{\pi_{\text{ref}}(y|x)}" />。模型把好/坏回复排反得越离谱，自适应权重越趋近 1、纠偏梯度越猛烈；已排对则自动松手防过拟合。</>,
        },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">10.2 张量级损失计算、长度偏置与“概率双降”暗礁</h2>
    <p>
      实际训练中，每条序列对数概率由 Response Mask 掩码求和得出：<M tex="\log \pi_\theta(y \mid x) = \sum_{t=1}^{|y|} M_t \log \pi_\theta(y_t \mid x, y_{<t})" />。但在真实大模型微调中，原始 DPO 很快暴露出三大著名陷阱：
    </p>
    <ul className="list-disc pl-6 space-y-2 text-sm">
      <li><strong>陷阱 ① 概率双降（Likelihood Displacement）</strong>：DPO 仅约束差值 <M tex="\Delta_w - \Delta_l" /> 增大。在共享词表与 Softmax 归一化下，压低 <M tex="y_l" /> 往往会连带把语义相近的 <M tex="y_w" /> 概率一起拉低（只是 <M tex="y_l" /> 掉得更快，所以 Margin 照样在涨、Loss 照样在降！），导致生成质量变怪、甚至把概率质量泄漏到未见词元上。<strong>解法（RPO / DPO+NLL）</strong>：叠加一小项正样本监督损失 <M tex="-\alpha \frac{1}{|y_w|}\log\pi_\theta(y_w|x)" /> 死死锚住好回复概率！</li>
      <li><strong>陷阱 ② 长度偏置（Length Exploitation）</strong>：由于序列对数概率是对所有 Token 求和，若数据集中好回复普遍更长，模型会学出通过无限啰嗦来刷高隐式奖励。<strong>解法（SimPO）</strong>：改为按回复长度取平均 <M tex="\frac{1}{|y|}\log\pi_\theta(y|x)" />！</li>
      <li><strong>陷阱 ③ 确定性偏好过拟合</strong>：如果同一 Prompt 始终标注 <M tex="y_w \succ y_l" />（概率为 1），为了把 <M tex="\sigma(\Delta \hat{r})" /> 推到 1，模型会把 <M tex="\Delta \hat{r} \to +\infty" />，彻底撕碎 KL 约束！<strong>解法</strong>：<strong>IPO</strong>（平方损失设有限目标间隔）或 <strong>cDPO</strong>（标签平滑）。</li>
    </ul>

    <WorkedExample title="手算演练：一次前向传播完整算出 DPO、RPO 与 SimPO 标量损失（β = 0.5）" summary="代入 4-Token 偏好对的真实对数概率，直观对比三者数值与梯度权重">
      <p>设 <M tex="|y_w| = |y_l| = 4" />，参考模型给出 <M tex="\log \pi_{\text{ref}}(y_w|x) = -5.0,\; \log \pi_{\text{ref}}(y_l|x) = -5.2" />；当前策略给出 <M tex="\log \pi_\theta(y_w|x) = -5.4,\; \log \pi_\theta(y_l|x) = -4.0" />（排反了！）：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li>对数比偏移：<M tex="\Delta_w = -5.4 - (-5.0) = -0.4" />，<M tex="\Delta_l = -4.0 - (-5.2) = +1.2" />。</li>
        <li>隐式奖励与边际：<M tex="\hat{r}_w = -0.20,\; \hat{r}_l = +0.60 \implies \hat{r}_w - \hat{r}_l = -0.80" />。</li>
        <li><strong>标准 DPO</strong>：<M tex="\mathcal{L}_{\text{DPO}} = -\log\sigma(-0.80) = \mathbf{1.171}" />，自适应权重 <M tex="\sigma(+0.80) = \mathbf{69.0\%}" />。</li>
        <li><strong>RPO (DPO+NLL, <M tex="\alpha=0.15" />)</strong>：叠加正样本 NLL <M tex="0.15 \times (5.4 / 4) = 0.203" />，总损失 <M tex="\mathbf{1.374}" />，阻止好回复概率下跌。</li>
      </ul>
    </WorkedExample>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">10.3 现代偏好优化 7 大算法数学全景对照</h2>

    <FormulaBox
      title="偏好优化家族核心损失公式一览（记 Δ_y = log π_θ(y|x) - log π_ref(y|x)）"
      tex="\begin{aligned}
\text{DPO:}\quad & \mathcal{L} = -\log \sigma\!\big(\beta(\Delta_w - \Delta_l)\big) \\[6pt]
\text{cDPO (标签平滑):}\quad & \mathcal{L} = -(1-\varepsilon)\log\sigma\!\big(\beta(\Delta_w-\Delta_l)\big) - \varepsilon\log\sigma\!\big(-\beta(\Delta_w-\Delta_l)\big) \\[6pt]
\text{IPO (抗过拟合):}\quad & \mathcal{L} = \left(\Delta_w - \Delta_l - \frac{1}{2\beta}\right)^2 \\[6pt]
\text{SimPO (无参考):}\quad & \mathcal{L} = -\log\sigma\!\left(\frac{\beta}{|y_w|}\log \pi_\theta(y_w \mid x) - \frac{\beta}{|y_l|}\log \pi_\theta(y_l \mid x) - \gamma_{\text{margin}}\right) \\[6pt]
\text{ORPO (一阶段):}\quad & \mathcal{L} = \mathcal{L}_{\text{SFT}}(y_w) - \lambda\log\sigma\!\left(\log\frac{\text{odds}_\theta(y_w \mid x)}{\text{odds}_\theta(y_l \mid x)}\right), \quad \text{odds}_\theta = \frac{P_\theta}{1 - P_\theta} \\[6pt]
\text{KTO (非成对赞/踩):}\quad & \mathcal{L} = \lambda_y\Big(1 - \sigma\!\big(s_y\cdot\beta(\Delta_y - z_{\text{ref}})\big)\Big), \quad s_y = \begin{cases}+1,&\text{点赞}\\ -1,&\text{点踩}\end{cases}
\end{aligned}"
      symbols={[
        { tex: '\\text{IPO (DeepMind)}', meaning: '把对数 Sigmoid 换成二次回归至有限目标间隔 1/(2β)，即使数据 100% 确定也不会把 KL 推向无穷大！', color: 'sky' },
        { tex: '\\text{KTO (前景理论)}', meaning: '现实业务往往只有孤立的“用户点赞/点踩”而没有同一题的成对好坏回复！KTO 借鉴行为经济学损失厌恶权重（λ_U > λ_D）直接消费非成对二元反馈', color: 'violet' },
        { tex: '\\text{ORPO (单阶段合并)}', meaning: '把 SFT 交叉熵与胜算比（Odds Ratio）惩罚融合成一步训练，彻底取消 SFT→DPO 两阶段与参考模型！', color: 'amber' },
        { tex: '\\text{RPO / DPO+NLL}', meaning: '标准 DPO + α·NLL(y_w)，Llama-3.1 与主流开源大模型最稳妥的工业配方', color: 'emerald' },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">10.4 理论深水区：离线 DPO 的 OOD 鸿沟与在线迭代 DPO</h2>
    <p>
      Xu 等人（2024, <em>Is DPO Superior to PPO for LLM Alignment?</em>）从理论与大规模实证揭示了一个深刻结论：<strong>纯离线 DPO 在分布外（Out-of-Distribution, OOD）泛化上系统性弱于在线 PPO！</strong>
    </p>
    <p>
      原因在于：离线数据集只覆盖了极窄的回复子空间，DPO 在未见过的 OOD 回复上缺乏实时采样与奖励模型纠偏，容易把概率质量意外推到“不在数据集里、却很奇怪的回复”上；而 PPO 每次都会用最新策略亲自生成新样本并让 RM 当场“敲打纠偏”。
    </p>
    <p>
      工业界的最优折中方案正是 <strong>在线迭代 DPO（Iterative / Online DPO，Llama-3 / Qwen2.5 标配）</strong>：每隔几千步暂停训练，用当前最新策略 <M tex="\pi_{\theta}^{(k)}" /> 对新一批 Prompt 采样 <M tex="N" /> 条回复，调用强 Reward Model 或 LLM-as-a-Judge 挑出最好与最差组成全新 <strong>On-Policy 偏好对</strong>，再跑下一轮 DPO——既保留了 DPO 极低的显存与代码复杂度，又夺回了在线探索纠偏的上限！
    </p>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">10.5 工业级 DPO 训练流水线与实战排坑清单</h2>
    <AlgorithmBox
      title="Algorithm 8 · DPO / Iterative DPO 完整工业训练流水线"
      inputs={<>SFT 模型、偏好数据集 <M tex="\mathcal{D} = \{(x_i, y_w^{(i)}, y_l^{(i)})\}" />、<M tex="\beta \in [0.05, 0.5]" />、学习率 <M tex="\text{lr} \approx 5\times 10^{-7}" /></>}
      steps={[
        { content: <><strong>阶段 1（On-Policy 数据清洗）：</strong>优先用当前 SFT 模型自身采样造偏好对；剔除 <M tex="|y_w| \gg |y_l|" /> 的严重长度失衡样本与 RM 分差过小的模糊噪声对</> },
        { content: <><strong>阶段 2（离线预计算 Reference 省一半显存）：</strong>训练前用冻结 <M tex="\pi_{\text{ref}}" /> 单次推理缓存全部 <M tex="(\log\pi_{\text{ref}}(y_w|x),\, \log\pi_{\text{ref}}(y_l|x))" />，正式训练时彻底释放参考模型显存！</> },
        { content: <><strong>阶段 3（2B 合并高效前向）：</strong>将每批 <M tex="(x, y_w)" /> 与 <M tex="(x, y_l)" /> 沿 Batch 维拼接为 <M tex="2B" /> 一次性前向，按掩码聚合得 <M tex="\log\pi_\theta(y_w|x)" /> 与 <M tex="\log\pi_\theta(y_l|x)" /></> },
        { content: <><strong>阶段 4（短周期训练与防过拟合监控）：</strong>严格控制在 <strong>1~2 Epoch</strong> + Cosine LR 衰减 + 10% Warmup！警惕：若验证集 <code>rewards/accuracies</code> 冲到 99% 但 <code>logps/chosen</code> 持续暴跌，说明已发生严重过拟合与概率双降，应立刻回退检查点并提高 <M tex="\beta" /> 或加入 NLL 项！</> },
      ]}
    />

    <RlhfDpoLab defaultTab="dpo" />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">10.6 配套 PyTorch 完整实现（DPO / cDPO / RPO / SimPO 横向实验）</h2>
    <CodeBlock
      code={ch10Code}
      filename="code/ch10_dpo_variants.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch10_dpo_variants.py"
      summary="在同一微缩语言模型与偏好数据集上，实现离线预计算 ref_logp 省显存技巧，并横向对比标准 DPO、cDPO（标签平滑）、RPO（DPO+NLL 抗概率双降）与无参考模型 SimPO 的真实对齐质量、KL 散度与偏好准确率。"
    />

    <QuizBlock
      chapterId="ch10"
      onComplete={onQuizComplete}
      questions={[
        {
          question: 'IPO（Identity Preference Optimization）将 DPO 的 -log σ(βΔ) 改为平方损失 (Δ - 1/(2β))²，是为了克服 DPO 的哪项理论缺陷？',
          options: [
            '为了解决没有成对数据的问题',
            '当某偏好对具有确定性偏好（100% 偏向 y_w）时，DPO 为了让 Sigmoid 趋近 1 会把隐式奖励差无限拉大从而破坏 KL 正则；IPO 用有限目标值 1/(2β) 彻底防止过拟合',
            '为了去掉策略模型 π_θ',
          ],
          answerIndex: 1,
          explanation: '在确定性偏好数据上，-log σ(z) 只有当 z → +∞ 时才归零，导致模型不管 β 多大都要彻底偏离 π_ref；IPO 强制将间隔稳定在 1/(2β) 附近。',
        },
        {
          question: '如果业务场景只有大量独立的“用户点赞/点踩”单条回复日志，没有同一 Prompt 下的成对好坏回复，最适合选用哪种偏好优化算法？',
          options: [
            '标准 DPO',
            'KTO（Kahneman-Tversky Optimization），直接利用非成对的二元好/坏信号与前景理论非对称权重进行对齐',
            'Q-Learning',
          ],
          answerIndex: 1,
          explanation: 'KTO 打破了必须构造 (x, y_w, y_l) 成对数据的枷锁，只需单条样本的二元反馈即可训练，极大拓宽了工业真实日志的数据利用率。',
        },
        {
          question: '为什么“在线迭代 DPO（Iterative DPO）”能显著缩小离线 DPO 与在线 PPO 之间的性能差距？',
          options: [
            '因为迭代 DPO 每一轮都用最新策略重新采样构造 On-Policy 偏好对，及时纠正策略在分布外（OOD）区域新冒出的错误回复',
            '因为迭代 DPO 重新加回了 Critic 网络',
            '因为迭代 DPO 把学习率放大了 100 倍',
          ],
          answerIndex: 0,
          explanation: '静态离线数据无法覆盖策略演化后的新分布，周期性 On-Policy 重采样是打通 DPO 上限的核心工业范式。',
        },
      ]}
    />
  </article>
);
