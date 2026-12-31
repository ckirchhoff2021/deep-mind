import type {
  ConnectedSpeechNote,
  KeyExpression,
  PackContent,
  ReadingContent,
  ReadingGrammarBreakdown,
  ReadingQuestion,
  SpeakingMonologueConfig,
  ThemePack,
  WritingPromptConfig,
  WritingWarmupSentence,
} from "./types";

function clampIndex(idx: unknown, length: number): number {
  const n = Number(idx);
  if (!Number.isFinite(n) || length <= 0) return 0;
  return Math.max(0, Math.min(length - 1, Math.floor(n)));
}

function cleanPhrase(phrase: string): string {
  return phrase.replace(/\[.*?\]/g, "").replace(/\s+/g, " ").trim();
}

export function buildBaselineFallbackContent(
  topic: string,
  titleZh: string
): PackContent {
  const cleanTopic = topic.trim() || "Practical English Communication";
  const cleanZh = titleZh.trim() || "实用英语场景实战";
  const listening: PackContent["listening"] = {
    setting: `Two colleagues discuss how to handle "${cleanTopic}" clearly and constructively.`,
    speakers: [
      { name: "Claire", role: "Lead", voice: "en_female_anna_mars_bigtts" },
      { name: "Daniel", role: "Teammate", voice: "en_male_adam_mars_bigtts" },
    ],
    lines: [
      {
        id: "l1",
        speaker: "Claire",
        en: "Hey Daniel, do you have a quick minute to align on our plan before the deadline?",
        zh: "嗨 Daniel，截止时间前你有空快速对齐一下我们的计划吗？",
        keyChunk: "align on our plan",
        pronunciationTip: "align on 连读成 /əˈlaɪn ɒn/",
      },
      {
        id: "l2",
        speaker: "Daniel",
        en: "Sure thing. I want to make sure we're on the same page about the top priorities.",
        zh: "没问题。我想确认我们对最高优先级已经达成一致。",
        keyChunk: "on the same page",
        pronunciationTip: "sure thing 语调轻松自然，same page 重音在 page",
      },
      {
        id: "l3",
        speaker: "Claire",
        en: "The main trade-off right now is speed versus thorough validation.",
        zh: "目前核心的权衡在于速度和充分验证之间。",
        keyChunk: "main trade-off",
        pronunciationTip: "trade-off 中 d 音连读到 off",
      },
      {
        id: "l4",
        speaker: "Daniel",
        en: "Makes sense. Let's lock in the core scope today and revisit the extras next week.",
        zh: "有道理。我们今天先把核心范围定下来，附加项下周再复盘。",
        keyChunk: "lock in the core scope",
        pronunciationTip: "lock in 连读成 /lɒk ɪn/",
      },
    ],
    comprehensionQuestions: [
      {
        id: "q1",
        question: "What are the speakers trying to agree on?",
        options: [
          "The core priorities and scope before the deadline",
          "Canceling the project completely",
          "Hiring a new vendor immediately",
        ],
        answerIndex: 0,
        explanation: "双方正在围绕截止时间前的核心范围与优先级对齐。",
      },
    ],
    dictationBlanks: [
      {
        id: "d1",
        lineId: "l2",
        before: "Sure thing. I want to make sure we're ",
        targetChunk: "on the same page",
        after: " about the top priorities.",
        hintZh: "达成共识 / 想法一致",
      },
    ],
    connectedSpeechNotes: [
      {
        pattern: "align on / lock in 辅元连读",
        example: "lock in the core scope",
        tipZh: "前词尾辅音与后词首元音自然顺滑连接，不要逐词顿读。",
      },
    ],
  };

  const expressions: KeyExpression[] = [
    {
      id: "e1",
      phrase: "on the same page",
      phonetic: "/ɒn ðə seɪm peɪdʒ/",
      meaningZh: "达成共识、信息同步",
      nuanceZh: "高频职场与日常短语，用于确认双方理解一致。",
      chinglishAvoid: "避免说 'have the same thinking'",
      register: "universal",
      synonyms: ["aligned", "in agreement"],
      exampleEn: "Let's do a five-minute sync to make sure we're on the same page.",
      exampleZh: "我们花五分钟对齐一下，确保大家理解一致。",
      shadowTarget: true,
    },
    {
      id: "e2",
      phrase: "lock in [a plan / scope]",
      phonetic: "/lɒk ɪn/",
      meaningZh: "敲定、锁定（方案/范围/时间）",
      nuanceZh: "比 decide 更干脆利落，常见于项目与日程沟通。",
      chinglishAvoid: "避免总是生硬地说 'fix the plan'",
      register: "workplace",
      synonyms: ["finalize", "nail down"],
      exampleEn: "Can we lock in the rollout timeline before Friday afternoon?",
      exampleZh: "我们能在周五下午前敲定上线时间表吗？",
      shadowTarget: true,
    },
    {
      id: "e3",
      phrase: "walk through [details]",
      phonetic: "/wɔːk θruː/",
      meaningZh: "带着对方梳理一遍（细节/流程）",
      nuanceZh: "比 explain 更有互动感和协作语气。",
      chinglishAvoid: "避免直译为 'introduce you the process'",
      register: "workplace",
      synonyms: ["run through", "go over"],
      exampleEn: "I'd be happy to walk you through the key trade-offs step by step.",
      exampleZh: "我很乐意一步步带你梳理关键权衡点。",
      shadowTarget: true,
    },
  ];

  const writing: WritingPromptConfig = {
    promptTitle: `Practical Follow-up: ${cleanTopic.slice(0, 40)}`,
    promptEn: `Write a concise, natural 5–7 sentence message summarizing your stance, main reason, and concrete next step for "${cleanTopic}".`,
    promptZh: `围绕「${cleanZh}」写一段 5–7 句自然清晰的英文沟通消息，交代核心结论、原因和下一步动作。`,
    contextHint: "先给结论，再用 1–2 个本课地道搭配自然衔接，最后明确时间点。",
    wordGoal: "80–140 words (5–8 sentences)",
    targetPhrases: expressions.map((e) => e.phrase),
    checklist: [
      "首句直接给出核心背景或结论，不兜圈子",
      "至少自然融入 2 个本课核心地道表达",
      "使用恰当的过渡词自然串联逻辑",
      "结尾明确下一步行动、责任人或时间点",
    ],
    sampleGood:
      "Hi team, I want to share a quick update so we are on the same page. Right now we need to balance speed and quality carefully. Let's lock in the core scope today and review the rest next week. Please let me know if you have any questions.",
    sampleNative:
      "Hey everyone—quick update to make sure we're all on the same page. The main trade-off right now is moving fast without cutting corners on quality. I'd suggest we lock in the core scope today and walk through the remaining details early next week. Let me know how that sounds on your end!",
    samplePro:
      "Hi team, sharing a brief alignment note ahead of our upcoming milestone. Given the trade-off between delivery speed and validation depth, I recommend locking in the core scope today and deferring non-critical items to next week. Happy to walk through the specifics if helpful—please flag any concerns by EOD.",
  };

  const speaking: PackContent["speaking"] = {
    shadowPrompts: expressions.map((e, idx) => ({
      id: `s${idx + 1}`,
      text: e.exampleEn,
      focusNote: `核心搭配：${e.phrase}（${e.meaningZh}）`,
      phoneticTip: "注意意群停顿与核心动词重读。",
    })),
    roleplay: {
      partnerName: "Claire",
      partnerRole: "Project Lead",
      userRole: "Collaborator",
      scenarioSetup: `围绕「${cleanZh}」与 Claire 快速对齐方案与下一步。`,
      openingLine:
        "Hey, thanks for hopping on! How are you feeling about our current plan and timeline?",
      openingZh: "嗨，谢谢抽空聊一下！你对我们目前的计划和时间表感觉怎么样？",
      targetExpressions: expressions.map((e) => e.phrase),
      suggestedTurns: 4,
      fallbackReplies: [
        "That makes a lot of sense—what do you see as the biggest trade-off right now?",
        "Good call. Should we lock in the core scope today and revisit the rest next week?",
        "Sounds like a solid plan. Thanks for walking me through it!",
      ],
    },
  };

  const basePack = {
    title: cleanTopic.slice(0, 60),
    titleZh: cleanZh,
    category: "custom" as const,
    summary: `Master natural English communication for ${cleanTopic}.`,
    contextNote: `围绕「${cleanZh}」展开听说读写闭环训练。`,
    content: { listening, expressions, speaking, writing },
  };

  return {
    listening,
    reading: buildFallbackReading(basePack),
    expressions,
    speaking: {
      ...speaking,
      monologue: buildFallbackMonologue(basePack),
    },
    writing: {
      ...writing,
      warmupSentences: buildFallbackWritingWarmups(basePack),
    },
  };
}

export function buildFallbackReading(pack: Pick<ThemePack, "title" | "titleZh" | "category" | "summary" | "contextNote" | "content">): ReadingContent {
  const exprs = Array.isArray(pack.content?.expressions) ? pack.content.expressions : [];
  const e1 = exprs[0];
  const e2 = exprs[1];
  const e3 = exprs[2];
  const e4 = exprs[3];
  const w = pack.content?.writing;
  const setting = pack.content?.listening?.setting || pack.summary;

  const genreMap: Record<ThemePack["category"], string> = {
    tech: "工程团队备忘录",
    workplace: "职场实战指南",
    daily: "地道生活专栏",
    custom: "专题深度短文",
  };

  const p1En = `${setting} ${pack.summary} In real-world English communication, fluency rarely comes from using rare academic words; instead, it comes from framing your message clearly and choosing concise, high-signal chunks that native speakers immediately recognize.`;
  const p1Zh = `场景背景：${pack.contextNote} 在真实英语沟通中，流利度往往并不取决于使用生僻的学术大词，而是能否清晰地搭建信息框架，并用母语者一眼就能领会的高频地道词块来表达核心意思。`;

  const p2Parts: string[] = [];
  if (e1) {
    p2Parts.push(`For instance, rather than translating word by word from Chinese, experienced speakers naturally weave in phrases like "${cleanPhrase(e1.phrase)}"—as in "${e1.exampleEn}"`);
  }
  if (e2) {
    p2Parts.push(`When complications or subtle trade-offs come up, saying "${cleanPhrase(e2.phrase)}" keeps the tone calm and constructive: "${e2.exampleEn}"`);
  }
  const p2En =
    p2Parts.join(" ") ||
    `Practical communication balances honesty with clarity. By stating the current status first and then outlining the next concrete action, you save everyone time and build immediate credibility.`;
  const p2Zh = [
    e1 ? `举个例子，成熟表达者不会逐字中译英，而是自然带出 “${cleanPhrase(e1.phrase)}”（${e1.meaningZh}），例如：“${e1.exampleZh}”` : "",
    e2 ? `遇到突发变量或需要权衡时，用 “${cleanPhrase(e2.phrase)}”（${e2.meaningZh}）既稳重又有建设性：“${e2.exampleZh}”` : "",
  ]
    .filter(Boolean)
    .join(" ") || "高效沟通讲究坦诚且清晰：先给结论，再给具体下一步动作，既节省对方时间，也能迅速建立信任感。";

  const p3En = `${w?.sampleNative || "Clear, well-structured communication turns complex situations into actionable next steps."} ${
    e3
      ? `Notice how "${cleanPhrase(e3.phrase)}" connects ideas smoothly while maintaining a collaborative rhythm.`
      : ""
  } ${
    e4
      ? `Finishing with a proactive phrasing like "${cleanPhrase(e4.phrase)}" ensures that both sides walk away aligned on ownership and timing.`
      : "Finishing with a clear next step ensures everyone stays aligned."
  }`
    .replace(/\s+/g, " ")
    .trim();

  const p3Zh = `结合本课高质量范例来看：“${w?.promptZh || pack.contextNote}” —— 原声地道写法示范了如何把信息压缩得既自然又有条理。${
    e3 ? `留意 “${cleanPhrase(e3.phrase)}”（${e3.meaningZh}）是如何把前后逻辑丝滑衔接起来的；` : ""
  }${
    e4 ? `最后用 “${cleanPhrase(e4.phrase)}”（${e4.meaningZh}）收尾，能让双方对分工和时间点达成清晰共识。` : "清晰的收尾能让沟通真正落地。"
  }`;

  const keyVocabulary = exprs.slice(0, 5).map((e) => ({
    term: cleanPhrase(e.phrase),
    phonetic: e.phonetic,
    meaningZh: e.meaningZh,
    contextNote: e.nuanceZh,
  }));

  const grammarBreakdowns: ReadingGrammarBreakdown[] = [
    {
      id: "g1",
      sentence:
        "Fluency rarely comes from using rare academic words; instead, it comes from framing your message clearly and choosing concise chunks that native speakers immediately recognize.",
      structureZh:
        "分号连接并列对比句：主干为 Fluency rarely comes from A; instead, it comes from B (framing... and choosing...)，末尾 that 引导定语从句修饰 chunks。",
      takeawayFormula: "X rarely comes from [A]; instead, it comes from [B] that [effect].",
    },
    ...(e1
      ? [
          {
            id: "g2",
            sentence: e1.exampleEn,
            structureZh: `地道实景例句拆解：核心动作词块为 "${cleanPhrase(e1.phrase)}"（${e1.meaningZh}），${e1.chinglishAvoid}。`,
            takeawayFormula: `${cleanPhrase(e1.phrase)} + [specific context / timeline]`,
          },
        ]
      : []),
  ];

  const questions: ReadingQuestion[] = [
    {
      id: "rq1",
      type: "main_idea",
      question: "According to the passage, what matters most for real-world English fluency?",
      options: [
        "Memorizing rare academic vocabulary before speaking",
        "Framing ideas clearly with concise, high-signal chunks",
        "Translating every Chinese phrase as accurately as possible",
      ],
      answerIndex: 1,
      explanation: "第一段明确指出，流利沟通不靠生僻学术词，而在于清晰的信息框架和母语者熟悉的高频词块。",
    },
    {
      id: "rq2",
      type: "vocab",
      question: e1
        ? `In this context, what is the closest meaning of "${cleanPhrase(e1.phrase)}"?`
        : "Why does the author recommend stating the status and next step explicitly?",
      options: e1
        ? [
            e1.meaningZh,
            "彻底放弃原计划并重新开始",
            "仅用于正式法律合同的书面套话",
          ]
        : [
            "To make the email longer and more formal",
            "To save time and build credibility quickly",
            "To avoid receiving feedback from colleagues",
          ],
      answerIndex: e1 ? 0 : 1,
      explanation: e1
        ? `"${cleanPhrase(e1.phrase)}" 意思是「${e1.meaningZh}」。${e1.nuanceZh}`
        : "先交代状态再给明确下一步，可以减少来回确认的成本并提升专业信任感。",
    },
    {
      id: "rq3",
      type: "inference",
      question: "What effect does ending a message or conversation with a proactive phrasing achieve?",
      options: [
        "It ensures both sides remain aligned on next steps and timing",
        "It shifts all responsibility onto the other person",
        "It signals that the discussion is too informal to record",
      ],
      answerIndex: 0,
      explanation: "第三段提到，主动清晰的收尾表达能够确保双方对责任分工与时间节奏保持一致（aligned on ownership and timing）。",
    },
  ];

  return {
    title: `Deep Dive: ${pack.title}`,
    genre: genreMap[pack.category] || "深度阅读短文",
    estimatedMin: 5,
    paragraphs: [
      { id: "p1", en: p1En, zh: p1Zh },
      { id: "p2", en: p2En, zh: p2Zh },
      { id: "p3", en: p3En, zh: p3Zh },
    ],
    keyVocabulary,
    grammarBreakdowns,
    questions,
  };
}

export function buildFallbackMonologue(pack: Pick<ThemePack, "title" | "titleZh" | "contextNote" | "content">): SpeakingMonologueConfig {
  const exprs = pack.content.expressions.map((e) => cleanPhrase(e.phrase));
  return {
    promptTitle: `60-Second Takeaway: ${pack.title}`,
    promptEn: `Imagine a colleague or friend asks how you would handle this situation ("${pack.title}"). Speak continuously for 45–60 seconds using the PREP structure below.`,
    promptZh: `假设同事或朋友问你遇到「${pack.titleZh}」这个场景会怎么处理。请按照下方 PREP 结构，脱口连续说 45–60 秒英文。`,
    prepPoints: [
      {
        label: "P · Point（直接给结论）",
        hintEn: "State your main stance or quick update in one clear sentence.",
        hintZh: "用 1 句话先亮明你的核心态度或当前状态。",
      },
      {
        label: "R · Reason（交代原因）",
        hintEn: `Explain the key reason briefly${exprs[0] ? ` (try using "${exprs[0]}")` : ""}.`,
        hintZh: "简短交代背后的原因或限制条件。",
      },
      {
        label: "E · Example（具体细节/做法）",
        hintEn: `Give one concrete detail or workaround${exprs[1] ? ` (try "${exprs[1]}")` : ""}.`,
        hintZh: "举一个具体例子，或者说明你打算采取的实操方案。",
      },
      {
        label: "P · Point（明确下一步收尾）",
        hintEn: `Wrap up with a clear next step${exprs[2] ? ` (e.g. "${exprs[2]}")` : ""}.`,
        hintZh: "用清晰的下一步行动或时间点收尾。",
      },
    ],
    targetSeconds: 60,
    sampleAnswer: pack.content.writing.sampleNative,
  };
}

export function buildFallbackWritingWarmups(pack: Pick<ThemePack, "content">): WritingWarmupSentence[] {
  return pack.content.expressions.slice(0, 3).map((e, idx) => {
    const chinglishClean = e.chinglishAvoid
      .replace(/^避免[总是生硬地]*说\s*/i, "")
      .replace(/^['"“”]|['"“”]$/g, "")
      .trim();
    return {
      id: `wu-${idx + 1}`,
      chinglish:
        chinglishClean && chinglishClean.length > 6
          ? chinglishClean
          : `I want to express "${e.meaningZh}" in a simple way.`,
      meaningZh: e.exampleZh,
      targetHint: cleanPhrase(e.phrase),
      nativeAnswer: e.exampleEn,
      explanationZh: `${e.nuanceZh}（核心升级词块：${cleanPhrase(e.phrase)}）`,
    };
  });
}

export function buildFallbackConnectedSpeech(pack: Pick<ThemePack, "content">): ConnectedSpeechNote[] {
  return pack.content.listening.lines
    .filter((l) => l.pronunciationTip && l.keyChunk)
    .slice(0, 4)
    .map((l) => ({
      pattern: l.keyChunk!,
      example: l.en,
      tipZh: l.pronunciationTip!,
    }));
}

export function ensurePackRichContent(pack: ThemePack): ThemePack {
  const reading = pack.content.reading?.paragraphs?.length
    ? pack.content.reading
    : buildFallbackReading(pack);

  const monologue = pack.content.speaking.monologue?.promptEn
    ? pack.content.speaking.monologue
    : buildFallbackMonologue(pack);

  const warmupSentences = pack.content.writing.warmupSentences?.length
    ? pack.content.writing.warmupSentences
    : buildFallbackWritingWarmups(pack);

  const checklist = pack.content.writing.checklist?.length
    ? pack.content.writing.checklist
    : [
        "首句直接给出核心背景或结论，不兜圈子",
        "至少自然融入 2 个本课核心地道表达",
        "使用恰当的过渡词（如 That said / In the meantime / Moving forward）",
        "结尾明确下一步行动、责任人或预期时间点",
      ];

  const connectedSpeechNotes = pack.content.listening.connectedSpeechNotes?.length
    ? pack.content.listening.connectedSpeechNotes
    : buildFallbackConnectedSpeech(pack);

  return {
    ...pack,
    content: {
      ...pack.content,
      listening: {
        ...pack.content.listening,
        connectedSpeechNotes,
      },
      reading,
      speaking: {
        ...pack.content.speaking,
        monologue,
      },
      writing: {
        ...pack.content.writing,
        wordGoal: pack.content.writing.wordGoal || "80–140 words (5–8 sentences)",
        checklist,
        warmupSentences,
      },
    },
  };
}

// ── Defensive AI Section Normalizers ───────────────────

export function normalizeListeningSection(
  raw: Partial<PackContent["listening"]> | null | undefined,
  fallback: PackContent["listening"]
): PackContent["listening"] {
  if (!raw || !Array.isArray(raw.lines)) {
    return fallback;
  }

  const rawValidLines = raw.lines.filter((l) => l && typeof l.en === "string" && l.en.trim().length > 0);
  if (rawValidLines.length < 4) {
    return fallback;
  }

  const rawValidSpeakers = Array.isArray(raw.speakers)
    ? raw.speakers.filter((s) => s && typeof s.name === "string" && s.name.trim().length > 0)
    : [];

  const speakers =
    rawValidSpeakers.length >= 2
      ? rawValidSpeakers.slice(0, 3).map((s, idx) => ({
          name: String(s.name).trim(),
          role: String(s.role || "Participant").trim(),
          voice:
            String(s.voice || "").trim() ||
            (idx % 2 === 0 ? "en_female_anna_mars_bigtts" : "en_male_adam_mars_bigtts"),
        }))
      : fallback.speakers;

  const lines = rawValidLines.slice(0, 12).map((l, idx) => ({
    id: String(l.id || `l${idx + 1}`),
    speaker: String(l.speaker || speakers[idx % speakers.length].name),
    en: String(l.en).trim(),
    zh: String(l.zh || "").trim(),
    pronunciationTip: l.pronunciationTip ? String(l.pronunciationTip).trim() : undefined,
    keyChunk: l.keyChunk ? String(l.keyChunk).trim() : undefined,
  }));

  const lineIdSet = new Set(lines.map((l) => l.id));

  const validQuestions = Array.isArray(raw.comprehensionQuestions)
    ? raw.comprehensionQuestions
        .filter((q) => q && q.question && Array.isArray(q.options) && q.options.length >= 2)
        .slice(0, 5)
        .map((q, idx) => {
          const opts = q.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 4);
          if (opts.length < 2) return null;
          return {
            id: String(q.id || `q${idx + 1}`),
            question: String(q.question).trim(),
            options: opts,
            answerIndex: clampIndex(q.answerIndex, opts.length),
            explanation: String(q.explanation || "").trim(),
          };
        })
        .filter((q): q is NonNullable<typeof q> => q !== null)
    : [];

  const comprehensionQuestions =
    validQuestions.length > 0 ? validQuestions : fallback.comprehensionQuestions;

  const validBlanks = Array.isArray(raw.dictationBlanks)
    ? raw.dictationBlanks
        .filter((b) => b && typeof b.targetChunk === "string" && b.targetChunk.trim().length > 0)
        .slice(0, 6)
        .map((b, idx) => ({
          id: String(b.id || `d${idx + 1}`),
          lineId: lineIdSet.has(String(b.lineId))
            ? String(b.lineId)
            : lines[Math.min(idx, lines.length - 1)].id,
          before: String(b.before ?? ""),
          targetChunk: String(b.targetChunk).trim(),
          after: String(b.after ?? ""),
          hintZh: String(b.hintZh || "核心词块").trim(),
        }))
    : [];

  const dictationBlanks = validBlanks.length > 0 ? validBlanks : fallback.dictationBlanks;

  const validNotes = Array.isArray(raw.connectedSpeechNotes)
    ? raw.connectedSpeechNotes
        .filter((n) => n && n.pattern && n.tipZh)
        .slice(0, 5)
        .map((n) => ({
          pattern: String(n.pattern).trim(),
          example: String(n.example || "").trim(),
          tipZh: String(n.tipZh).trim(),
        }))
    : [];

  const connectedSpeechNotes =
    validNotes.length > 0 ? validNotes : fallback.connectedSpeechNotes;

  return {
    setting: String(raw.setting || fallback.setting).trim(),
    speakers,
    lines,
    comprehensionQuestions,
    dictationBlanks,
    connectedSpeechNotes,
  };
}

export function normalizeReadingSection(
  raw: Partial<ReadingContent> | null | undefined,
  fallback: ReadingContent
): ReadingContent {
  if (!raw || !Array.isArray(raw.paragraphs)) {
    return fallback;
  }

  const paragraphs = raw.paragraphs
    .filter((p) => p && typeof p.en === "string" && p.en.trim().length > 0)
    .slice(0, 5)
    .map((p, idx) => ({
      id: String(p.id || `p${idx + 1}`),
      en: String(p.en).trim(),
      zh: String(p.zh || "").trim(),
    }));

  if (paragraphs.length < 2) {
    return fallback;
  }

  const validVocab = Array.isArray(raw.keyVocabulary)
    ? raw.keyVocabulary
        .filter((v) => v && typeof v.term === "string" && v.term.trim().length > 0)
        .slice(0, 8)
        .map((v) => ({
          term: String(v.term).trim(),
          phonetic: String(v.phonetic || "").trim(),
          meaningZh: String(v.meaningZh || "").trim(),
          contextNote: String(v.contextNote || "").trim(),
        }))
    : [];

  const keyVocabulary = validVocab.length > 0 ? validVocab : fallback.keyVocabulary;

  const validGrammar = Array.isArray(raw.grammarBreakdowns)
    ? raw.grammarBreakdowns
        .filter((g) => g && typeof g.sentence === "string" && g.sentence.trim().length > 0)
        .slice(0, 4)
        .map((g, idx) => ({
          id: String(g.id || `g${idx + 1}`),
          sentence: String(g.sentence).trim(),
          structureZh: String(g.structureZh || "").trim(),
          takeawayFormula: String(g.takeawayFormula || "").trim(),
        }))
    : [];

  const grammarBreakdowns = validGrammar.length > 0 ? validGrammar : fallback.grammarBreakdowns;

  const validTypes = new Set(["main_idea", "detail", "inference", "vocab"]);
  const validQuestions = Array.isArray(raw.questions)
    ? raw.questions
        .filter((q) => q && q.question && Array.isArray(q.options) && q.options.length >= 2)
        .slice(0, 5)
        .map((q, idx) => {
          const opts = q.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 4);
          if (opts.length < 2) return null;
          const t = validTypes.has(String(q.type))
            ? (String(q.type) as ReadingQuestion["type"])
            : "detail";
          return {
            id: String(q.id || `rq${idx + 1}`),
            type: t,
            question: String(q.question).trim(),
            options: opts,
            answerIndex: clampIndex(q.answerIndex, opts.length),
            explanation: String(q.explanation || "").trim(),
          };
        })
        .filter((q): q is NonNullable<typeof q> => q !== null)
    : [];

  const questions = validQuestions.length > 0 ? validQuestions : fallback.questions;

  return {
    title: String(raw.title || fallback.title).trim(),
    genre: String(raw.genre || fallback.genre).trim(),
    estimatedMin: Math.max(3, Math.min(15, Number(raw.estimatedMin) || 5)),
    paragraphs,
    keyVocabulary,
    grammarBreakdowns,
    questions,
  };
}

export function normalizeExpressionsSection(
  raw: KeyExpression[] | null | undefined,
  fallback: KeyExpression[]
): KeyExpression[] {
  if (!Array.isArray(raw)) {
    return fallback;
  }
  const validRegisters = new Set(["casual", "workplace", "formal", "universal"]);
  const valid = raw
    .filter(
      (e) =>
        e &&
        typeof e.phrase === "string" &&
        e.phrase.trim().length > 0 &&
        typeof e.meaningZh === "string" &&
        e.meaningZh.trim().length > 0
    )
    .slice(0, 8)
    .map((e, idx) => ({
      id: String(e.id || `e${idx + 1}`),
      phrase: String(e.phrase).trim(),
      phonetic: String(e.phonetic || "").trim(),
      meaningZh: String(e.meaningZh).trim(),
      nuanceZh: String(e.nuanceZh || "").trim(),
      chinglishAvoid: String(e.chinglishAvoid || "").trim(),
      exampleEn: String(e.exampleEn || "").trim(),
      exampleZh: String(e.exampleZh || "").trim(),
      shadowTarget: Boolean(e.shadowTarget ?? idx < 3),
      register: validRegisters.has(String(e.register))
        ? (String(e.register) as KeyExpression["register"])
        : "universal",
      synonyms: Array.isArray(e.synonyms)
        ? e.synonyms.map((s) => String(s).trim()).filter(Boolean).slice(0, 3)
        : undefined,
      example2En: e.example2En ? String(e.example2En).trim() : undefined,
      example2Zh: e.example2Zh ? String(e.example2Zh).trim() : undefined,
    }));

  return valid.length >= 3 ? valid : fallback;
}

export function normalizeSpeakingSection(
  raw: Partial<PackContent["speaking"]> | null | undefined,
  fallback: PackContent["speaking"]
): PackContent["speaking"] {
  if (!raw || !raw.roleplay?.openingLine) {
    return fallback;
  }
  const validShadows = Array.isArray(raw.shadowPrompts)
    ? raw.shadowPrompts
        .filter((s) => s && typeof s.text === "string" && s.text.trim().length > 0)
        .slice(0, 6)
        .map((s, idx) => ({
          id: String(s.id || `s${idx + 1}`),
          text: String(s.text).trim(),
          focusNote: String(s.focusNote || "").trim(),
          phoneticTip: String(s.phoneticTip || "").trim(),
        }))
    : [];
  const shadowPrompts = validShadows.length >= 2 ? validShadows : fallback.shadowPrompts;

  const rp = raw.roleplay;
  const validTargets = Array.isArray(rp.targetExpressions)
    ? rp.targetExpressions.map((t) => String(t).trim()).filter(Boolean).slice(0, 6)
    : [];
  const validFallbacks = Array.isArray(rp.fallbackReplies)
    ? rp.fallbackReplies.map((r) => String(r).trim()).filter(Boolean).slice(0, 5)
    : [];

  const roleplay = {
    partnerName: String(rp.partnerName || fallback.roleplay.partnerName).trim(),
    partnerRole: String(rp.partnerRole || fallback.roleplay.partnerRole).trim(),
    userRole: String(rp.userRole || fallback.roleplay.userRole).trim(),
    scenarioSetup: String(rp.scenarioSetup || fallback.roleplay.scenarioSetup).trim(),
    openingLine: String(rp.openingLine).trim(),
    openingZh: String(rp.openingZh || "").trim(),
    targetExpressions:
      validTargets.length > 0 ? validTargets : fallback.roleplay.targetExpressions,
    suggestedTurns: Math.max(3, Math.min(6, Number(rp.suggestedTurns) || 4)),
    fallbackReplies:
      validFallbacks.length > 0 ? validFallbacks : fallback.roleplay.fallbackReplies,
  };

  const monologue =
    raw.monologue && typeof raw.monologue.promptEn === "string" && raw.monologue.promptEn.trim()
      ? {
          promptTitle: String(raw.monologue.promptTitle || "60-Second Speaking Challenge").trim(),
          promptEn: String(raw.monologue.promptEn).trim(),
          promptZh: String(raw.monologue.promptZh || "").trim(),
          prepPoints:
            Array.isArray(raw.monologue.prepPoints) && raw.monologue.prepPoints.length >= 2
              ? raw.monologue.prepPoints.slice(0, 4).map((p) => ({
                  label: String(p.label || "").trim(),
                  hintEn: String(p.hintEn || "").trim(),
                  hintZh: String(p.hintZh || "").trim(),
                }))
              : fallback.monologue?.prepPoints || [],
          targetSeconds: Math.max(30, Math.min(120, Number(raw.monologue.targetSeconds) || 60)),
          sampleAnswer: String(raw.monologue.sampleAnswer || "").trim(),
        }
      : fallback.monologue;

  return {
    shadowPrompts,
    roleplay,
    monologue,
  };
}

export function normalizeWritingSection(
  raw: Partial<WritingPromptConfig> | null | undefined,
  fallback: WritingPromptConfig
): WritingPromptConfig {
  if (!raw || typeof raw.promptEn !== "string" || !raw.promptEn.trim()) {
    return fallback;
  }
  const validWarmups = Array.isArray(raw.warmupSentences)
    ? raw.warmupSentences
        .filter(
          (w) =>
            w &&
            typeof w.chinglish === "string" &&
            w.chinglish.trim().length > 0 &&
            typeof w.nativeAnswer === "string" &&
            w.nativeAnswer.trim().length > 0
        )
        .slice(0, 4)
        .map((w, idx) => ({
          id: String(w.id || `wu-${idx + 1}`),
          chinglish: String(w.chinglish).trim(),
          meaningZh: String(w.meaningZh || "").trim(),
          targetHint: String(w.targetHint || "").trim(),
          nativeAnswer: String(w.nativeAnswer).trim(),
          explanationZh: String(w.explanationZh || "").trim(),
        }))
    : [];
  const warmupSentences = validWarmups.length > 0 ? validWarmups : fallback.warmupSentences;

  const validChecklist = Array.isArray(raw.checklist)
    ? raw.checklist.map((c) => String(c).trim()).filter(Boolean).slice(0, 5)
    : [];
  const checklist = validChecklist.length > 0 ? validChecklist : fallback.checklist;

  const validTargetPhrases = Array.isArray(raw.targetPhrases)
    ? raw.targetPhrases.map((p) => String(p).trim()).filter(Boolean).slice(0, 6)
    : [];

  return {
    promptTitle: String(raw.promptTitle || fallback.promptTitle).trim(),
    promptEn: String(raw.promptEn).trim(),
    promptZh: String(raw.promptZh || fallback.promptZh).trim(),
    contextHint: String(raw.contextHint || fallback.contextHint).trim(),
    targetPhrases:
      validTargetPhrases.length > 0 ? validTargetPhrases : fallback.targetPhrases,
    sampleGood: String(raw.sampleGood || fallback.sampleGood).trim(),
    sampleNative: String(raw.sampleNative || fallback.sampleNative).trim(),
    samplePro: String(raw.samplePro || fallback.samplePro).trim(),
    wordGoal: String(raw.wordGoal || "80–140 words (5–8 sentences)").trim(),
    checklist,
    warmupSentences,
  };
}
