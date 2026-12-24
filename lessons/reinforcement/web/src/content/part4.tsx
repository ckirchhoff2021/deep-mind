import React from 'react';
import { M, FormulaBox, DerivationBox } from '../components/Math';
import { Callout } from '../components/Callout';
import { CodeBlock } from '../components/CodeBlock';
import { QuizBlock } from '../components/QuizBlock';
import { AlgorithmBox } from '../components/AlgorithmBox';
import { WorkedExample } from '../components/WorkedExample';
import {
  RlhfArchitectureDiagram,
  DpoPipelineDiagram,
  GrpoPipelineDiagram,
} from '../components/Diagrams';
import { RlhfDpoLab } from '../labs/RlhfDpoLab';
import { GrpoLab } from '../labs/GrpoLab';
import ch09Code from '@code/ch09_llm_ppo_rlhf.py?raw';
import ch10Code from '@code/ch10_dpo_variants.py?raw';
import ch11Code from '@code/ch11_grpo_rlvr.py?raw';

/* ============================================================================
 * 第 9 章：大模型中的 PPO（RLHF 全链路：奖励设计、损失函数计算与四模型训练流程）
 * ============================================================================ */
export const Ch09Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：为什么大模型做完预训练 + SFT，仍需要 PPO 强化学习？">
      <p>
        预训练（Next-Token Prediction）和有监督微调（SFT）都属于<strong>模仿学习</strong>：交叉熵损失把“多写一个无伤大雅的过渡词”和“把核心事实彻底编错”几乎同等惩罚，且只教会模型“正样本长什么样”，没有让模型在生成整段回复后对比“好回答 vs 坏回答”的全局反馈。
      </p>
      <p>
        <strong>RLHF（InstructGPT / ChatGPT 奠基范式）</strong>将大语言模型严格映射为一个 <strong>Token 级马尔可夫决策过程</strong>，通过「人类偏好 → 奖励模型 → Token 级 PPO 协同优化」把模型行为精准对齐到人类意图。
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.1 大模型文本生成的精确 MDP 建模与响应掩码</h2>
    <p>
      假设输入提示词为 <M tex="x = (x_1, \dots, x_m)" />，模型自回归生成的回复为 <M tex="y = (y_1, \dots, y_T)" />（其中 <M tex="y_T = \texttt{<EOS>}" />）。在 LLM 的 MDP 视角下：
    </p>
    <ul className="list-disc pl-6 space-y-1.5 text-sm">
      <li><strong>状态 <M tex="s_t = (x, y_{<t})" /></strong>：提示词与截至第 <M tex="t-1" /> 步已生成的所有前缀 Token。</li>
      <li><strong>动作 <M tex="a_t = y_t \in \mathcal{V}" /></strong>：从词表（如 <M tex="|\mathcal{V}| = 151{,}936" />）中采样下一个词元；状态转移是确定性拼接 <M tex="s_{t+1} = (s_t, y_t)" />。</li>
      <li><strong>响应掩码（Response Mask）<M tex="M_t \in \{0, 1\}" /></strong>：工业实现中最容易踩坑的张量细节！对于 Prompt 区域与 Padding 区域必须设 <M tex="M_t = 0" />，<strong>仅对 Assistant 实际生成的回复 Token 设 <M tex="M_t = 1" /></strong>，确保所有 KL 惩罚、GAE 优势、策略与价值损失都不污染提示词。</li>
    </ul>

    <RlhfArchitectureDiagram />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.2 奖励设计全景：从 Bradley-Terry 奖励模型到 Token 级复合奖励</h2>
    <p>
      大模型 PPO 成败的一半取决于<strong>奖励设计（Reward Design）</strong>。它包含“句子级打分模型”与“Token 级实时塑形”两层精密构造：
    </p>

    <FormulaBox
      title="第一层：Bradley-Terry 奖励模型训练损失（含可选 Margin 扩展）"
      tex="\mathcal{L}_{\text{RM}}(\phi) = -\mathbb{E}_{(x,\, y_w,\, y_l) \sim \mathcal{D}} \!\left[\, \log \sigma\!\Big( r_\phi(x, y_w) - r_\phi(x, y_l) - m(x, y_w, y_l) \Big) \,\right]"
      symbols={[
        { tex: 'r_\\phi(x, y) \\in \\mathbb{R}', meaning: '结构上取 SFT 模型去掉 LM Head，换上一个 Linear(d_model, 1) 的标量价值头，读取 <EOS> 位置隐藏态输出整句总分', color: 'sky' },
        { tex: 'm(x, y_w, y_l) \\ge 0', meaning: 'Llama-2 等引入的偏好置信度 Margin：人类认为“好得多”的样本给更大间隔，微小差异给小间隔，防过拟合', color: 'amber' },
        { tex: '\\text{平移不变性}', meaning: '由于只依赖差值 r_w - r_l，RM 分数存在任意常数偏移！工程中常在验证集上白化（减去均值、除以标准差）并对极端值做 Clip', color: 'emerald' },
      ]}
    />

    <p>
      如果只把整句末尾的 <M tex="r_\phi(x, y)" /> 扔给 PPO，策略很快会利用奖励模型的分布外盲区（Goodhart 定律）钻空子输出乱码或浮夸套话（<strong>Reward Hacking</strong>）。因此，工业界在<strong>每一个生成 Token 位置 <M tex="t" /></strong> 构造如下<strong>复合奖励张量</strong>：
    </p>

    <FormulaBox
      title="第二层：Token 级复合奖励构造（KL 塑形 + 末端 RM 奖励）"
      tex="r_t = \begin{cases}
-\beta \, \log \dfrac{\pi_\theta(y_t \mid x, y_{<t})}{\pi_{\text{ref}}(y_t \mid x, y_{<t})}, & 1 \le t < T \\[12pt]
r_\phi^{\text{norm}}(x, y) - \beta \, \log \dfrac{\pi_\theta(y_T \mid x, y_{<T})}{\pi_{\text{ref}}(y_T \mid x, y_{<T})}, & t = T \;\;(\texttt{<EOS>})
\end{cases}"
      symbols={[
        { tex: '-\\beta\\,\\log\\frac{\\pi_\\theta}{\\pi_{\\text{ref}}}', meaning: '每个 Token 一步一罚：一旦某步选词分布严重偏离 SFT 参考模型，立刻产生密集负奖励拉回正轨', color: 'rose' },
        { tex: '\\beta \\in [0.01,\\, 0.2]', meaning: 'KL 惩罚系数；自适应控制器会根据实测 KL 与目标值 KL_target 的偏差动态调大或调小 β', color: 'amber' },
        { tex: '\\gamma = 1.0,\\; \\lambda = 0.95', meaning: 'LLM 回合长度有限且总分在末尾给出，因此 RLHF 中折扣因子通常直接设为 γ = 1.0（不折现末尾答案质量！）', color: 'sky' },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.3 Token 级 PPO 损失函数的四项精确计算</h2>
    <p>
      给定形状为 <M tex="(B, T)" /> 的回复张量与掩码 <M tex="M_{b,t}" />，首先沿时间维度 <M tex="t = T \to 1" /> 倒序计算 <strong>Token 级 GAE 优势</strong>（<M tex="\delta_t = r_t + \gamma V_{\text{old}}(s_{t+1}) - V_{\text{old}}(s_t)" />，<M tex="\hat{A}_t = \delta_t + \gamma\lambda \hat{A}_{t+1}" />，并对有效掩码区域做全局白化标准化）以及 Critic 的回归目标 <M tex="R_t = \hat{A}_t + V_{\text{old}}(s_t)" />。随后计算四项联合损失：
    </p>

    <FormulaBox
      title="大模型 PPO 完整联合损失函数（带 Masked Mean 与 Clipped Value Loss）"
      tex="\begin{aligned}
\mathcal{L}_{\text{policy}}(\theta) &= -\frac{1}{\sum M_{b,t}} \sum_{b,t} M_{b,t} \min\!\Big( \rho_{b,t}(\theta)\hat{A}_{b,t},\; \text{clip}\big(\rho_{b,t}(\theta),\, 1-\epsilon,\, 1+\epsilon\big)\hat{A}_{b,t} \Big) \\[10pt]
\mathcal{L}_{\text{value}}(\psi) &= \frac{1}{2 \sum M_{b,t}} \sum_{b,t} M_{b,t} \max\!\Big( \big(V_\psi(s_{b,t}) - R_{b,t}\big)^2,\; \big(V_{\psi}^{\text{clip}}(s_{b,t}) - R_{b,t}\big)^2 \Big) \\[10pt]
\mathcal{L}_{\text{total}}(\theta, \psi) &= \mathcal{L}_{\text{policy}}(\theta) + c_v\,\mathcal{L}_{\text{value}}(\psi) - c_{\text{ent}}\,\mathcal{H}(\pi_\theta) + c_{\text{ptx}}\,\mathcal{L}_{\text{pretrain}}(\theta)
\end{aligned}"
      symbols={[
        { tex: '\\rho_{b,t}(\\theta) = \\exp(\\log \\pi_\\theta - \\log \\pi_{\\text{old}})', meaning: '逐 Token 重要性采样概率比；第一轮内循环开始时恒等于 1.0', color: 'sky' },
        { tex: 'V_{\\psi}^{\\text{clip}} = V_{\\text{old}} + \\text{clip}(V_\\psi - V_{\\text{old}}, -\\epsilon_v, \\epsilon_v)', meaning: '价值截断损失：取“未截断平方误差”与“截断平方误差”的最大值（悲观上界），防止 Critic 在末端大奖励冲击下剧烈震荡', color: 'violet' },
        { tex: 'c_{\\text{ptx}}\\,\\mathcal{L}_{\\text{pretrain}}', meaning: 'InstructGPT 提出的“防对齐税（Alignment Tax）”技巧：混入少量预训练语料交叉熵损失，防止通用知识与代码能力遗忘', color: 'emerald' },
      ]}
    />

    <WorkedExample title="手算 Token 级张量演练：一条 3-Token 回复如何一步步算出最终 PPO Loss？" summary="设 β = 0.1, γ = 1.0, λ = 1.0, ε = 0.2，完整追踪每个 Token 的数值流">
      <p>假设模型对某 Prompt 生成了 3 个回复 Token（<M tex="T = 3" />），RM 给整句打分 <M tex="r_\phi = +2.0" />。采样时记录的旧对数概率、参考对数概率与旧 Critic 估值如下：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li>
          <strong>① 逐 Token KL 与复合奖励</strong>：设 <M tex="\log \pi_{\text{old}} - \log \pi_{\text{ref}} = [0.5,\, 1.0,\, 0.5]" />，则 KL 惩罚为 <M tex="[-0.05,\, -0.10,\, -0.05]" />；末尾叠加 <M tex="r_\phi=+2.0" /> 得最终奖励向量 <M tex="\mathbf{r} = [-0.05,\; -0.10,\; +1.95]" />。
        </li>
        <li>
          <strong>② 倒序计算 Token 级 GAE（设 <M tex="\mathbf{V}_{\text{old}} = [1.0,\, 1.2,\, 1.5]" />，<M tex="V(s_4)=0" />）</strong>：
          <br />· <M tex="t=3" />：<M tex="\delta_3 = 1.95 + 0 - 1.50 = +0.45 \implies \hat{A}_3 = +0.45,\; R_3 = 1.95" />；
          <br />· <M tex="t=2" />：<M tex="\delta_2 = -0.10 + 1.50 - 1.20 = +0.20 \implies \hat{A}_2 = 0.20 + 0.45 = +0.65,\; R_2 = 1.85" />；
          <br />· <M tex="t=1" />：<M tex="\delta_1 = -0.05 + 1.20 - 1.00 = +0.15 \implies \hat{A}_1 = 0.15 + 0.65 = +0.80,\; R_1 = 1.80" />。
        </li>
        <li>
          <strong>③ 第 2 轮 Mini-batch 更新计算 Policy Loss</strong>：设更新后概率比 <M tex="\boldsymbol{\rho} = [1.10,\, 1.35,\, 1.05]" />（第 2 个 Token 超过 <M tex="1+\epsilon=1.20" /> 触发截断！）：
          <br />· 三个 Token 的截断代理值分别为 <M tex="1.10 \times 0.80 = 0.88" />、<M tex="\mathbf{1.20} \times 0.65 = 0.78" />（截断！）、<M tex="1.05 \times 0.45 = 0.4725" />；
          <br />· 取负平均即得本句策略损失 <M tex="\mathcal{L}_{\text{policy}} = -(0.88 + 0.78 + 0.4725)/3 = \mathbf{-0.711}" />。
        </li>
      </ul>
    </WorkedExample>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.4 工业级四模型 PPO-RLHF 完整训练流程与监控诊断</h2>
    <AlgorithmBox
      title="Algorithm 7 · 大模型四模型 PPO-RLHF 完整训练流水线"
      inputs={<>SFT 检查点、训练好的奖励模型 <M tex="r_\phi" />、Rollout 批大小 <M tex="N_{\text{rollout}}" />、PPO 复用轮数 <M tex="K \in [1, 4]" /></>}
      steps={[
        { content: <><strong>阶段 0（关键初始化）：</strong>Actor <M tex="\pi_\theta \leftarrow \text{SFT}" />；Ref <M tex="\pi_{\text{ref}} \leftarrow \text{SFT}" />（冻结）；<strong>Critic <M tex="V_\psi \leftarrow \text{RM}" /></strong>（绝不能随机初始化 Critic 头，且建议先冻结 Actor 单独热身 Critic 若干步，避免初期烂基线把 Actor 梯度带崩！）</> },
        { content: <><strong>阶段 1（Rollout 采样）：</strong>用 vLLM / SGLang 同步当前 Actor 权重，对一批 Prompt 自回归采样回复 <M tex="y" />；前向缓存 <M tex="\log\pi_{\text{old}},\, \log\pi_{\text{ref}},\, V_{\text{old}},\, r_\phi(x, y)" /></> },
        { content: <><strong>阶段 2（经验构造）：</strong>对 <M tex="r_\phi" /> 做裁剪/白化，逐 Token 拼接 <M tex="-\beta\cdot\text{KL}" /> 得到 <M tex="r_t" />，沿有效掩码倒序算 GAE <M tex="\hat{A}_t" /> 并做全局标准化</> },
        { content: <><strong>阶段 3（PPO 多轮更新）：</strong>执行 <M tex="K" /> 轮 Mini-batch 梯度累积更新 Actor 与 Critic（通常 <M tex="\text{lr}_{\text{actor}} \approx 10^{-6}" />、<M tex="\text{lr}_{\text{critic}} \approx 5\times 10^{-6}" />），每步结束同步更新自适应 <M tex="\beta" /></> },
        { content: <><strong>阶段 4（健康仪表盘诊断）：</strong>紧盯六条曲线——① RM 分稳步爬升；② KL 散度控制在 <M tex="2 \sim 15\text{ nats}" />；③ Clip 触发率 <M tex="< 15\%" />；④ 策略熵缓慢下降但不归零；⑤ Critic 解释方差 <M tex="\text{EV} > 0.5" />；⑥ 平均回复长度无异常暴涨</> },
      ]}
    />

    <RlhfDpoLab defaultTab="rlhf" />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.5 配套 PyTorch 完整实现（Token 级 PPO-RLHF）</h2>
    <CodeBlock
      code={ch09Code}
      filename="code/ch09_llm_ppo_rlhf.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch09_llm_ppo_rlhf.py"
      summary="完整实现四模型 Token 级 LLM PPO-RLHF：Bradley-Terry Reward Model 训练 → Critic 继承 RM 权重初始化 → 逐 Token KL 复合奖励 → Token 级 GAE → Clipped Policy Loss + Clipped Value Loss + Entropy Bonus。"
    />

    <QuizBlock
      chapterId="ch09"
      onComplete={onQuizComplete}
      questions={[
        {
          question: '在工业界启动大模型 PPO-RLHF 训练时，为什么普遍用训练好的 Reward Model 权重来初始化 Critic 网络，甚至先单独预热 Critic？',
          options: [
            '因为 Critic 和 RM 的词表不一样',
            '因为 RM 已经学到了判断回复好坏的语义表征；若随机初始化 Critic，训练初期的 GAE 优势全是随机噪声，会直接把 Actor 策略拉崩',
            '为了省去 Reference 模型',
          ],
          answerIndex: 1,
          explanation: 'Critic 负责逐 Token 预测最终能拿到多少 RM 分数。继承 RM 参数并做 Critic Warmup 能让训练第一批就输出可靠的低方差优势信号。',
        },
        {
          question: '在 LLM PPO 中，为什么经常在每个生成 Token 位置施加 -β·KL 惩罚，而把折扣因子 γ 设为 1.0？',
          options: [
            '逐 Token KL 提供密集防跑偏锚定；而回复长度有限且核心 RM 奖励在序列末尾给出，设 γ=1.0 确保开头的思考与措辞同样完整承载最终质量反馈',
            '因为 γ<1 会导致 PyTorch 溢出',
            '为了加快文本生成速度',
          ],
          answerIndex: 0,
          explanation: '如果 γ 设得很小（如 0.9），在 500 Token 长的回复中，末尾 RM 分传回开头 Token 时几乎衰减为 0，模型就学不会开头该如何组织答案！',
        },
        {
          question: '计算大模型 PPO 损失时，Response Mask（响应掩码）的正确做法是什么？',
          options: [
            '对整条序列（包括用户 Prompt、Assistant 回复和 Padding）一起算平均损失',
            '把用户 Prompt 与 Padding 位置置 0，只对模型实际生成的 Assistant 回复 Token 计算 KL、GAE 与 Loss 均值',
            '只对最后一个 <EOS> Token 计算策略梯度',
          ],
          answerIndex: 1,
          explanation: 'Prompt 是环境给定的输入状态，并非模型做出的动作；把 Prompt 混入策略损失会导致严重的梯度污染。',
        },
      ]}
    />
  </article>
);

/* ============================================================================
 * 第 10 章：DPO 与偏好优化家族（变分证明、损失拆解、陷阱与工业训练流程）
 * ============================================================================ */
export const Ch10Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：能不能绕开昂贵的四模型 PPO，直接用监督学习的方式解出 RLHF 最优解？">
      <p>
        第 9 章的 PPO-RLHF 虽然理论完备，但工程门槛高得惊人：同时维护 4 个千亿模型、在线自回归采样极慢、超参（KL 系数、Critic 热身、奖励裁剪）稍有不慎就会崩盘。
      </p>
      <p>
        <strong>DPO（Direct Preference Optimization, Rafailov et al., 2023）</strong>证明了一个惊人的数学事实：<strong>带 KL 约束的 RLHF 优化问题存在闭式最优解，且语言模型本身就是隐式奖励模型！</strong>我们完全可以删掉 Reward Model、删掉 Critic、删掉在线采样，把整个 RLHF 压缩成一条类似二分类交叉熵的简洁损失！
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
          note: <>由于 <M tex="D_{\text{KL}} \ge 0" /> 且仅当两分布完全一致时取等号，无论奖励函数 <M tex="r" /> 长什么样，RLHF 的唯一全局最优策略必为玻尔兹曼分布 <M tex="\pi^*(y|x)" />！</>,
        },
        {
          label: '两边取对数，用最优策略反解出奖励函数（重参数化技巧）',
          tex: 'r(x, y) = \\beta\\log\\frac{\\pi^*(y \\mid x)}{\\pi_{\\text{ref}}(y \\mid x)} + \\beta\\log Z(x)',
        },
        {
          label: '代入 Bradley-Terry 偏好模型，难算的配分函数 Z(x) 精确抵消！',
          tex: 'P^*(y_w \\succ y_l \\mid x) = \\sigma\\big(r(x, y_w) - r(x, y_l)\\big) = \\sigma\\!\\left( \\beta\\log\\frac{\\pi^*(y_w \\mid x)}{\\pi_{\\text{ref}}(y_w \\mid x)} - \\beta\\log\\frac{\\pi^*(y_l \\mid x)}{\\pi_{\\text{ref}}(y_l \\mid x)} \\right)',
          note: <>注意 <M tex="\beta \log Z(x)" /> 只依赖输入提示词 <M tex="x" /> 而不依赖回复 <M tex="y" />，在 <M tex="r(x, y_w) - r(x, y_l)" /> 相减时一正一负完美消失！</>,
        },
        {
          label: <>对参数化策略 <M tex="\pi_\theta" /> 做最大似然并求梯度——洞见自适应加权机制</>,
          tex: '\\nabla_\\theta \\mathcal{L}_{\\text{DPO}}(\\theta) = -\\beta\\,\\mathbb{E}_{(x,y_w,y_l)}\\!\\Big[\\, \\underbrace{\\sigma\\big(\\hat{r}_\\theta(x, y_l) - \\hat{r}_\\theta(x, y_w)\\big)}_{\\text{排序越错，权重越接近 }1}\\Big(\\nabla_\\theta \\log \\pi_\\theta(y_w \\mid x) - \\nabla_\\theta \\log \\pi_\\theta(y_l \\mid x)\\Big) \\,\\Big]',
          note: <>这里定义隐式奖励 <M tex="\hat{r}_\theta(x, y) = \beta \log \frac{\pi_\theta(y|x)}{\pi_{\text{ref}}(y|x)}" />。DPO 绝不是无脑拉高好回复、压低坏回复，而是按当前“排错程度”动态调节每条样本的梯度力度！</>,
        },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">10.2 DPO 损失函数的张量计算细节与“概率双降”暗礁</h2>
    <p>
      在 PyTorch 实际实现 DPO 损失时，每条样本由提示词 <M tex="x" />、偏好回复 <M tex="y_w" /> 与拒绝回复 <M tex="y_l" /> 组成。<strong>最关键的细节是序列对数概率的掩码求和</strong>：
    </p>

    <FormulaBox
      title="序列级条件对数概率与 DPO / SimPO / cDPO / RPO 损失族谱"
      tex="\begin{aligned}
\log \pi_\theta(y \mid x) &= \sum_{t=1}^{|y|} M_t \, \log \pi_\theta(y_t \mid x, y_{<t}) \\[8pt]
\mathcal{L}_{\text{DPO}} &= -\log \sigma\!\big(\beta (\Delta_w - \Delta_l)\big), \qquad \Delta_y = \log\pi_\theta(y \mid x) - \log\pi_{\text{ref}}(y \mid x) \\[8pt]
\mathcal{L}_{\text{cDPO}} &= -(1-\varepsilon)\log\sigma\!\big(\beta(\Delta_w-\Delta_l)\big) - \varepsilon\log\sigma\!\big(-\beta(\Delta_w-\Delta_l)\big) \\[8pt]
\mathcal{L}_{\text{RPO / DPO+NLL}} &= \mathcal{L}_{\text{DPO}} - \alpha\,\frac{1}{|y_w|}\log \pi_\theta(y_w \mid x) \\[8pt]
\mathcal{L}_{\text{SimPO}} &= -\log\sigma\!\left(\frac{\beta}{|y_w|}\log \pi_\theta(y_w \mid x) - \frac{\beta}{|y_l|}\log \pi_\theta(y_l \mid x) - \gamma_{\text{margin}}\right)
\end{aligned}"
      symbols={[
        { tex: '\\text{概率双降 (Likelihood Displacement)}', meaning: '经典 DPO 陷阱：只要 Δ_w - Δ_l 变大损失就会下降，实践中经常出现 log π_θ(y_w) 和 log π_θ(y_l) 同时下跌（只是 y_l 跌得更惨），导致好回复生成概率反而变低！', color: 'rose' },
        { tex: '\\text{RPO / DPO+NLL}', meaning: 'Llama-3.1 与工业界最常用的止血良药：额外叠加一小项好回复的 SFT 交叉熵（α ≈ 0.1~0.2），死死锚定好回复概率不下滑！', color: 'emerald' },
        { tex: '\\text{cDPO (Label Smoothing)}', meaning: '人类偏好标注天然存在 10%~20% 噪声，引入平滑系数 ε=0.1 防止模型死记错误偏好导致过拟合', color: 'amber' },
        { tex: '\\text{SimPO（去参考 + 长度归一化）}', meaning: '原始 DPO 对 Token 概率求和会导致长度偏置（偏好啰嗦长回复）；SimPO 改为按序列长度取平均，并直接去掉 π_ref 省一半显存！', color: 'sky' },
      ]}
    />

    <WorkedExample title="手算演练：一次前向传播完整算出 DPO、RPO 与 SimPO 标量损失（β = 0.5）" summary="代入 4-Token 偏好对的真实对数概率，直观对比三者数值与梯度权重">
      <p>设 <M tex="|y_w| = |y_l| = 4" />，参考模型给出 <M tex="\log \pi_{\text{ref}}(y_w|x) = -5.0,\; \log \pi_{\text{ref}}(y_l|x) = -5.2" />；当前策略给出 <M tex="\log \pi_\theta(y_w|x) = -5.4,\; \log \pi_\theta(y_l|x) = -4.0" />（当前策略排反了！）：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li>对数比偏移：<M tex="\Delta_w = -5.4 - (-5.0) = -0.4" />，<M tex="\Delta_l = -4.0 - (-5.2) = +1.2" />。</li>
        <li>隐式奖励与边际：<M tex="\hat{r}_w = 0.5\times(-0.4) = -0.20" />，<M tex="\hat{r}_l = 0.5\times 1.2 = +0.60" />，边际 <M tex="\hat{r}_w - \hat{r}_l = -0.80" />。</li>
        <li><strong>标准 DPO 损失与梯度权重</strong>：<M tex="\mathcal{L}_{\text{DPO}} = -\log\sigma(-0.80) = \mathbf{1.171}" />；自适应梯度权重 <M tex="\sigma(+0.80) = \mathbf{69.0\%}" />（重拳拉高 <M tex="y_w" />、压低 <M tex="y_l" />！）。</li>
        <li><strong>RPO (DPO+NLL, <M tex="\alpha=0.15" />)</strong>：额外叠加 <M tex="0.15 \times (5.4 / 4) = 0.203" />，总损失 <M tex="\mathbf{1.374}" />，阻止 <M tex="\log\pi_\theta(y_w)" /> 继续滑落。</li>
      </ul>
    </WorkedExample>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">10.3 DPO 工业级完整训练流程与核心监控指标</h2>
    <AlgorithmBox
      title="Algorithm 8 · DPO / Iterative DPO 完整工业训练流水线"
      inputs={<>SFT 模型、偏好数据集 <M tex="\mathcal{D} = \{(x_i, y_w^{(i)}, y_l^{(i)})\}" />、<M tex="\beta \in [0.05, 0.5]" />、极小学习率 <M tex="\text{lr} \approx 5\times 10^{-7}" /></>}
      steps={[
        { content: <><strong>阶段 1（数据构建与清洗）：</strong>优先采用 <strong>On-Policy 偏好采集</strong>（用当前 SFT 模型自身采样多条回复，再由强 RM / 人工挑出最高分与最低分构造 <M tex="(y_w, y_l)" />），过滤掉长度差异悬殊或 Margin 过小的噪声样本</> },
        { content: <><strong>阶段 2（预计算 Reference 省显存）：</strong>训练前用冻结 <M tex="\pi_{\text{ref}}" /> 对全部样本单次前向推理，缓存标量 <M tex="\big(\log\pi_{\text{ref}}(y_w|x),\, \log\pi_{\text{ref}}(y_l|x)\big)" /> 到磁盘，训练阶段直接释放 <M tex="\pi_{\text{ref}}" /> 显存！</> },
        { content: <><strong>阶段 3（高效合并前向）：</strong>把每个 Batch 的 <M tex="(x, y_w)" /> 与 <M tex="(x, y_l)" /> 沿 Batch 维拼接为 <M tex="2B" /> 一次性前向通过 <M tex="\pi_\theta" />，配合 Response Mask 算出 <M tex="\log\pi_\theta(y_w|x)" /> 与 <M tex="\log\pi_\theta(y_l|x)" /></> },
        { content: <><strong>阶段 4（短周期收敛与监控）：</strong>通常仅训练 <strong>1~2 个 Epoch</strong>（超 3 Epoch 极易过拟合！）。核心监控 4 条曲线：<code>rewards/chosen</code>、<code>rewards/rejected</code>、<code>rewards/margins</code>（稳步拉大）、<code>rewards/accuracies</code>（从 50% 升至 80%~95%）以及 <code>logps/chosen</code>（警惕概率双降！）</> },
      ]}
    />

    <RlhfDpoLab defaultTab="dpo" />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">10.4 配套 PyTorch 完整实现（DPO / cDPO / RPO / SimPO 横向实验）</h2>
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
          question: '什么是 DPO 训练中著名的“概率双降（Likelihood Displacement）”现象？工程上如何缓解？',
          options: [
            '学习率衰减过快导致梯度变为 0',
            '由于 DPO 损失只关心隐式奖励差值 Δ_w - Δ_l，优化过程常常把好回复和坏回复的对数概率一起压低（只是坏回复降得更快）；叠加一小项好回复的 NLL 监督损失（RPO / DPO+NLL）即可有效锚定',
            '参考模型 π_ref 权重意外被更新了',
          ],
          answerIndex: 1,
          explanation: '在共享词表空间下，压低 y_l 往往会连带压低语义相近的 y_w。Llama-3.1 与主流开源框架（TRL）都支持在 DPO 上加 rpo_alpha 项来锁住好回复概率。',
        },
        {
          question: '为什么在工业界训练 DPO 时，经常事先跑一遍 Reference 模型把 log π_ref(y|x) 离线缓存下来？',
          options: [
            '因为参考模型参数全程冻结不变，离线缓存每条样本的两个标量对数概率后，正式训练时显存里只需放 1 个 Actor 模型，显存开销直降一半且吞吐大幅提升',
            '因为 PyTorch 不能同时加载两个模型',
            '离线缓存可以自动把 DPO 变成 PPO',
          ],
          answerIndex: 0,
          explanation: '由于离线偏好数据集固定且 π_ref 权重不更新，每个三元组只需计算一次 ref_logp_w 和 ref_logp_l，缓存后训练速度几乎与普通 SFT 持平！',
        },
        {
          question: 'SimPO 相比原始 DPO 做出的两大核心改动是什么？',
          options: [
            '重新引入 Critic 与 Reward Model',
            '对序列对数概率按回复长度取平均（消除长度偏置），并用显式目标边际 γ 替代参考模型 π_ref（实现完全无参考训练）',
            '把 Sigmoid 换成了 ReLU',
          ],
          answerIndex: 1,
          explanation: '长度平均直接与推理时的束搜索/采样目标对齐，消除了 DPO 偏好长回复的偏差，同时彻底移除了参考模型显存占用。',
        },
      ]}
    />
  </article>
);

/* ============================================================================
 * 第 11 章：GRPO 与推理大模型（RLVR 奖励工程、Schulman k3 证明与完整训练流程）
 * ============================================================================ */
export const Ch11Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：从“迎合人类偏好”跃迁到“自我推演验证客观对错”（DeepSeek-R1 范式）">
      <p>
        无论是 PPO-RLHF 还是 DPO，本质上都在学习<strong>主观人类偏好</strong>；但对于奥数证明、算法竞赛和复杂逻辑推理，人类写不出比顶级模型更好的思维链示范，神经网络 Reward Model 也极易被长文本欺骗。
      </p>
      <p>
        2024~2025 年（OpenAI o1 与 DeepSeek-R1），大模型强化学习迈入 <strong>RLVR（可验证奖励强化学习）+ GRPO（组相对策略优化）</strong>新时代：用<strong>确定性程序验证器</strong>取代 Reward Model，用<strong>同题组采样均值基线</strong>取代千亿参数的 Critic，让模型在海量试错中自发涌现反思、验证与长思维链推理能力！
      </p>
    </Callout>

    <GrpoPipelineDiagram />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.1 为什么长思维链推理放弃 Critic？——显存与信号双重瓶颈</h2>
    <p>
      以一个 70B 参数大模型（BF16 权重 140GB + AdamW 优化器与梯度约 840GB）为例，经典 PPO 除了训练 Actor，还要同时训练一个同样庞大的 <strong>Critic 网络</strong>，单卡集群显存瞬间翻倍！更致命的是：当思维链长达 8,000 Token 且只有末尾给出 0/1 对错分时，Critic 根本难以精准预测中间第 1,200 个思考词的期望得分，反而引入严重偏差。
    </p>
    <p>
      GRPO 回到第 7 章“无偏 Baseline 降方差”的第一性原理：<strong>对同一道题 <M tex="q" /> 并行采样 <M tex="G" /> 条完整轨迹 <M tex="\{o_1, \dots, o_G\}" />，直接拿这组轨迹自己的平均分当基线、标准差作归一化</strong>，彻底告别 Critic！
    </p>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.2 RLVR 奖励工程全景：四大规则奖励与 ORM vs PRM 抉择</h2>
    <p>
      不要小看“规则打分”——DeepSeek-R1 论文明确指出，精心设计的<strong>多维度确定性规则奖励</strong>是激发高质量长思维链且避免模式崩塌的关键：
    </p>

    <div className="my-5 grid grid-cols-1 md:grid-cols-2 gap-3.5 text-sm">
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-emerald-800 uppercase tracking-wide">① 准确性奖励（Accuracy Reward）</div>
        <p className="text-xs text-stone-700 leading-relaxed">
          数学题提取 <code>\boxed{'{...}'}</code> 或 <code>&lt;answer&gt;</code> 内表达式，调用 <strong>SymPy / Math-Verify 符号等价校验</strong>（确保 <M tex="\frac{1}{2}" /> 与 <M tex="0.5" /> 等价）；代码题直接送入隔离沙箱跑<strong>隐藏单元测试套件</strong>，通过率即奖励。
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-sky-800 uppercase tracking-wide">② 结构格式奖励（Format Reward）</div>
        <p className="text-xs text-stone-700 leading-relaxed">
          用严格正则校验回复是否符合 <code>&lt;think&gt;...&lt;/think&gt;&lt;answer&gt;...&lt;/answer&gt;</code> 结构。将思考过程与最终输出强制解耦，既方便程序抽取答案，也便于人类审阅思维链。
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-amber-800 uppercase tracking-wide">③ 语言一致性与软超长惩罚</div>
        <p className="text-xs text-stone-700 leading-relaxed">
          DeepSeek-R1-Zero 曾出现中英文混杂与无限复读死循环。加入<strong>语言一致性奖励</strong>（目标语言词占比）及 DAPO 提出的<strong>软超长惩罚（Soft Overlong Punishment）</strong>：超过安全长度 <M tex="L_{\max}-L_{\text{cache}}" /> 后线性扣分，平滑约束输出长度而不粗暴截断梯度。
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-violet-800 uppercase tracking-wide">④ 为何放弃过程奖励（PRM）坚持结果奖励（ORM）？</div>
        <p className="text-xs text-stone-700 leading-relaxed">
          DeepSeek 团队明确指出 PRM 有三大硬伤：难以定义通用中间步骤边界、判断某一步探索“走弯路”是对是错极难、且神经网络 PRM 极易被 Reward Hacking。纯结果验证（ORM）反而释放了模型自主探索新解法的潜力！
        </p>
      </div>
    </div>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.3 GRPO 损失函数逐项拆解与 Schulman k₃ KL 严格证明</h2>

    <FormulaBox
      title="GRPO 完整目标函数与逐项张量定义"
      tex="\begin{aligned}
\hat{A}_{i,t} = \hat{A}_i &= \frac{r_i - \text{mean}(\{r_1, \dots, r_G\})}{\text{std}(\{r_1, \dots, r_G\}) + \varepsilon} \\[10pt]
\mathcal{J}_{\text{GRPO}}(\theta) &= \mathbb{E}_{q,\;\{o_i\}_{i=1}^G \sim \pi_{\text{old}}}\!\left[ \frac{1}{G}\sum_{i=1}^{G} \frac{1}{|o_i|}\sum_{t=1}^{|o_i|} \left( \min\!\Big(\rho_{i,t}(\theta)\hat{A}_i,\; \text{clip}\big(\rho_{i,t}(\theta), 1-\epsilon_{\text{low}}, 1+\epsilon_{\text{high}}\big)\hat{A}_i\Big) - \beta\,\mathbb{D}_{\text{KL}}^{(k_3)} \right) \right] \\[10pt]
\mathbb{D}_{\text{KL}}^{(k_3)}(\pi_\theta \,\|\, \pi_{\text{ref}}) &= \frac{\pi_{\text{ref}}(o_{i,t} \mid q, o_{i,<t})}{\pi_\theta(o_{i,t} \mid q, o_{i,<t})} - \log\frac{\pi_{\text{ref}}(o_{i,t} \mid q, o_{i,<t})}{\pi_\theta(o_{i,t} \mid q, o_{i,<t})} - 1
\end{aligned}"
      symbols={[
        { tex: '\\text{KL 直接放进 Loss 而非 Reward}', meaning: '重要区别于第 9 章 PPO！若把 KL 混入组内奖励 r_i，会污染组均值与标准差归一化；直接作为正则项写入 Loss 可给出干净解析梯度', color: 'sky' },
        { tex: '\\epsilon_{\\text{low}}=0.2,\\; \\epsilon_{\\text{high}}=0.28', meaning: 'DAPO Clip-Higher 改进：适度放宽上界截断，防止低概率高价值探索 Token 被过早截死引发“熵坍塌”', color: 'amber' },
        { tex: '\\text{Token-Level 归一化（DAPO）}', meaning: '将 1/G Σ 1/|o_i| 改为对全组所有有效 Token 统一平均 1/(Σ |o_i|)，彻底消除原版 GRPO 鼓励错误回答越写越长的长度偏置！', color: 'emerald' },
      ]}
    />

    <DerivationBox
      title="严格数学证明：为什么 DeepSeek-R1 选择 Schulman k₃ 估计器，而不用直观的 k₁？"
      intro={<>记单 Token 概率比 <M tex="\rho = \dfrac{\pi_{\text{ref}}(y)}{\pi_\theta(y)}" />。按 KL 散度定义，<M tex="D_{\text{KL}}(\pi_\theta \| \pi_{\text{ref}}) = \mathbb{E}_{y \sim \pi_\theta}[-\log \rho]" />。</>}
      steps={[
        {
          label: <>朴素估计器 <M tex="k_1" />：无偏但单样本可正可负，方差极大</>,
          tex: 'k_1 = -\\log \\rho = \\log\\frac{\\pi_\\theta(y)}{\\pi_{\\text{ref}}(y)}',
          note: <>当 <M tex="\pi_\theta(y) < \pi_{\text{ref}}(y)" /> 时单样本 <M tex="k_1" /> 取负值，导致单步梯度估计噪声极大。</>,
        },
        {
          label: <>Schulman <M tex="k_3" /> 构造：加入零均值控制变量 <M tex="(\rho - 1)" /> 证明严格无偏</>,
          tex: '\\begin{aligned}\n\\mathbb{E}_{y \\sim \\pi_\\theta}[\\rho - 1] &= \\sum_{y} \\pi_\\theta(y)\\frac{\\pi_{\\text{ref}}(y)}{\\pi_\\theta(y)} - 1 = \\sum_{y}\\pi_{\\text{ref}}(y) - 1 = 0 \\\\[8pt]\n\\Longrightarrow \\quad \\mathbb{E}_{y \\sim \\pi_\\theta}[k_3] &= \\mathbb{E}_{y \\sim \\pi_\\theta}[\\rho - 1 - \\log \\rho] = D_{\\text{KL}}(\\pi_\\theta \\,\\|\\, \\pi_{\\text{ref}})\n\\end{aligned}',
        },
        {
          label: '由凸函数基本不等式证明逐点严格非负（且大幅降低方差）',
          tex: '\\begin{aligned}\n\\text{令 } u = \\log\\rho,\\quad \\text{由凸函数切线不等式恒有 } & e^u \\ge 1 + u \\\\[6pt]\n\\Longrightarrow \\quad k_3 = e^{\\log\\rho} - \\log\\rho - 1 &= \\rho - \\log\\rho - 1 \\ge 0\n\\end{aligned}',
          note: <>对任意单条采样 Token，<M tex="k_3" /> 都严格非负且仅在 <M tex="\pi_\theta = \pi_{\text{ref}}" /> 时取 0；控制变量 <M tex="(\rho - 1)" /> 在 <M tex="\rho \approx 1" /> 附近恰好抵消了 <M tex="-\log\rho" /> 的一阶线性噪声，使估计方差呈数量级下降！</>,
        },
      ]}
    />

    <WorkedExample title="手算演练：GRPO 一组 G=4 条推理轨迹如何完整算出优势与 KL 损失？" summary="设 β = 0.04, ε = 0.2，亲自对比正常区分组与全对零方差组">
      <p>对某道数学题并行采样 <M tex="G = 4" /> 条推理链，规则验证器给分 <M tex="\mathbf{r} = [1.0,\; 1.0,\; 0.2,\; 0.2]" />（前两条答案与格式全对，后两条仅格式对）：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li>
          <strong>① 组内统计与相对优势</strong>：
          <M tex="\text{mean}(\mathbf{r}) = 0.60" />，<M tex="\text{std}(\mathbf{r}) = 0.40" />；
          正确轨迹优势 <M tex="\hat{A}_{1,2} = \frac{1.0 - 0.6}{0.4} = \mathbf{+1.00}" />，错误轨迹优势 <M tex="\hat{A}_{3,4} = \frac{0.2 - 0.6}{0.4} = \mathbf{-1.00}" />。
        </li>
        <li>
          <strong>② Schulman <M tex="k_3" /> 数值感受</strong>：若某 Token 满足 <M tex="\pi_\theta = 0.40,\; \pi_{\text{ref}} = 0.20" />，则 <M tex="\rho = 0.5" />，
          <M tex="k_3 = 0.5 - \ln(0.5) - 1 = 0.5 + 0.693 - 1 = \mathbf{+0.193} \ge 0" />；反向若 <M tex="\rho = 2.0" />，则 <M tex="k_3 = 2.0 - 0.693 - 1 = \mathbf{+0.307} \ge 0" />（无论偏向哪一侧都是干净的正惩罚！）。
        </li>
        <li>
          <strong>③ 零方差边界</strong>：若 4 条全对 <M tex="\mathbf{r} = [1, 1, 1, 1]" />，则所有 <M tex="\hat{A}_i = 0" />，梯度消失——这正是 DAPO 提出 <strong>Dynamic Sampling</strong> 动态丢弃全对/全错题组的直接原因！
        </li>
      </ul>
    </WorkedExample>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.4 DeepSeek-R1 真实四阶段训练流程与 GRPO 工程流水线</h2>
    <AlgorithmBox
      title="Algorithm 9 · DeepSeek-R1 完整四阶段后训练与 GRPO 内循环"
      inputs={<>基座模型 <M tex="\pi_{\text{base}}" />、可验证题库、组大小 <M tex="G \in [8, 64]" />、<M tex="\epsilon_{\text{low}}=0.2,\; \epsilon_{\text{high}}=0.28" />、<M tex="\beta_{\text{KL}}" /></>}
      steps={[
        { content: <><strong>Stage 1（冷启动 Cold-Start SFT）：</strong>用数千条精标长思维链微调基座，赋予模型规范的 <code>&lt;think&gt;/&lt;answer&gt;</code> 可读格式与基础推理先验，得到初始 <M tex="\pi_{\text{ref}}" /></> },
        { content: <><strong>Stage 2（大规模推理 GRPO RL）：</strong>推理集群（vLLM/SGLang）与训练集群解耦协作：</> },
        { indent: 1, content: <>对每批题目 <M tex="\{q_m\}" /> 用 <M tex="\pi_{\text{old}}" /> 并行 Rollout 采样 <M tex="G" /> 条长思维链，调用规则验证器得确定性分数 <M tex="r_{m,i}" /></> },
        { indent: 1, content: <><strong>Dynamic Sampling：</strong>筛除全对或全错（<M tex="\text{std} = 0" />）的无效题组，确保每个梯度步都有高质量对比信号</> },
        { indent: 1, content: <>执行 <M tex="\mu" /> 步 Token 级 GRPO（Clip-Higher + Schulman <M tex="k_3" /> KL）更新 <M tex="\pi_\theta" />，周期性把新权重高速同步回推理集群</> },
        { content: <><strong>Stage 3（拒绝采样 + 通用 SFT）：</strong>用 Stage 2 强推理模型对海量题目做 Rejection Sampling 保留正确推理轨迹，混入写作、翻译、知识问答等通用 SFT 数据重新微调，兼顾推理与通用能力</> },
        { content: <><strong>Stage 4（全场景二次 RL 对齐）：</strong>数学/代码任务继续使用 RLVR 规则奖励，开放对话与安全任务使用 Reward Model 偏好奖励，最终炼成全能推理大模型！</> },
      ]}
    />

    <GrpoLab />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.5 全景横评：大模型三大 RL 范式一键选型对照</h2>
    <div className="my-5 rounded-xl border border-stone-200 bg-white overflow-hidden shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-stone-100/90 border-b border-stone-200 text-stone-700">
              <th className="py-2.5 px-3 font-bold">核心维度</th>
              <th className="py-2.5 px-3 font-bold">PPO-RLHF（Ch 09）</th>
              <th className="py-2.5 px-3 font-bold">DPO / SimPO（Ch 10）</th>
              <th className="py-2.5 px-3 font-bold">GRPO + RLVR（Ch 11）</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 text-stone-700">
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">常驻大模型数</td>
              <td className="py-2.5 px-3">4 个（Actor + Critic + Ref + RM）</td>
              <td className="py-2.5 px-3 text-emerald-700 font-medium">1~2 个（缓存 Ref 或 SimPO 仅 1 个）</td>
              <td className="py-2.5 px-3 text-sky-700 font-medium">2 个（Actor + 冻结 Ref，0 Critic）</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">奖励来源</td>
              <td className="py-2.5 px-3">神经网络 RM + 逐 Token KL 塑形</td>
              <td className="py-2.5 px-3">无显式 RM（隐式奖励差值）</td>
              <td className="py-2.5 px-3">确定性规则验证器（数学/代码/格式）</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">优势 / 基线估计</td>
              <td className="py-2.5 px-3">Token 级 Critic + GAE(<M tex="\lambda" />)</td>
              <td className="py-2.5 px-3">无需优势（偏好对直接作差）</td>
              <td className="py-2.5 px-3">同 Prompt 组采样 Z-Score 相对优势</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">KL 散度位置</td>
              <td className="py-2.5 px-3">写入每步 Token 奖励 <M tex="r_t" /></td>
              <td className="py-2.5 px-3">隐式内嵌于 <M tex="\beta \log(\pi_\theta/\pi_{\text{ref}})" /></td>
              <td className="py-2.5 px-3">作为 Schulman <M tex="k_3" /> 正则直接写入 Loss</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">最强战场</td>
              <td className="py-2.5 px-3">开放式对话、安全性、复杂多轮交互</td>
              <td className="py-2.5 px-3">低成本偏好微调、风格与指令对齐</td>
              <td className="py-2.5 px-3">数学证明、代码生成、长思维链推理涌现</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.6 配套 PyTorch 完整实现（GRPO + RLVR + Dynamic Sampling + Clip-Higher）</h2>
    <CodeBlock
      code={ch11Code}
      filename="code/ch11_grpo_rlvr.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch11_grpo_rlvr.py"
      summary="完整实现无 Critic GRPO + 可验证规则奖励（RLVR）+ DAPO Dynamic Sampling 过滤零方差题组 + Clip-Higher 非对称截断 + Schulman k3 严格非负无偏 KL，CPU 几秒内将推理准确率从 ~4% 拉升至 >90%、格式合规率 100%。"
    />

    <QuizBlock
      chapterId="ch11"
      onComplete={onQuizComplete}
      questions={[
        {
          question: '与第 9 章传统 PPO 把 KL 惩罚放进逐 Token 奖励 r_t 不同，GRPO 为什么把 Schulman k_3 KL 散度直接放进最终损失函数里？',
          options: [
            '因为 GRPO 不能计算 log π_ref',
            '因为 GRPO 需要对组内客观奖励 r_i 做均值与标准差归一化；若把 KL 混进奖励会扭曲组内对错打分的相对尺度，放进 Loss 则提供干净的解析正则梯度',
            '因为放进 Loss 可以省掉反向传播',
          ],
          answerIndex: 1,
          explanation: '把客观规则奖励与策略锚定正则解耦，既让组内优势 Â_i 严格反映客观正确与否，又让 k_3 估计器直接产生低方差非负的正则化梯度。',
        },
        {
          question: '为什么原版 GRPO 目标里对每条轨迹除以自身长度 1/|o_i| 会诱发“长度偏置（Length Bias）”？',
          options: [
            '它会导致所有输出长度变成 1',
            '当一条思维链答错（Â_i < 0）时，除以 |o_i| 会让越长的错误回复分摊到每个 Token 的负惩罚越小，反而变相激励错误输出越写越长！',
            '除以 |o_i| 会让正确回复的梯度变成负数',
          ],
          answerIndex: 1,
          explanation: 'DAPO 与 Dr.GRPO 精准指出了这一现象：对错误轨迹，拉长废话会稀释每个 Token 的负梯度；改为 Token-Level Loss（对整组全部有效 Token 等权平均）可彻底修复这一偏差。',
        },
        {
          question: 'DAPO 在 GRPO 基础上引入 Clip-Higher（如 ε_low=0.2, ε_high=0.28）主要是为了解决什么问题？',
          options: [
            '解决 GPU 显存不足问题',
            '缓解长周期 RL 训练中的“熵坍塌（Entropy Collapse）”：对称小上界容易截断低概率却富有探索价值的新思路 Token，适度放宽上界能保持探索多样性',
            '把 GRPO 变成离线 DPO',
          ],
          answerIndex: 1,
          explanation: '当一个原本概率仅 0.01 的关键转折词（如“等等，让我重新检查这一步”）带正优势时，0.2 的截断上界限制它最多涨到 0.012，极难脱颖而出；放宽上界让优质探索更容易被强化。',
        },
      ]}
    />
  </article>
);
