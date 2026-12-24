import React from 'react';
import { M, FormulaBox, DerivationBox } from '../components/Math';
import { Callout } from '../components/Callout';
import { CodeBlock } from '../components/CodeBlock';
import { QuizBlock } from '../components/QuizBlock';
import { AlgorithmBox } from '../components/AlgorithmBox';
import { WorkedExample } from '../components/WorkedExample';
import { GrpoPipelineDiagram } from '../components/Diagrams';
import { GrpoLab } from '../labs/GrpoLab';
import ch11Code from '@code/ch11_grpo_rlvr.py?raw';

export const Ch11Content: React.FC<{ onQuizComplete: () => void }> = ({ onQuizComplete }) => (
  <article className="space-y-6 text-[15.5px] leading-[1.85] text-stone-800">
    <Callout kind="intuition" title="直觉引入：Test-Time Scaling 与 RLVR 革命——模型如何学会“自己深思熟虑”？">
      <p>
        大模型能力的扩展正经历三大定律的接力：① <strong>Pre-training Scaling</strong>（扩大参数与万亿语料，快读直觉“系统 1”）；② <strong>Post-training RLVR Scaling</strong>（用客观可验证奖励大规模强化试错）；③ <strong>Test-Time Compute Scaling</strong>（推理时允许模型在草稿纸上思考数千甚至上万 Token，实现慢思考“系统 2”）。
      </p>
      <p>
        2024~2025 年（OpenAI o1 与 DeepSeek-R1）证明：在数学、代码与逻辑推理上，抛弃容易被钻空子的神经网络 Reward Model 和昂贵的 Critic，仅靠 <strong>RLVR 规则验证器 + GRPO 组相对优化</strong>，模型就能在海量试错中自发涌现反思、回溯与验证能力！
      </p>
    </Callout>

    <GrpoPipelineDiagram />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.1 为何长思维链淘汰 Critic？——显存与信用分配双瓶颈</h2>
    <p>
      在 70B~671B 超大模型上跑 16K 长度的思维链（Long-CoT）时，传统 PPO 的 Critic 面临双重困境：① 与 Actor 等大的 Critic 吃掉约 <strong>50% 训练集群显存</strong>；② 客观对错奖励只在第 10,000 个 Token 末尾出现一次，Critic 几乎不可能准确预测第 842 个思考词的价值，强行自举反而注入高偏差噪声。
    </p>
    <p>
      <strong>GRPO（Group Relative Policy Optimization）</strong>回到策略梯度无偏基线的本质：对同一道题 <M tex="q" /> 并行采样 <M tex="G" /> 条完整推理轨迹 <M tex="\{o_1, \dots, o_G\}" />，直接用组内得分的均值做基线、标准差做归一化——<strong>彻底移除 Critic，显存减半、结构极简！</strong>
    </p>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.2 RLVR 奖励工程深度指南（ORM vs PRM 与防验证器作弊）</h2>
    <div className="my-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-emerald-800 uppercase tracking-wide">① 准确性奖励（符号等价 + 沙箱单测）</div>
        <p className="text-[13px] text-stone-700 leading-relaxed">
          数学题解析 <code>\boxed{'{...}'}</code> 后调用 <strong>SymPy / Math-Verify</strong> 做代数等价判别（避免把 <M tex="\frac{\sqrt{2}}{2}" /> 与 <M tex="1/\sqrt{2}" /> 误判为错）；代码题送入高并发隔离沙箱执行完整隐藏单元测试。注意防<strong>验证器作弊（Verifier Hacking）</strong>——如把标准输出硬编码、或用 <code>sys.exit(0)</code> 绕过断言！
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-sky-800 uppercase tracking-wide">② 格式奖励与语言一致性奖励</div>
        <p className="text-[13px] text-stone-700 leading-relaxed">
          正则强制校验 <code>&lt;think&gt;...&lt;/think&gt;&lt;answer&gt;...&lt;/answer&gt;</code> 标签闭合与唯一性；同时按目标语言词元占比给予一致性奖励，彻底治愈 DeepSeek-R1-Zero 早期出现的中英混杂与乱码习惯。
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-amber-800 uppercase tracking-wide">③ 软超长惩罚（Soft Overlong Punishment）</div>
        <p className="text-[13px] text-stone-700 leading-relaxed">
          若对超长截断样本直接粗暴判 0 分，会误伤“其实推理正确、只是差最后 10 字没写完”的珍贵轨迹！DAPO 引入缓冲区间 <M tex="[L_{\max}-L_{\text{cache}},\, L_{\max}]" /> 线性平滑扣分，既抑制废话复读机又保护正确思路。
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5">
        <div className="text-xs font-bold text-violet-800 uppercase tracking-wide">④ 为何放弃过程奖励（PRM）坚定选择结果奖励（ORM）？</div>
        <p className="text-[13px] text-stone-700 leading-relaxed">
          DeepSeek-R1 总结 PRM 三大死穴：① 复杂推理难以切分客观步骤；② 中间“尝试走错再自我推翻”恰恰是高阶反思，PRM 却往往误罚；③ 神经网络 PRM 极易被 Hack 且标注成本天价。纯结果可验证奖励（ORM）反而释放了最大泛化天花板！
        </p>
      </div>
    </div>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.3 GRPO 损失函数逐项拆解与 Schulman k₃ 严格证明</h2>

    <FormulaBox
      title="GRPO 核心目标函数与逐项张量定义"
      tex="\begin{aligned}
\hat{A}_{i,t} = \hat{A}_i &= \frac{r_i - \text{mean}(\{r_1, \dots, r_G\})}{\text{std}(\{r_1, \dots, r_G\}) + \varepsilon} \\[10pt]
\mathcal{J}_{\text{GRPO}}(\theta) &= \mathbb{E}_{q,\;\{o_i\}_{i=1}^G \sim \pi_{\text{old}}}\!\left[ \frac{1}{G}\sum_{i=1}^{G} \frac{1}{|o_i|}\sum_{t=1}^{|o_i|} \left( \min\!\Big(\rho_{i,t}(\theta)\hat{A}_i,\; \text{clip}\big(\rho_{i,t}(\theta), 1-\epsilon_{\text{low}}, 1+\epsilon_{\text{high}}\big)\hat{A}_i\Big) - \beta\,\mathbb{D}_{\text{KL}}^{(k_3)} \right) \right] \\[10pt]
\mathbb{D}_{\text{KL}}^{(k_3)}(\pi_\theta \,\|\, \pi_{\text{ref}}) &= \frac{\pi_{\text{ref}}(o_{i,t} \mid q, o_{i,<t})}{\pi_\theta(o_{i,t} \mid q, o_{i,<t})} - \log\frac{\pi_{\text{ref}}(o_{i,t} \mid q, o_{i,<t})}{\pi_\theta(o_{i,t} \mid q, o_{i,<t})} - 1
\end{aligned}"
      symbols={[
        { tex: '\\text{KL 直接写入 Loss 而非 Reward}', meaning: '若把 KL 混入组内奖励 r_i 会扭曲客观对错的均值与方差归一化；直接放进 Loss 可获得低方差解析梯度！', color: 'sky' },
        { tex: '\\hat{A}_i \\text{ 广播到整条轨迹}', meaning: '结果监督下，整条轨迹内全部 |o_i| 个思维链 Token 共享同一相对优势；答对轨迹全线强化，答错轨迹全线抑制', color: 'emerald' },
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
          note: <>控制变量 <M tex="(\rho - 1)" /> 在 <M tex="\rho \approx 1" /> 附近恰好抵消了 <M tex="-\log\rho" /> 的一阶线性波动，同时实现<strong>严格无偏 + 逐点非负 + 极低方差</strong>三大优良性质！</>,
        },
      ]}
    />

    <WorkedExample title="手算演练：GRPO 一组 G=4 条推理轨迹如何完整算出优势与 KL 损失？" summary="设 β = 0.04, ε = 0.2，亲自对比正常区分组与全对零方差组">
      <p>对某道数学题并行采样 <M tex="G = 4" /> 条推理链，规则验证器给分 <M tex="\mathbf{r} = [1.0,\; 1.0,\; 0.2,\; 0.2]" />：</p>
      <ul className="list-disc pl-5 space-y-2 text-[13.5px]">
        <li><strong>① 组内统计</strong>：<M tex="\text{mean}(\mathbf{r}) = 0.60,\; \text{std}(\mathbf{r}) = 0.40" />；正确轨迹 <M tex="\hat{A}_{1,2} = \mathbf{+1.00}" />，错误轨迹 <M tex="\hat{A}_{3,4} = \mathbf{-1.00}" />。</li>
        <li><strong>② Schulman <M tex="k_3" /> 验算</strong>：若 <M tex="\pi_\theta = 0.40,\; \pi_{\text{ref}} = 0.20" />（<M tex="\rho = 0.5" />），<M tex="k_3 = 0.5 - \ln(0.5) - 1 = \mathbf{+0.193} \ge 0" />；反向若 <M tex="\rho = 2.0" />，<M tex="k_3 = 2.0 - 0.693 - 1 = \mathbf{+0.307} \ge 0" />。</li>
        <li><strong>③ 零方差边界</strong>：若 4 条全对或全错，所有 <M tex="\hat{A}_i = 0" />，产生零策略梯度——必须通过 <strong>Dynamic Sampling</strong> 过滤！</li>
      </ul>
    </WorkedExample>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.4 DeepSeek-R1 四阶段真实路线与“顿悟时刻（Aha Moment）”</h2>
    <p>
      DeepSeek-R1 论文最具里程碑意义的实验是 <strong>DeepSeek-R1-Zero</strong>：完全跳过 SFT，直接在基座模型上跑纯 GRPO + RLVR！随着 RL 步数推进，模型的平均思考长度自发从几百字拉长到数千字，并在没有任何人类教导的情况下，自发涌现出<strong>“等等，让我重新检验这一步的计算……”（Aha Moment）</strong>、反证法与多路径枚举等高阶认知行为！但为了消除 R1-Zero 的可读性与中英混杂缺陷，最终产品 <strong>DeepSeek-R1</strong> 采用了精密的四阶段工程路线：
    </p>

    <AlgorithmBox
      title="Algorithm 9 · DeepSeek-R1 完整四阶段后训练与 GRPO 内循环"
      inputs={<>基座模型 <M tex="\pi_{\text{base}}" />、可验证题库、组大小 <M tex="G \in [8, 64]" />、<M tex="\epsilon_{\text{low}}=0.2,\; \epsilon_{\text{high}}=0.28" />、<M tex="\beta_{\text{KL}}" /></>}
      steps={[
        { content: <><strong>Stage 1（冷启动 Cold-Start SFT）：</strong>用数千条精标高可读长思维链微调基座，锁定规范 <code>&lt;think&gt;/&lt;answer&gt;</code> 输出格式与初始 <M tex="\pi_{\text{ref}}" /></> },
        { content: <><strong>Stage 2（大规模推理 GRPO RL）：</strong>推理集群（vLLM/SGLang）与训练集群（FSDP/Megatron）高速协同：</> },
        { indent: 1, content: <>并行 Rollout 采样 <M tex="G" /> 条长思维链 → 规则验证器打分 → <strong>Dynamic Sampling</strong> 过滤零方差题组</> },
        { indent: 1, content: <>执行 <M tex="\mu" /> 步 Token 级 GRPO（Clip-Higher + Schulman <M tex="k_3" /> KL）更新 <M tex="\pi_\theta" />，经高速 RDMA 将权重同步回推理引擎</> },
        { content: <><strong>Stage 3（拒绝采样 + 通用 SFT）：</strong>用 Stage 2 强推理模型做 Rejection Sampling 保留正确轨迹，混入约 20 万条写作、翻译、知识问答通用 SFT 数据重新微调，避免“偏科”</> },
        { content: <><strong>Stage 4（全场景二次 RL 对齐）：</strong>推理题用 RLVR 规则奖励，开放对话与安全题用 Reward Model 偏好奖励，最终铸就通用+推理双全大模型！</> },
      ]}
    />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.5 大规模 RLVR 系统的三大真实工程暗礁</h2>
    <ul className="list-disc pl-6 space-y-2.5 text-sm">
      <li>
        <strong>工程暗礁 ① 长尾拖尾延迟（Straggler Problem）</strong>：在同步批采样中，98% 的题目 3 秒内输出 2K Token 完毕，但 2% 的超难题磨蹭到 16K Token 耗时 45 秒，导致上千张训练卡全部空转干等！<strong>工业解法</strong>：异步流水线（One-Step Off-Policy Async RL）与 <strong>Partial Rollout</strong>（超长轨迹暂存 KV-Cache 留到下一批续写）。
      </li>
      <li>
        <strong>工程暗礁 ② 推理/训练引擎精度漂移（vLLM vs FSDP Logprob Drift）</strong>：即便权重完全相同，vLLM 推理端（FP8/BF16 FlashInfer + 连续批处理）与 FSDP 训练端算出的 <M tex="\log \pi_{\text{old}}" /> 往往存在微小数值偏差！在长达 10K Token 的序列或 MoE 路由抖动下，微小偏差会导致重要性比率 <M tex="\rho_{i,t}" /> 异常尖刺甚至训练崩盘。<strong>工业解法</strong>：直接用训练引擎前向重算 <M tex="\log \pi_{\text{old}}" />，或施加 <strong>Truncated Importance Sampling（TIS）</strong>截断引擎间比率漂移！
      </li>
      <li>
        <strong>工程暗礁 ③ 课程难度配比（Curriculum Filtering）</strong>：训练前期题目太难全组 0 分，后期题目太简单全组 1 分，有效梯度占比骤降。必须持续动态过滤掉过难/过易题目，把算力聚焦在当前正确率位于 <strong>20%~80% 的“黄金挑战区”</strong>！
      </li>
    </ul>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.6 2025~2026 后 GRPO 前沿演进全景：Dr.GRPO、DAPO 与 GSPO</h2>
    <p>
      DeepSeek-R1 开源后，全球顶级实验室围绕 GRPO 的隐藏数学偏置展开了密集攻坚，诞生了三大里程碑演进：
    </p>

    <FormulaBox
      title="后 GRPO 演进全景：Dr.GRPO（去偏）· DAPO（四大法宝）· GSPO（MoE 序列级比率）"
      tex="\begin{aligned}
\text{Dr.GRPO 去双偏置:}\quad & \hat{A}_i^{\text{Dr}} = r_i - \text{mean}(\mathbf{r}), \qquad \text{用固定常数 } L_{\max} \text{ 替代 } |o_i| \text{ 消除长度与难度偏置} \\[8pt]
\text{DAPO Token-Level 损失:}\quad & \mathcal{J}_{\text{DAPO}} = \frac{1}{\sum_{i=1}^G |o_i|}\sum_{i=1}^G \sum_{t=1}^{|o_i|} \min\!\Big(\rho_{i,t}\hat{A}_i,\; \text{clip}\big(\rho_{i,t}, 1-\epsilon_{\text{low}}, 1+\epsilon_{\text{high}}\big)\hat{A}_i\Big) \\[8pt]
\text{GSPO (Qwen MoE 专用):}\quad & s_i(\theta) \triangleq \left(\frac{\pi_\theta(o_i \mid q)}{\pi_{\text{old}}(o_i \mid q)}\right)^{\frac{1}{|o_i|}} = \exp\!\left(\frac{1}{|o_i|}\sum_{t=1}^{|o_i|}\log\frac{\pi_\theta(o_{i,t} \mid q, o_{i,<t})}{\pi_{\text{old}}(o_{i,t} \mid q, o_{i,<t})}\right)
\end{aligned}"
      symbols={[
        { tex: '\\text{Dr.GRPO 两大洞见}', meaning: '① 除以 |o_i| 会让长错误回答每个 Token 惩罚变小（长度偏置）；② 除以 std(r) 会过度放大极简题（15 对 1 错，std 极小）的梯度权重（难度偏置）！两者皆删反而更稳！', color: 'amber' },
        { tex: '\\text{DAPO 四大法宝}', meaning: '① Clip-Higher (0.2 / 0.28) 救熵坍塌；② Dynamic Sampling 滤零方差；③ Token-Level Loss 消长度偏置；④ Soft Overlong 软超长惩罚（并直接去掉 KL 项释放推理上限！）', color: 'emerald' },
        { tex: '\\text{GSPO 序列级比率}', meaning: 'Qwen 团队发现超大规模 MoE 模型在单步更新后专家路由切换会导致单个 Token 比率 ρ_{i,t} 剧烈爆炸；GSPO 改为几何平均序列级重要性比率 s_i(θ)，彻底解决 MoE RL 崩溃难题！', color: 'sky' },
      ]}
    />

    <GrpoLab />

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.7 全景终极横评：大模型三大 RL 范式选型对照</h2>
    <div className="my-5 rounded-xl border border-stone-200 bg-white overflow-hidden shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-stone-100/90 border-b border-stone-200 text-stone-700">
              <th className="py-2.5 px-3 font-bold">核心维度</th>
              <th className="py-2.5 px-3 font-bold">PPO-RLHF（Ch 09）</th>
              <th className="py-2.5 px-3 font-bold">DPO / SimPO / KTO（Ch 10）</th>
              <th className="py-2.5 px-3 font-bold">GRPO / DAPO / GSPO（Ch 11）</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 text-stone-700">
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">常驻大模型数</td>
              <td className="py-2.5 px-3">4 个（Actor + Critic + Ref + RM）</td>
              <td className="py-2.5 px-3 text-emerald-700 font-medium">1~2 个（离线缓存 Ref 或 SimPO 仅 1 个）</td>
              <td className="py-2.5 px-3 text-sky-700 font-medium">2 个（Actor + 冻结 Ref；DAPO 可去 Ref 仅 1 个！）</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">奖励来源</td>
              <td className="py-2.5 px-3">神经网络 RM + 逐 Token KL 塑形</td>
              <td className="py-2.5 px-3">隐式奖励差值（离线/迭代偏好对或单条赞踩）</td>
              <td className="py-2.5 px-3">确定性规则验证器（数学符号/代码沙箱/格式）</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">基线与优势</td>
              <td className="py-2.5 px-3">Token 级 Critic + GAE(<M tex="\lambda" />)</td>
              <td className="py-2.5 px-3">无需优势（直接对比隐式奖励差）</td>
              <td className="py-2.5 px-3">同题组采样均值基线（GRPO 除以 std / Dr.GRPO 去 std）</td>
            </tr>
            <tr>
              <td className="py-2.5 px-3 font-semibold text-stone-900">最强主战场</td>
              <td className="py-2.5 px-3">开放式对话、安全性与复杂多轮交互</td>
              <td className="py-2.5 px-3">低成本偏好对齐、风格微调与快速迭代</td>
              <td className="py-2.5 px-3">数学证明、代码竞赛、Agent 工具调用与长思维链推理</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <h2 className="editorial-heading text-2xl font-bold text-stone-900 pt-2">11.8 配套 PyTorch 完整实现（GRPO + RLVR + Dynamic Sampling + Clip-Higher）</h2>
    <CodeBlock
      code={ch11Code}
      filename="code/ch11_grpo_rlvr.py"
      runCommand="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch11_grpo_rlvr.py"
      summary="完整实现无 Critic GRPO + 可验证规则奖励（RLVR）+ DAPO Dynamic Sampling 过滤零方差题组 + Clip-Higher 非对称截断 + Schulman k3 严格非负无偏 KL，CPU 几秒内将推理准确率从 4% 拉升至 92%、格式合规率 100%。"
    />

    <QuizBlock
      chapterId="ch11"
      onComplete={onQuizComplete}
      questions={[
        {
          question: 'Qwen 团队提出的 GSPO 针对超大规模 MoE 推理模型做 RL 时，为什么把 GRPO 的 Token 级重要性比率 ρ_{i,t} 改成了序列级几何平均比率 s_i(θ)？',
          options: [
            '为了减少代码行数',
            '因为 MoE 模型在参数微调后可能触发个别 Token 的专家路由跳变，导致 Token 级比率剧烈尖刺甚至截断失效；改用长度归一化的序列级比率 s_i(θ) 与序列级奖励严格对齐且彻底稳定了 MoE 训练',
            '因为 MoE 模型不能计算对数概率',
          ],
          answerIndex: 1,
          explanation: '在 MoE 架构下，单 Token 路由切换带来的概率比抖动远大于稠密模型；GSPO 将截断粒度提升至序列级（与结果奖励粒度完全一致），成为 MoE 推理 RL 的重要突破。',
        },
        {
          question: '为什么在异步大规模 RLVR 训练集群中，经常出现推理引擎（vLLM）与训练引擎（FSDP）之间的“Logprob 精度漂移”问题？',
          options: [
            '因为两个引擎算子内核（如 FP8/BF16 FlashInfer vs FSDP）数值舍入与批处理实现有细微差异，在万字长思维链下会放大成异常的重要性采样比率，严重时引发梯度爆炸',
            '因为 vLLM 不支持中文词表',
            '因为 PyTorch 不能加载 BF16 权重',
          ],
          answerIndex: 0,
          explanation: '工程上常通过用训练引擎重新前向算 old_logp 或应用 Truncated Importance Sampling（TIS）来严格对齐推理与训练两端概率。',
        },
        {
          question: 'Dr.GRPO 论文指出原版 GRPO 存在哪两种隐藏偏置，并提出了什么极简修正？',
          options: [
            '① 除以序列长度 |o_i| 引发长度偏置（长错误输出惩罚被稀释）；② 除以组标准差 std(r) 引发难度偏置（过度放大极简/极难题权重）；修正方法是去掉 std 归一化并用固定最大长度常数替代 |o_i|',
            '去掉了 PPO 截断并重新加回 Critic 网络',
            '把组大小 G 缩小为 1',
          ],
          answerIndex: 0,
          explanation: 'Dr.GRPO 与 DAPO 从数学上精准揭示了这两个看似无害的归一化分母如何在长思维链 RL 中诱发异常拉长与梯度失衡。',
        },
      ]}
    />
  </article>
);
