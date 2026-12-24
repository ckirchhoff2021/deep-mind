import React from 'react';
import { M, FormulaBox } from '../components/Math';
import { Callout } from '../components/Callout';
import { CodeBlock } from '../components/CodeBlock';
import { QuizBlock } from '../components/QuizBlock';
import { AlgorithmBox } from '../components/AlgorithmBox';
import { WorkedExample } from '../components/WorkedExample';
import { RlhfArchitectureDiagram } from '../components/Diagrams';
import { RlhfDpoLab } from '../labs/RlhfDpoLab';
import ch09Code from '@code/ch09_llm_ppo_rlhf.py?raw';

export const Ch09Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：为什么大模型做完预训练 + SFT，仍需要 PPO 强化学习？">
      <p>
        预训练（Next-Token Prediction）和有监督微调（SFT）都属于<strong>行为克隆（Behavior Cloning）</strong>：交叉熵损失只看单步词元是否匹配参考答案，把“换了个同义词”和“把核心事实彻底编错”几乎同等惩罚，且无法利用<strong>负样本对比反馈</strong>教会模型“哪些回答看起来流畅但绝对不可接受”。
      </p>
      <p>
        <strong>RLHF（InstructGPT / ChatGPT 奠基范式）</strong>将自回归语言模型严格建模为 <strong>Token 级 MDP</strong>，通过「偏好奖励模型 → 逐 Token KL 塑形 → Token 级 GAE → Clipped Actor/Critic 联合优化」实现精细对齐。
      </p>
    </Callout>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.1 Token 级 MDP 建模与响应掩码（Response Mask）</h2>
    <p>
      设用户输入提示词为 <M tex="x = (x_1, \dots, x_m)" />，策略模型自回归生成回复 <M tex="y = (y_1, \dots, y_T)" />（其中 <M tex="y_T = \texttt{<EOS>}" />）：
    </p>
    <ul className="list-disc pl-6 space-y-1.5 text-sm">
      <li><strong>状态 <M tex="s_t = (x, y_{<t})" /></strong>：提示词与截至第 <M tex="t-1" /> 步已生成前缀；<strong>动作 <M tex="a_t = y_t \in \mathcal{V}" /></strong> 为词表选词；转移为确定性拼接 <M tex="s_{t+1} = (s_t, y_t)" />。</li>
      <li><strong>响应掩码 <M tex="M_{b,t} \in \{0, 1\}" /></strong>：对 Prompt 区间和 Padding 填充位严格置 <M tex="0" />，<strong>仅对 Assistant 生成的有效回复 Token 置 <M tex="1" /></strong>。所有 KL 惩罚、GAE 递推、策略损失与价值损失均必须在掩码保护下计算，严禁对 Prompt 算梯度！</li>
    </ul>

    <RlhfArchitectureDiagram />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.2 奖励设计全景：RM 训练、过优化缩放律与 Token 级 KL 塑形</h2>
    <p>
      PPO-RLHF 的上限完全取决于<strong>奖励信号的质量与抗钻空子能力</strong>。工程实践中通常包含三层关键设计：
    </p>

    <FormulaBox
      title="Bradley-Terry 奖励模型、过优化缩放律与 Token 级复合奖励"
      tex="\begin{aligned}
\mathcal{L}_{\text{RM}}(\phi) &= -\mathbb{E}_{(x,\, y_w,\, y_l)}\!\left[\,\log \sigma\!\Big(r_\phi(x, y_w) - r_\phi(x, y_l) - m(x, y_w, y_l)\Big)\,\right] \\[8pt]
\text{Gao et al. 过优化缩放律:}\quad R_{\text{gold}}(d) &= d\big(\alpha - \beta \log d\big), \qquad d \triangleq \sqrt{D_{\text{KL}}(\pi_\theta \,\|\, \pi_{\text{ref}})} \\[8pt]
r_t &= \begin{cases}
-\beta_{\text{kl}} \, \log \dfrac{\pi_\theta(y_t \mid x, y_{<t})}{\pi_{\text{ref}}(y_t \mid x, y_{<t})}, & 1 \le t < T \\[10pt]
r_\phi^{\text{norm}}(x, y) - \beta_{\text{kl}} \, \log \dfrac{\pi_\theta(y_T \mid x, y_{<T})}{\pi_{\text{ref}}(y_T \mid x, y_{<T})}, & t = T
\end{cases}
\end{aligned}"
      symbols={[
        { tex: 'r_\\phi \\text{ 多维解耦与白化}', meaning: 'Llama-2 等工业方案将有用性（Helpfulness）与安全性（Safety）拆成两个独立 RM 分别打分再加权融合，并在验证集上减去均值、除以标准差消除尺度偏移', color: 'sky' },
        { tex: 'R_{\\text{gold}}(d) = d(\\alpha - \\beta\\log d)', meaning: 'OpenAI 经典实证规律（Goodhart 定律定量版）：随着 KL 距离 d 增大，代理 RM 分一路狂飙，但真实人类黄金分在越过拐点 d* = exp(α/β - 1) 后断崖式暴跌！', color: 'rose' },
        { tex: '-\\beta_{\\text{kl}}\\log(\\pi_\\theta/\\pi_{\\text{ref}})', meaning: '每个 Token 一步一罚，强行把策略锚定在 SFT 参考模型的高可信语义流形内，从源头遏制 Reward Hacking', color: 'amber' },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.3 Token 级 PPO 四项联合损失与张量手算演练</h2>
    <p>
      在形状为 <M tex="(B, T)" /> 的有效回复张量上，设折扣 <M tex="\gamma = 1.0" />（不折现末尾答案质量）、<M tex="\lambda = 0.95" />，倒序算出 Token 级 GAE 优势 <M tex="\hat{A}_{b,t}" />（做全局白化标准化）及价值目标 <M tex="R_{b,t} = \hat{A}_{b,t} + V_{\text{old}}(s_{b,t})" />：
    </p>

    <FormulaBox
      title="大模型 PPO 完整联合损失函数（Masked Policy + Clipped Value + Entropy + PTX）"
      tex="\begin{aligned}
\mathcal{L}_{\text{policy}}(\theta) &= -\frac{1}{\sum M_{b,t}} \sum_{b,t} M_{b,t} \min\!\Big( \rho_{b,t}(\theta)\hat{A}_{b,t},\; \text{clip}\big(\rho_{b,t}(\theta),\, 1-\epsilon,\, 1+\epsilon\big)\hat{A}_{b,t} \Big) \\[10pt]
\mathcal{L}_{\text{value}}(\psi) &= \frac{1}{2 \sum M_{b,t}} \sum_{b,t} M_{b,t} \max\!\Big( \big(V_\psi(s_{b,t}) - R_{b,t}\big)^2,\; \big(V_{\psi}^{\text{clip}}(s_{b,t}) - R_{b,t}\big)^2 \Big) \\[10pt]
\mathcal{L}_{\text{total}}(\theta, \psi) &= \mathcal{L}_{\text{policy}}(\theta) + c_v\,\mathcal{L}_{\text{value}}(\psi) - c_{\text{ent}}\,\mathcal{H}(\pi_\theta) + c_{\text{ptx}}\,\mathcal{L}_{\text{pretrain}}(\theta)
\end{aligned}"
      symbols={[
        { tex: 'V_\\psi^{\\text{clip}} = V_{\\text{old}} + \\text{clip}(V_\\psi - V_{\\text{old}}, -\\epsilon_v, \\epsilon_v)', meaning: '价值截断取 max（悲观上界）：防止末端大奖励让 Critic 一步跳太远导致后续优势估计崩坏', color: 'violet' },
        { tex: 'c_{\\text{ptx}}\\,\\mathcal{L}_{\\text{pretrain}}(\\theta)', meaning: 'InstructGPT 防“对齐税（Alignment Tax）”秘技：混入少量预训练语言建模损失，保住通用知识、阅读理解与代码基准不掉点', color: 'emerald' },
      ]}
    />

    <WorkedExample title="手算 Token 级张量演练：一条 3-Token 回复如何一步步算出最终 PPO Loss？" summary="设 β = 0.1, γ = 1.0, λ = 1.0, ε = 0.2，完整追踪每个 Token 的数值流">
      <p>假设生成 3 个回复 Token（<M tex="T = 3" />），RM 给整句打分 <M tex="r_\phi = +2.0" />，旧对数概率差 <M tex="\log \pi_{\text{old}} - \log \pi_{\text{ref}} = [0.5,\, 1.0,\, 0.5]" />，旧 Critic 估值 <M tex="\mathbf{V}_{\text{old}} = [1.0,\, 1.2,\, 1.5]" />：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li><strong>① 复合奖励</strong>：KL 惩罚 <M tex="[-0.05,\, -0.10,\, -0.05]" />，末尾叠加强化分 <M tex="+2.0" /> 得 <M tex="\mathbf{r} = [-0.05,\; -0.10,\; +1.95]" />。</li>
        <li><strong>② 倒序算 GAE</strong>：<M tex="\hat{A}_3 = 1.95 - 1.50 = +0.45" />；<M tex="\hat{A}_2 = (-0.10 + 1.50 - 1.20) + 0.45 = +0.65" />；<M tex="\hat{A}_1 = (-0.05 + 1.20 - 1.00) + 0.65 = +0.80" />；对应回归目标 <M tex="\mathbf{R} = [1.80,\; 1.85,\; 1.95]" />。</li>
        <li><strong>③ 第 2 轮更新算 Policy Loss</strong>：若更新后概率比 <M tex="\boldsymbol{\rho} = [1.10,\, \mathbf{1.35},\; 1.05]" />，第 2 个 Token 超出 <M tex="1+\epsilon=1.20" /> 被安全截断；三项代理值为 <M tex="0.88,\; 0.78,\; 0.4725" />，取负平均得 <M tex="\mathcal{L}_{\text{policy}} = \mathbf{-0.711}" />。</li>
      </ul>
    </WorkedExample>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.4 70B 大模型 PPO 显存账本与工业系统架构</h2>
    <p>
      为什么说传统 PPO-RLHF 是“显存吞金兽”？以 <strong>70B 参数模型（BF16 权重 + AdamW 混合精度训练）</strong>为例，粗略算一笔硬核显存账：
    </p>
    <div className="my-5 rounded-xl border border-stone-200 bg-white overflow-hidden shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-stone-100/90 border-b border-stone-200 text-stone-700">
              <th className="py-2.5 px-4 font-bold">常驻组件</th>
              <th className="py-2.5 px-3 font-bold">是否训练</th>
              <th className="py-2.5 px-3 font-bold">每参数字节数</th>
              <th className="py-2.5 px-3 font-bold">70B 模型静态显存估算</th>
              <th className="py-2.5 px-4 font-bold">主流工程降显存解法（veRL / OpenRLHF）</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 text-stone-700">
            <tr>
              <td className="py-2.5 px-4 font-semibold text-stone-900">1. Actor <M tex="\pi_\theta" /></td>
              <td className="py-2.5 px-3 text-amber-700 font-medium">训练</td>
              <td className="py-2.5 px-3 font-mono">16 B (BF16+FP32 Adam)</td>
              <td className="py-2.5 px-3 font-mono font-bold">~1,120 GB</td>
              <td className="py-2.5 px-4">ZeRO-3 / FSDP 跨多机多卡全切分 + 激活重计算</td>
            </tr>
            <tr>
              <td className="py-2.5 px-4 font-semibold text-stone-900">2. Critic <M tex="V_\psi" /></td>
              <td className="py-2.5 px-3 text-amber-700 font-medium">训练</td>
              <td className="py-2.5 px-3 font-mono">16 B (BF16+FP32 Adam)</td>
              <td className="py-2.5 px-3 font-mono font-bold text-rose-700">~1,120 GB</td>
              <td className="py-2.5 px-4">最大痛点！或改用小尺寸 Critic，或转向 GRPO/RLOO 彻底移除</td>
            </tr>
            <tr>
              <td className="py-2.5 px-4 font-semibold text-stone-900">3. Ref <M tex="\pi_{\text{ref}}" /></td>
              <td className="py-2.5 px-3 text-slate-500">冻结</td>
              <td className="py-2.5 px-3 font-mono">2 B (BF16 仅推理)</td>
              <td className="py-2.5 px-3 font-mono">~140 GB</td>
              <td className="py-2.5 px-4">非推理期 CPU Offload；若用 LoRA 微调 Actor，关闭适配器即 <M tex="\pi_{\text{ref}}" />（0 额外显存！）</td>
            </tr>
            <tr>
              <td className="py-2.5 px-4 font-semibold text-stone-900">4. RM <M tex="r_\phi" /></td>
              <td className="py-2.5 px-3 text-slate-500">冻结</td>
              <td className="py-2.5 px-3 font-mono">2 B (BF16 仅推理)</td>
              <td className="py-2.5 px-3 font-mono">~140 GB</td>
              <td className="py-2.5 px-4">独立推理服务或时间复用（Colocated Hybrid Engine 在 Rollout/Train 间无缝切换 vLLM 与 FSDP）</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <AlgorithmBox
      title="Algorithm 7 · 大模型四模型 PPO-RLHF 完整训练流水线"
      inputs={<>SFT 检查点、奖励模型 <M tex="r_\phi" />、Rollout 批大小 <M tex="N" />、PPO 复用轮数 <M tex="K \in [1, 4]" /></>}
      steps={[
        { content: <><strong>阶段 0（关键初始化）：</strong>Actor <M tex="\pi_\theta \leftarrow \text{SFT}" />；Ref <M tex="\pi_{\text{ref}} \leftarrow \text{SFT}" />（冻结）；<strong>Critic <M tex="V_\psi \leftarrow \text{RM}" /></strong>，且建议先冻结 Actor 单独热身 Critic 若干步，避免初期随机基线冲垮策略！</> },
        { content: <><strong>阶段 1（Rollout 采样）：</strong>同步权重到 vLLM/SGLang 推理引擎高速生成回复 <M tex="y" />；前向缓存 <M tex="\log\pi_{\text{old}},\, \log\pi_{\text{ref}},\, V_{\text{old}},\, r_\phi(x, y)" /></> },
        { content: <><strong>阶段 2（经验构造）：</strong>对 <M tex="r_\phi" /> 白化/裁剪，构造逐 Token 复合奖励 <M tex="r_t" />，沿 Response Mask 倒序算 GAE <M tex="\hat{A}_t" /> 并做全局标准化</> },
        { content: <><strong>阶段 3（PPO 多轮更新）：</strong>执行 <M tex="K" /> 轮 Mini-batch 梯度累积更新（典型学习率 <M tex="\text{lr}_{\text{actor}} \approx 10^{-6},\; \text{lr}_{\text{critic}} \approx 5\times 10^{-6}" />），步末更新自适应 <M tex="\beta_{\text{kl}}" /></> },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.5 PPO 故障排查手册与轻量化演进（RLOO / REINFORCE++）</h2>
    <div className="my-5 rounded-xl border border-stone-200 bg-white overflow-hidden shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-stone-100/90 border-b border-stone-200 text-stone-700">
              <th className="py-2.5 px-3 font-bold">线上训练翻车现象</th>
              <th className="py-2.5 px-3 font-bold">核心根因诊断</th>
              <th className="py-2.5 px-4 font-bold">立即生效的调参药方</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 text-stone-700">
            <tr>
              <td className="py-2.5 px-3 font-semibold text-rose-700">RM 分狂涨，但回复变乱码/车轱辘话</td>
              <td className="py-2.5 px-3">典型 Reward Hacking，KL 散度突破安全区</td>
              <td className="py-2.5 px-4">调大 <M tex="\beta_{\text{kl}}" />（如 0.02 → 0.1）、降低 <M tex="\text{lr}_{\text{actor}}" />、开启奖励裁剪并排查 RM 漏洞样本</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-rose-700">回复长度一路暴涨撞到 max_tokens</td>
              <td className="py-2.5 px-3">RM 存在天然的长度偏好（长回答被误判为详尽）</td>
              <td className="py-2.5 px-4">在 RM 训练数据中做长度去偏、加入超长软惩罚，或对未生成 <code>&lt;EOS&gt;</code> 的截断样本施加固定惩罚分</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-rose-700">开局前 20 步策略崩盘、Entropy 骤降归零</td>
              <td className="py-2.5 px-3">Critic 未从 RM 初始化或未热身，初期优势噪声过大</td>
              <td className="py-2.5 px-4">改用 RM 权重初始化 Critic、增加 10~30 步 Critic Warmup、确保开启 Advantage Normalization</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-rose-700">Clip 触发率 &gt; 30%，KL 飙升甚至 NaN</td>
              <td className="py-2.5 px-3">单批更新步子迈太大，偏离旧策略过远</td>
              <td className="py-2.5 px-4">把 PPO 内循环轮数 <M tex="K" /> 降到 1~2、加紧梯度裁剪（0.5~1.0）、启用 Approx KL 早停</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <Callout kind="connection" title="从 PPO 到 GRPO 的中间桥梁：RLOO（REINFORCE Leave-One-Out）">
      <p>
        为了摆脱庞大的 Critic，Ahmadian 等人（2024）提出 <strong>RLOO</strong>：对同一 Prompt 采样 <M tex="K" /> 条回复，第 <M tex="i" /> 条回复的基线直接取<strong>其余 <M tex="K-1" /> 条回复的平均分</strong>（留一法严格无偏！）：
        <M tex="\hat{A}_i^{\text{RLOO}} = r_i - \frac{1}{K-1}\sum_{j \ne i} r_j" />。这一简洁思想彻底打破了对 Critic 的迷信，直接催生了第 11 章的 DeepSeek GRPO！
      </p>
    </Callout>

    <RlhfDpoLab defaultTab="rlhf" />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">9.6 配套 PyTorch 完整实现（Token 级 PPO-RLHF）</h2>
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
          question: '根据 Gao 等人的奖励模型过优化缩放律 R_gold(d) = d(α - β log d)，当 PPO 训练过度导致 KL 散度持续放大时，真实质量与 RM 代理分如何演变？',
          options: [
            '两者同步无限上升',
            'RM 代理分持续上升，但真实人类质量在越过拐点 d* 后掉头下降（Goodhart 定律爆发）',
            'RM 代理分下降而真实人类质量上升',
          ],
          answerIndex: 1,
          explanation: '策略不断挖掘 RM 的分布外弱点导致代理分虚高、真实可读性与准确性反而恶化，因此必须用 KL 惩罚与早停把策略锁在拐点附近。',
        },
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
          question: '相比标准 PPO，RLOO（REINFORCE Leave-One-Out）是如何省掉 Critic 网络的同时又保证基线严格无偏的？',
          options: [
            '直接把基线设成 0',
            '对同一 Prompt 采样 K 条独立回复，用其余 K-1 条样本的平均奖励作为当前样本的留一基线（与当前样本动作独立，严格无偏！）',
            '用参考模型代替 Critic',
          ],
          answerIndex: 1,
          explanation: '由于第 i 条采样与其他 K-1 条条件独立，留一均值严格不依赖当前动作 y_i，满足策略梯度无偏基线定理，且无需训练任何价值网络！',
        },
      ]}
    />
  </article>
);
