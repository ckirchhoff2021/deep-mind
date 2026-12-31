import { getAppSettings, getSettingRaw } from "./db";
import {
  buildBaselineFallbackContent,
  buildFallbackMonologue,
  buildFallbackReading,
  normalizeExpressionsSection,
  normalizeListeningSection,
  normalizeReadingSection,
  normalizeSpeakingSection,
  normalizeWritingSection,
} from "./pack-enrichment";
import type {
  CefrLevel,
  KeyExpression,
  MonologueFeedback,
  PackCategory,
  PackContent,
  ReadingContent,
  RefreshableSection,
  RoleplayMessage,
  SpeakingFeedback,
  ThemePack,
  WritingCritique,
  WritingPromptConfig,
} from "./types";

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

function stripCodeFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function tryJsonParse<T>(candidate: string): T | null {
  try {
    return JSON.parse(candidate) as T;
  } catch {
    // Attempt light repair for trailing commas before } or ]
    try {
      const noTrailingComma = candidate.replace(/,\s*([}\]])/g, "$1");
      return JSON.parse(noTrailingComma) as T;
    } catch {
      return null;
    }
  }
}

export function parseJsonSafe<T>(raw: string): T {
  const cleaned = stripCodeFences(raw);
  const direct = tryJsonParse<T>(cleaned);
  if (direct !== null) return direct;

  const startObj = cleaned.indexOf("{");
  const endObj = cleaned.lastIndexOf("}");
  if (startObj !== -1 && endObj > startObj) {
    const objParsed = tryJsonParse<T>(cleaned.slice(startObj, endObj + 1));
    if (objParsed !== null) return objParsed;
  }

  const startArr = cleaned.indexOf("[");
  const endArr = cleaned.lastIndexOf("]");
  if (startArr !== -1 && endArr > startArr) {
    const arrParsed = tryJsonParse<T>(cleaned.slice(startArr, endArr + 1));
    if (arrParsed !== null) return arrParsed;
  }

  throw new Error("Invalid JSON returned by AI");
}

export function isAiConfigured(): boolean {
  const s = getAppSettings(false);
  if (s.aiProvider === "gemini") {
    return Boolean(s.geminiApiKey);
  }
  const hasLiteEnv = Boolean(
    process.env.LITE_API_URL && process.env.LITE_API_KEY && process.env.LITE_MODEL_NAME
  );
  return Boolean((s.apiKey && s.apiUrl && s.modelName) || hasLiteEnv);
}

export async function callLlm(
  messages: ChatMessage[],
  opts?: {
    temperature?: number;
    maxTokens?: number;
    jsonMode?: boolean;
    timeoutMs?: number;
    tier?: "fast" | "brain";
  }
): Promise<string> {
  const s = getAppSettings(false);
  const temperature = opts?.temperature ?? 0.6;
  const maxTokens = opts?.maxTokens ?? 2800;
  const timeoutMs = opts?.timeoutMs ?? 90000;

  if (s.aiProvider === "gemini" && s.geminiApiKey) {
    const systemMsg = messages.find((m) => m.role === "system")?.content ?? "";
    const contents = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));
    const model = s.geminiModelName || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(s.geminiApiKey)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: systemMsg ? { parts: [{ text: systemMsg }] } : undefined,
        contents,
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          responseMimeType: opts?.jsonMode ? "application/json" : "text/plain",
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Gemini API ${res.status}: ${text.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const out = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    if (!out) throw new Error("Empty response from Gemini");
    return out;
  }

  // Prefer configured LITE fast model from env for snappy interactive/refresh calls
  // unless the user explicitly customized a complete primary model in Settings or requested "brain" tier
  // with a complete primary config available.
  const hasCompletePrimary = Boolean(s.apiKey && s.apiUrl && s.modelName);
  const hasCustomPrimary =
    hasCompletePrimary && Boolean(getSettingRaw("modelName") || getSettingRaw("apiKey"));
  const hasLiteEnv = Boolean(
    process.env.LITE_API_URL && process.env.LITE_API_KEY && process.env.LITE_MODEL_NAME
  );
  const useLiteEnv =
    hasLiteEnv && (!hasCompletePrimary || (opts?.tier !== "brain" && !hasCustomPrimary));

  const apiUrl = useLiteEnv ? process.env.LITE_API_URL! : s.apiUrl;
  const apiKey = useLiteEnv ? process.env.LITE_API_KEY! : s.apiKey;
  const modelName = useLiteEnv ? process.env.LITE_MODEL_NAME! : s.modelName;

  if (!apiKey || !apiUrl || !modelName) {
    throw new Error("AI_NOT_CONFIGURED");
  }

  const endpoint = `${apiUrl.replace(/\/+$/, "")}/chat/completions`;
  const isVolcArk = /volces\.com|volcengine\.com/i.test(apiUrl);

  const sendRequest = async (includeThinkingDisabled: boolean, includeJsonFormat: boolean) => {
    const payload: Record<string, unknown> = {
      model: modelName,
      messages,
      temperature,
      max_tokens: maxTokens,
    };
    if (includeThinkingDisabled) {
      payload.thinking = { type: "disabled" };
    }
    if (includeJsonFormat) {
      payload.response_format = { type: "json_object" };
    }
    return fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  };

  let res = await sendRequest(isVolcArk, Boolean(opts?.jsonMode));
  if (!res.ok && res.status === 400 && (isVolcArk || opts?.jsonMode)) {
    // Fallback if a specific OpenAI-compatible endpoint rejects thinking or response_format
    res = await sendRequest(false, false);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`LLM API ${res.status}: ${text.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const out = data.choices?.[0]?.message?.content?.trim() ?? "";
  if (!out) throw new Error("Empty response from LLM");
  return out;
}

async function callLlmJson<T>(
  messages: ChatMessage[],
  opts?: {
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    tier?: "fast" | "brain";
  }
): Promise<T> {
  const firstRaw = await callLlm(messages, { ...opts, jsonMode: true });
  try {
    return parseJsonSafe<T>(firstRaw);
  } catch (firstErr) {
    // One automatic retry with stricter temperature if the model emitted slightly malformed JSON
    const retryMessages: ChatMessage[] = [
      ...messages,
      {
        role: "user",
        content:
          "Your previous output had a JSON syntax error. Return ONLY strictly valid JSON with all double quotes inside strings properly escaped (or use single quotes inside text).",
      },
    ];
    const retryRaw = await callLlm(retryMessages, {
      ...opts,
      temperature: Math.min(0.4, opts?.temperature ?? 0.4),
      jsonMode: true,
    });
    try {
      return parseJsonSafe<T>(retryRaw);
    } catch {
      throw firstErr;
    }
  }
}

export async function continueRoleplay(
  pack: ThemePack,
  history: RoleplayMessage[],
  userText: string
): Promise<{ reply: string; zhHint: string; quickTip: string; usedOfflineFallback: boolean }> {
  const rp = pack.content.speaking.roleplay;
  const userTurnCount = history.filter((m) => m.role === "user").length;

  if (!isAiConfigured()) {
    const reply =
      rp.fallbackReplies[Math.min(userTurnCount, rp.fallbackReplies.length - 1)] ||
      "That makes a lot of sense—thanks for walking me through it!";
    return {
      reply,
      zhHint: "离线模式示例回复（配置 AI Key 后可解锁实时上下文对话）",
      quickTip: `尝试在下一句自然用上：${rp.targetExpressions.slice(0, 2).join(" / ")}`,
      usedOfflineFallback: true,
    };
  }

  const system = `You are ${rp.partnerName}, a ${rp.partnerRole} practicing spoken English with a ${pack.level} learner (${rp.userRole}).
Scenario: ${rp.scenarioSetup}
Target expressions the learner is practicing: ${rp.targetExpressions.join(", ")}.

Respond naturally as ${rp.partnerName} in 1-2 concise, authentic spoken English sentences (no robotic textbook phrasing). Keep the conversation moving toward a natural wrap-up around turn ${rp.suggestedTurns}.
Return ONLY valid JSON with fields:
{
  "reply": "Your natural spoken reply in English (1-2 sentences)",
  "zhHint": "Natural Chinese translation of your reply",
  "quickTip": "One brief, encouraging Chinese coaching tip (under 35 chars) on their last sentence or a target expression they can try next"
}`;

  const messages: ChatMessage[] = [
    { role: "system", content: system },
    ...history.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: userText },
  ];

  try {
    const raw = await callLlm(messages, { temperature: 0.7, maxTokens: 500, jsonMode: true });
    const parsed = parseJsonSafe<{ reply: string; zhHint: string; quickTip: string }>(raw);
    return {
      reply: parsed.reply || "Got it, that makes total sense. What do you suggest as the next step?",
      zhHint: parsed.zhHint || "",
      quickTip: parsed.quickTip || "表达很自然，继续保持！",
      usedOfflineFallback: false,
    };
  } catch {
    const reply =
      rp.fallbackReplies[Math.min(userTurnCount, rp.fallbackReplies.length - 1)] ||
      "Got it, thanks for the update!";
    return {
      reply,
      zhHint: "（AI 临时回退示例回复）",
      quickTip: "网络或接口超时，已自动切换兜底回复。",
      usedOfflineFallback: true,
    };
  }
}

export async function evaluateSpeaking(
  pack: ThemePack,
  messages: RoleplayMessage[],
  shadowScores: number[]
): Promise<{ feedback: SpeakingFeedback; usedOfflineFallback: boolean }> {
  const userUtterances = messages.filter((m) => m.role === "user").map((m) => m.content);
  const avgShadow = shadowScores.length
    ? Math.round(shadowScores.reduce((a, b) => a + b, 0) / shadowScores.length)
    : 82;

  const fallback = (): SpeakingFeedback => ({
    overallScore: Math.min(95, Math.max(72, Math.round(avgShadow * 0.5 + 42))),
    fluencyNote:
      userUtterances.length >= 2
        ? "你已完成多轮场景开口输出，整体沟通意图清晰。建议有意识地把今天学的固定搭配融入回答，减少逐字直译。"
        : "已经迈出开口第一步！多说几轮能更快激活英文语感。",
    strengths: [
      "能结合场景直接回应核心问题，沟通目标明确",
      "句式结构整体完整，对方能够顺利理解",
    ],
    corrections: userUtterances[0]
      ? [
          {
            original: userUtterances[0],
            improved: `Quick update: ${userUtterances[0]}`,
            reasonZh: "开口加一个自然缓冲语（如 Quick update / Actually / That said），听起来更像母语者对话节奏。",
          },
        ]
      : [],
    nativeUpgrades: pack.content.expressions.slice(0, 3).map((e) => ({
      phrase: e.phrase,
      meaningZh: e.meaningZh,
      usageExample: e.exampleEn,
    })),
  });

  if (!isAiConfigured() || userUtterances.length === 0) {
    return { feedback: fallback(), usedOfflineFallback: true };
  }

  const system = `You are a senior English speaking coach for ${pack.level} professionals rebuilding fluency.
Evaluate the learner's roleplay responses carefully. Focus on naturalness, removing Chinglish, and workplace clarity.
Return ONLY valid JSON:
{
  "overallScore": 84,
  "fluencyNote": "2 sentences in Chinese summarizing tone, fluency, and biggest improvement area",
  "strengths": ["2 concise Chinese bullet points"],
  "corrections": [
    { "original": "exact learner phrase", "improved": "more natural spoken version", "reasonZh": "brief Chinese explanation" }
  ],
  "nativeUpgrades": [
    { "phrase": "idiomatic chunk", "meaningZh": "Chinese meaning", "usageExample": "natural sentence tailored to this topic" }
  ]
}`;

  const userPrompt = `Topic: ${pack.title} (${pack.titleZh})
Target expressions: ${pack.content.expressions.map((e) => e.phrase).join(", ")}
Transcript:
${messages.map((m) => `${m.role === "assistant" ? "Partner" : "Learner"}: ${m.content}`).join("\n")}`;

  try {
    const raw = await callLlm(
      [
        { role: "system", content: system },
        { role: "user", content: userPrompt },
      ],
      { temperature: 0.4, maxTokens: 1200, jsonMode: true }
    );
    const parsed = parseJsonSafe<SpeakingFeedback>(raw);
    return {
      feedback: {
        overallScore: Number(parsed.overallScore) || 82,
        fluencyNote: parsed.fluencyNote || fallback().fluencyNote,
        strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 3) : fallback().strengths,
        corrections: Array.isArray(parsed.corrections) ? parsed.corrections.slice(0, 4) : [],
        nativeUpgrades: Array.isArray(parsed.nativeUpgrades)
          ? parsed.nativeUpgrades.slice(0, 3)
          : fallback().nativeUpgrades,
      },
      usedOfflineFallback: false,
    };
  } catch {
    return { feedback: fallback(), usedOfflineFallback: true };
  }
}

export async function evaluateMonologue(
  pack: ThemePack,
  transcript: string
): Promise<{ feedback: MonologueFeedback; usedOfflineFallback: boolean }> {
  const mono = pack.content.speaking.monologue || buildFallbackMonologue(pack);
  const wordCount = transcript.trim().split(/\s+/).filter(Boolean).length;

  const fallback = (): MonologueFeedback => ({
    score: Math.min(92, Math.max(70, 68 + Math.min(20, Math.round(wordCount / 3)))),
    summaryZh:
      wordCount >= 35
        ? `你完成了约 ${wordCount} 词的连续表达，基本把核心观点讲清楚了。可以对照下方地道升级版，重点模仿衔接词和收尾节奏。`
        : "你已经迈出连续输出的第一步！下次试着按照 PREP（结论-原因-举例-收尾）每一步各说 1–2 句，就能轻松撑满 60 秒。",
    upgradedVersion: mono.sampleAnswer || pack.content.writing.sampleNative,
    tips: [
      "开头先用一句概括结论（Bottom line / Quick update），抓住听众注意力",
      "中间用 For example / That said 自然过渡，避免过多 and / so 重复",
      "结尾给一个具体下一步或总结句，让独白听起来完整利落",
    ],
  });

  if (!isAiConfigured() || transcript.trim().length < 8) {
    return { feedback: fallback(), usedOfflineFallback: true };
  }

  const system = `You are an encouraging, sharp English speaking coach evaluating a ${pack.level} learner's 60-second structured monologue (PREP framework).
Return ONLY valid JSON:
{
  "score": 84,
  "summaryZh": "2 concise Chinese sentences commenting on structure (PREP), fluency, and naturalness",
  "upgradedVersion": "A natural, idiomatic 4-6 sentence spoken English upgrade preserving the learner's intent",
  "tips": ["3 actionable Chinese coaching tips"]
}`;

  try {
    const raw = await callLlm(
      [
        { role: "system", content: system },
        {
          role: "user",
          content: `Monologue prompt: ${mono.promptEn}\nTarget expressions: ${pack.content.expressions
            .map((e) => e.phrase)
            .join(", ")}\nLearner transcript:\n${transcript}`,
        },
      ],
      { temperature: 0.45, maxTokens: 1000, jsonMode: true }
    );
    const parsed = parseJsonSafe<MonologueFeedback>(raw);
    return {
      feedback: {
        score: Number(parsed.score) || 82,
        summaryZh: parsed.summaryZh || fallback().summaryZh,
        upgradedVersion: parsed.upgradedVersion || fallback().upgradedVersion,
        tips: Array.isArray(parsed.tips) && parsed.tips.length > 0 ? parsed.tips.slice(0, 4) : fallback().tips,
      },
      usedOfflineFallback: false,
    };
  } catch {
    return { feedback: fallback(), usedOfflineFallback: true };
  }
}

export async function critiqueWriting(
  pack: ThemePack,
  draft: string
): Promise<{ critique: WritingCritique; usedOfflineFallback: boolean }> {
  const w = pack.content.writing;
  const fallback = (): WritingCritique => ({
    score: 80,
    summaryZh:
      "你的草稿意思已经清晰传达。下面为你展示本场景的三层对照范例，可重点对比动词搭配与衔接词的差异，并将好表达一键加入 FSRS 复习。",
    correctedVersion: draft.trim() || w.sampleGood,
    nativeVersion: w.sampleNative,
    proVersion: w.samplePro,
    dimensions: {
      grammar: 82,
      naturalness: 78,
      coherence: 81,
      vocabulary: 79,
    },
    highlights: [
      {
        original: draft.split(/[.!?]/)[0]?.trim() || "Opening sentence",
        issueZh: "开篇可以直接点明核心结论或上下文，并顺手用上本节核心搭配。",
        better: w.sampleNative.split(/[.!?]/)[0]?.trim() + ".",
      },
    ],
    takeawayCards: pack.content.expressions.slice(0, 3).map((e) => ({
      front: e.phrase,
      back: e.meaningZh,
      exampleEn: e.exampleEn,
      note: e.nuanceZh,
      cardType: "writing" as const,
    })),
  });

  if (!isAiConfigured()) {
    return { critique: fallback(), usedOfflineFallback: true };
  }

  const system = `You are a sharp, supportive English writing editor for ${pack.level} professionals.
Given a writing prompt and the learner's draft, produce a 3-tier rewrite, 4-dimension subscores, and actionable feedback:
1. correctedVersion: fix grammar/spelling/punctuation while keeping the learner's exact wording & voice as close as possible.
2. nativeVersion: natural, idiomatic everyday workplace English (friendly, effortless, zero Chinglish).
3. proVersion: crisp, polished senior-level executive/technical communication.

Return ONLY valid JSON:
{
  "score": 84,
  "summaryZh": "2 concise Chinese sentences praising what works and highlighting the #1 upgrade opportunity",
  "dimensions": {
    "grammar": 86,
    "naturalness": 80,
    "coherence": 85,
    "vocabulary": 82
  },
  "correctedVersion": "...",
  "nativeVersion": "...",
  "proVersion": "...",
  "highlights": [
    { "original": "exact snippet from learner draft", "issueZh": "why it sounds slightly unnatural or has an error (Chinese)", "better": "upgraded phrasing" }
  ],
  "takeawayCards": [
    { "front": "English expression or upgraded phrase", "back": "Chinese meaning + correction takeaway", "exampleEn": "one clean example sentence", "note": "brief Chinese usage note", "cardType": "mistake" | "writing" | "expression" }
  ]
}`;

  const userPrompt = `Prompt: ${w.promptEn}
Target phrases encouraged: ${w.targetPhrases.join(", ")}
Learner draft:
${draft}`;

  try {
    const raw = await callLlm(
      [
        { role: "system", content: system },
        { role: "user", content: userPrompt },
      ],
      { temperature: 0.4, maxTokens: 1800, jsonMode: true }
    );
    const parsed = parseJsonSafe<WritingCritique>(raw);
    const dims = parsed.dimensions
      ? {
          grammar: Number(parsed.dimensions.grammar) || 82,
          naturalness: Number(parsed.dimensions.naturalness) || 80,
          coherence: Number(parsed.dimensions.coherence) || 82,
          vocabulary: Number(parsed.dimensions.vocabulary) || 80,
        }
      : fallback().dimensions;
    return {
      critique: {
        score: Number(parsed.score) || 82,
        summaryZh: parsed.summaryZh || fallback().summaryZh,
        correctedVersion: parsed.correctedVersion || draft,
        nativeVersion: parsed.nativeVersion || w.sampleNative,
        proVersion: parsed.proVersion || w.samplePro,
        dimensions: dims,
        highlights: Array.isArray(parsed.highlights) ? parsed.highlights.slice(0, 5) : [],
        takeawayCards: Array.isArray(parsed.takeawayCards)
          ? parsed.takeawayCards.slice(0, 4)
          : fallback().takeawayCards,
      },
      usedOfflineFallback: false,
    };
  } catch {
    return { critique: fallback(), usedOfflineFallback: true };
  }
}

// ── Per-Section One-Click Refresh Generators ──────────

export async function refreshListeningSection(
  pack: ThemePack,
  focusHint?: string
): Promise<PackContent["listening"]> {
  if (!isAiConfigured()) {
    throw new Error("请先在「设置」中配置 AI API Key 后再一键刷新精听内容。");
  }

  const prevSample = pack.content.listening.lines
    .slice(0, 3)
    .map((l) => l.en)
    .join(" | ");

  const system = `You are a senior English listening curriculum author for ${pack.level} learners.
Generate a FRESH, SUBSTANTIAL, realistic 10-line English dialogue (different characters, fresh angle, natural spoken rhythm with contractions and discourse markers) on the given theme.
Return ONLY valid JSON:
{
  "setting": "1-2 English sentences setting the scene vividly",
  "speakers": [
    { "name": "SpeakerA", "role": "RoleA", "voice": "en_female_anna_mars_bigtts" },
    { "name": "SpeakerB", "role": "RoleB", "voice": "en_male_adam_mars_bigtts" }
  ],
  "lines": [
    { "id": "l1", "speaker": "SpeakerA", "en": "...", "zh": "...", "pronunciationTip": "中文连读/弱读/重音提示", "keyChunk": "exact 2-4 word chunk inside en" }
  ],
  "comprehensionQuestions": [
    { "id": "q1", "question": "English question testing main idea / detail / inference / tone", "options": ["A", "B", "C"], "answerIndex": 0, "explanation": "中文解析" }
  ],
  "dictationBlanks": [
    { "id": "d1", "lineId": "l1", "before": "text before ", "targetChunk": "exact chunk from that line", "after": " text after", "hintZh": "中文释义提示" }
  ],
  "connectedSpeechNotes": [
    { "pattern": "连读/弱读现象如 gonna / t-flap / linking", "example": "exact phrase from dialogue", "tipZh": "中文发音技巧说明" }
  ]
}
Requirements:
- Exactly 10 rich dialogue lines (l1..l10), 4 comprehensionQuestions (q1..q4), 5 dictationBlanks (d1..d5), and 3 connectedSpeechNotes.
- Each dictationBlank's before + targetChunk + after MUST match its referenced lineId's en text.
- Make it completely fresh compared to the previous dialogue!`;

  const parsed = await callLlmJson<Partial<PackContent["listening"]>>(
    [
      { role: "system", content: system },
      {
        role: "user",
        content: `Theme: ${pack.title} (${pack.titleZh})\nContext: ${pack.contextNote}\nCategory: ${pack.category}, CEFR Level: ${pack.level}\n${
          focusHint ? `Special focus requested by learner: ${focusHint}\n` : ""
        }Previous dialogue excerpt to avoid repeating: ${prevSample}`,
      },
    ],
    { temperature: 0.72, maxTokens: 3200 }
  );

  return normalizeListeningSection(parsed, pack.content.listening);
}

export async function refreshReadingSection(
  pack: ThemePack,
  focusHint?: string
): Promise<ReadingContent> {
  if (!isAiConfigured()) {
    throw new Error("请先在「设置」中配置 AI API Key 后再一键刷新精读文章。");
  }

  const prevTitle = pack.content.reading?.title || "";
  const genres = ["职场邮件 / Slack 深度同步", "行业观察短评", "真实案例复盘", "实用方法论专栏", "生活文化随笔"];
  const pickedGenre = genres[Math.floor(Math.random() * genres.length)];

  const system = `You are an elite English reading editor creating an engaging, authentic ${pack.level} reading study module (250–320 English words total across 3–4 paragraphs) for Chinese professionals.
Write like The Economist / Harvard Business Review / modern workplace writing—crisp, idiomatic, insightful, zero textbook stiffness.
Return ONLY valid JSON:
{
  "title": "Compelling English article title",
  "genre": "2-6字中文体裁标签如 行业短评 / 职场备忘 / 案例复盘",
  "estimatedMin": 6,
  "paragraphs": [
    { "id": "p1", "en": "Substantial natural English paragraph (70-95 words)", "zh": "信达雅的中文逐段翻译" }
  ],
  "keyVocabulary": [
    { "term": "high-value word or phrase from passage", "phonetic": "/IPA/", "meaningZh": "语境中文义", "contextNote": "中文用法/搭配点拨" }
  ],
  "grammarBreakdowns": [
    { "id": "g1", "sentence": "Exact complex/high-value sentence copied from the passage", "structureZh": "中文长难句主干与从句结构拆解", "takeawayFormula": "Reusable English sentence formula" }
  ],
  "questions": [
    { "id": "rq1", "type": "main_idea | detail | inference | vocab", "question": "English reading comprehension question", "options": ["Option A", "Option B", "Option C", "Option D"], "answerIndex": 1, "explanation": "中文解析并指出对应段落依据" }
  ]
}
Requirements:
- 3 or 4 paragraphs (~260-320 English words total), 6 keyVocabulary items, 3 grammarBreakdowns, and MUST include 4 questions (rq1: main_idea, rq2: detail, rq3: inference, rq4: vocab).
- Every grammarBreakdown sentence MUST come verbatim from the passage.`;

  const parsed = await callLlmJson<Partial<ReadingContent>>(
    [
      { role: "system", content: system },
      {
        role: "user",
        content: `Theme: ${pack.title} (${pack.titleZh})\nContext: ${pack.contextNote}\nSuggested genre: ${pickedGenre}\nTarget CEFR Level: ${pack.level}\n${
          focusHint ? `Special focus requested by learner: ${focusHint}\n` : ""
        }${prevTitle ? `Previous article title to avoid repeating: ${prevTitle}` : ""}`,
      },
    ],
    { temperature: 0.7, maxTokens: 4000 }
  );

  return normalizeReadingSection(parsed, pack.content.reading || buildFallbackReading(pack));
}

export async function refreshExpressionsSection(
  pack: ThemePack,
  focusHint?: string
): Promise<KeyExpression[]> {
  if (!isAiConfigured()) {
    throw new Error("请先在「设置」中配置 AI API Key 后再一键刷新地道表达。");
  }

  const prevPhrases = pack.content.expressions.map((e) => e.phrase).join(", ");

  const system = `You are a native-level English phrase & collocation coach for ${pack.level} Chinese learners.
Generate 6 FRESH, high-frequency, immediately usable idiomatic expressions / sentence frames related to this theme—completely different from the previous list.
Return ONLY valid JSON:
{
  "expressions": [
    {
      "id": "e1",
      "phrase": "idiomatic phrase or chunk",
      "phonetic": "/IPA/",
      "meaningZh": "精准中文释义",
      "nuanceZh": "中文语境、语气与使用场合辨析",
      "chinglishAvoid": "避免说 '...'",
      "register": "casual | workplace | formal | universal",
      "synonyms": ["synonym 1", "synonym 2"],
      "exampleEn": "Natural English example 1",
      "exampleZh": "中文翻译 1",
      "example2En": "Contrasting natural English example 2",
      "example2Zh": "中文翻译 2",
      "shadowTarget": true
    }
  ]
}
Requirements:
- Exactly 6 rich expressions (e1..e6), zero overlap with previous phrases.`;

  const parsed = await callLlmJson<{ expressions?: KeyExpression[] }>(
    [
      { role: "system", content: system },
      {
        role: "user",
        content: `Theme: ${pack.title} (${pack.titleZh})\nContext: ${pack.contextNote}\nLevel: ${pack.level}\n${
          focusHint ? `Special focus: ${focusHint}\n` : ""
        }Avoid repeating these previous expressions: ${prevPhrases}`,
      },
    ],
    { temperature: 0.75, maxTokens: 2800 }
  );

  return normalizeExpressionsSection(parsed.expressions, pack.content.expressions);
}

export async function refreshSpeakingSection(
  pack: ThemePack,
  focusHint?: string
): Promise<PackContent["speaking"]> {
  if (!isAiConfigured()) {
    throw new Error("请先在「设置」中配置 AI API Key 后再一键刷新口语训练。");
  }

  const prevOpening = pack.content.speaking.roleplay.openingLine;

  const system = `You are a senior English speaking trainer creating a fresh, intensive speaking gym for a ${pack.level} learner.
Create a brand-new set of shadowing sentences, a fresh roleplay angle/partner, AND a 60-second structured monologue challenge (PREP framework).
Return ONLY valid JSON:
{
  "shadowPrompts": [
    { "id": "s1", "text": "Natural spoken sentence (10-18 words)", "focusNote": "中文表达亮点", "phoneticTip": "中文重音、连读、语调提示" }
  ],
  "roleplay": {
    "partnerName": "Name",
    "partnerRole": "Role",
    "userRole": "Learner role",
    "scenarioSetup": "中文场景任务说明（具体有冲突/信息差）",
    "openingLine": "Natural English opening question/remark",
    "openingZh": "开场白中文翻译",
    "targetExpressions": ["expr1", "expr2", "expr3", "expr4"],
    "suggestedTurns": 4,
    "fallbackReplies": ["reply1", "reply2", "reply3", "reply4"]
  },
  "monologue": {
    "promptTitle": "Short English challenge title",
    "promptEn": "Specific 60-second speaking prompt",
    "promptZh": "中文任务说明",
    "prepPoints": [
      { "label": "P · Point（亮明观点）", "hintEn": "Starter phrase or idea", "hintZh": "中文提示" },
      { "label": "R · Reason（解释原因）", "hintEn": "...", "hintZh": "..." },
      { "label": "E · Example（具体细节）", "hintEn": "...", "hintZh": "..." },
      { "label": "P · Point（收尾总结）", "hintEn": "...", "hintZh": "..." }
    ],
    "targetSeconds": 60,
    "sampleAnswer": "Natural 5-6 sentence spoken model answer (75-110 words)"
  }
}
Requirements:
- Exactly 5 shadowPrompts (s1..s5), 4 prepPoints, and a fresh roleplay different from previous opening.`;

  const parsed = await callLlmJson<Partial<PackContent["speaking"]>>(
    [
      { role: "system", content: system },
      {
        role: "user",
        content: `Theme: ${pack.title} (${pack.titleZh})\nContext: ${pack.contextNote}\nKey pack expressions: ${pack.content.expressions
          .map((e) => e.phrase)
          .join(", ")}\n${focusHint ? `Special focus: ${focusHint}\n` : ""}Previous roleplay opening to avoid: ${prevOpening}`,
      },
    ],
    { temperature: 0.75, maxTokens: 2800 }
  );

  return normalizeSpeakingSection(parsed, pack.content.speaking);
}

export async function refreshWritingSection(
  pack: ThemePack,
  focusHint?: string
): Promise<WritingPromptConfig> {
  if (!isAiConfigured()) {
    throw new Error("请先在「设置」中配置 AI API Key 后再一键刷新写作任务。");
  }

  const prevTitle = pack.content.writing.promptTitle;

  const system = `You are a practical English writing coach designing a fresh, rich writing workshop for a ${pack.level} learner.
Include 3 Chinglish-to-Native warm-up upgrade sentences AND a realistic writing task (80-140 words) with checklist and 3-tier sample answers.
Return ONLY valid JSON:
{
  "promptTitle": "Fresh English task title",
  "promptEn": "Detailed practical English writing prompt (what to cover, audience, tone)",
  "promptZh": "中文写作要求",
  "contextHint": "中文写作思路与避坑提示",
  "wordGoal": "80–140 words (5–8 sentences)",
  "targetPhrases": ["phrase1", "phrase2", "phrase3", "phrase4"],
  "checklist": [
    "具体可检查的写作要点 1",
    "具体可检查的写作要点 2",
    "具体可检查的写作要点 3",
    "具体可检查的写作要点 4"
  ],
  "warmupSentences": [
    {
      "id": "wu-1",
      "chinglish": "Typical stiff/Chinglish sentence learners write",
      "meaningZh": "想要表达的中文意思",
      "targetHint": "recommended idiomatic chunk",
      "nativeAnswer": "Crisp, natural native upgrade sentence",
      "explanationZh": "为什么这样改更地道（中文）"
    }
  ],
  "sampleGood": "Clear correct B1 version (5-6 sentences)",
  "sampleNative": "Natural idiomatic B2 version (5-7 sentences)",
  "samplePro": "Polished senior professional version (5-7 sentences)"
}
Requirements:
- Exactly 3 warmupSentences, 4 checklist items, 4-5 targetPhrases.
- Create a fresh angle different from the previous prompt!`;

  const parsed = await callLlmJson<Partial<WritingPromptConfig>>(
    [
      { role: "system", content: system },
      {
        role: "user",
        content: `Theme: ${pack.title} (${pack.titleZh})\nContext: ${pack.contextNote}\nKey expressions: ${pack.content.expressions
          .map((e) => e.phrase)
          .join(", ")}\n${focusHint ? `Special focus: ${focusHint}\n` : ""}Previous writing prompt title to avoid: ${prevTitle}`,
      },
    ],
    { temperature: 0.75, maxTokens: 2800 }
  );

  return normalizeWritingSection(parsed, pack.content.writing);
}

export async function refreshPackSection(
  pack: ThemePack,
  section: RefreshableSection,
  focusHint?: string
): Promise<PackContent[RefreshableSection]> {
  switch (section) {
    case "listening":
      return refreshListeningSection(pack, focusHint);
    case "reading":
      return refreshReadingSection(pack, focusHint);
    case "expressions":
      return refreshExpressionsSection(pack, focusHint);
    case "speaking":
      return refreshSpeakingSection(pack, focusHint);
    case "writing":
      return refreshWritingSection(pack, focusHint);
  }
}

// ── Full Rich Pack Generation (2-Branch Parallel for Speed & JSON Reliability) ──

export async function generateCustomPack(input: {
  topic: string;
  level: CefrLevel;
  category: PackCategory;
}): Promise<Omit<ThemePack, "id" | "slug" | "createdAt" | "isSeed" | "sortOrder">> {
  if (!isAiConfigured()) {
    throw new Error("请先在「设置」中配置 AI API Key（或检查 .env.local）后再生成按需定制主题包。");
  }

  const coreSystem = `You are an elite English curriculum author creating Part 1 (Metadata + Listening + Expressions) of a 25-minute daily immersion pack for a ${input.level} Chinese professional.
Return ONLY strictly valid JSON (use single quotes inside text strings instead of unescaped double quotes):
{
  "title": "Concise English title (4-7 words)",
  "titleZh": "精炼中文标题 (8-16字)",
  "summary": "1 English sentence explaining what the learner will master",
  "contextNote": "1-2 Chinese sentences explaining when this scenario occurs and key focus",
  "durationMin": 25,
  "listening": {
    "setting": "1-2 English sentences setting the scene",
    "speakers": [
      { "name": "Name1", "role": "Role1", "voice": "en_female_anna_mars_bigtts" },
      { "name": "Name2", "role": "Role2", "voice": "en_male_adam_mars_bigtts" }
    ],
    "lines": [
      { "id": "l1", "speaker": "Name1", "en": "...", "zh": "...", "pronunciationTip": "中文连读/重音提示", "keyChunk": "exact 2-4 word chunk inside en" }
    ],
    "comprehensionQuestions": [
      { "id": "q1", "question": "English question", "options": ["Option A", "Option B", "Option C"], "answerIndex": 0, "explanation": "中文解析" }
    ],
    "dictationBlanks": [
      { "id": "d1", "lineId": "l1", "before": "text before blank ", "targetChunk": "exact chunk from that line", "after": " text after blank", "hintZh": "中文提示" }
    ],
    "connectedSpeechNotes": [
      { "pattern": "连读/弱读规律", "example": "phrase from dialogue", "tipZh": "中文说明" }
    ]
  },
  "expressions": [
    {
      "id": "e1",
      "phrase": "idiomatic phrase",
      "phonetic": "/IPA/",
      "meaningZh": "中文释义",
      "nuanceZh": "中文语境与细微差别",
      "chinglishAvoid": "避免说 '...'",
      "register": "workplace | casual | formal | universal",
      "synonyms": ["alt1", "alt2"],
      "exampleEn": "Natural English example",
      "exampleZh": "中文翻译",
      "example2En": "Second contrasting example",
      "example2Zh": "中文翻译2",
      "shadowTarget": true
    }
  ]
}
Requirements:
- Listening: 8 natural dialogue lines (l1..l8), 3 comprehensionQuestions, 4 dictationBlanks, 2 connectedSpeechNotes.
- Expressions: 6 key idiomatic expressions (e1..e6).
- Each dictationBlank's before + targetChunk + after must accurately match its lineId's en text.`;

  const skillsSystem = `You are an elite English curriculum author creating Part 2 (Deep Reading + Speaking Gym + Writing Workshop) of a 25-minute daily immersion pack for a ${input.level} Chinese professional.
Return ONLY strictly valid JSON (use single quotes inside text strings instead of unescaped double quotes):
{
  "reading": {
    "title": "Authentic article/memo title",
    "genre": "职场邮件 / 行业短评 / 实战复盘",
    "estimatedMin": 5,
    "paragraphs": [
      { "id": "p1", "en": "70-90 word authentic English paragraph", "zh": "自然中文译文" }
    ],
    "keyVocabulary": [
      { "term": "word or chunk from passage", "phonetic": "/IPA/", "meaningZh": "中文义", "contextNote": "用法说明" }
    ],
    "grammarBreakdowns": [
      { "id": "g1", "sentence": "Exact complex sentence from passage", "structureZh": "中文结构拆解", "takeawayFormula": "Reusable formula" }
    ],
    "questions": [
      { "id": "rq1", "type": "main_idea | detail | inference | vocab", "question": "...", "options": ["A", "B", "C"], "answerIndex": 0, "explanation": "中文解析" }
    ]
  },
  "speaking": {
    "shadowPrompts": [
      { "id": "s1", "text": "1 natural sentence to shadow", "focusNote": "中文表达亮点", "phoneticTip": "中文语音语调提示" }
    ],
    "roleplay": {
      "partnerName": "Name1",
      "partnerRole": "Role1",
      "userRole": "Learner role",
      "scenarioSetup": "中文场景任务说明",
      "openingLine": "Natural English opening question from partner",
      "openingZh": "开场白中文翻译",
      "targetExpressions": ["phrase1", "phrase2", "phrase3", "phrase4"],
      "suggestedTurns": 4,
      "fallbackReplies": ["reply1", "reply2", "reply3", "reply4"]
    },
    "monologue": {
      "promptTitle": "60-Second Speaking Challenge",
      "promptEn": "Specific 60-second monologue prompt",
      "promptZh": "中文任务说明",
      "prepPoints": [
        { "label": "P · Point", "hintEn": "...", "hintZh": "..." },
        { "label": "R · Reason", "hintEn": "...", "hintZh": "..." },
        { "label": "E · Example", "hintEn": "...", "hintZh": "..." },
        { "label": "P · Point", "hintEn": "...", "hintZh": "..." }
      ],
      "targetSeconds": 60,
      "sampleAnswer": "Natural 5-sentence spoken model answer"
    }
  },
  "writing": {
    "promptTitle": "Short English task title",
    "promptEn": "Detailed practical writing prompt (80-140 words)",
    "promptZh": "中文任务要求",
    "contextHint": "中文写作小贴士",
    "wordGoal": "80–140 words (5–8 sentences)",
    "targetPhrases": ["phrase1", "phrase2", "phrase3", "phrase4"],
    "checklist": ["要点1", "要点2", "要点3", "要点4"],
    "warmupSentences": [
      { "id": "wu-1", "chinglish": "...", "meaningZh": "...", "targetHint": "...", "nativeAnswer": "...", "explanationZh": "..." }
    ],
    "sampleGood": "Clear B1 version",
    "sampleNative": "Natural idiomatic B2 version",
    "samplePro": "Crisp polished senior professional version"
  }
}
Requirements:
- Reading: 3 rich paragraphs (~220-260 words total), 5 keyVocabulary, 2 grammarBreakdowns, 3 questions.
- Speaking: 4 shadowPrompts (s1..s4), roleplay, and 60s PREP monologue.
- Writing: 3 warmupSentences, 4 checklist items, 3-tier samples.`;

  const userPrompt = `Create practical, authentic ${input.level} English content for this real-life scenario:
"${input.topic}"
Target CEFR level: ${input.level}
Category: ${input.category}`;

  type CorePart = {
    title?: string;
    titleZh?: string;
    summary?: string;
    contextNote?: string;
    durationMin?: number;
    listening?: Partial<PackContent["listening"]>;
    expressions?: KeyExpression[];
  };

  type SkillsPart = {
    reading?: Partial<ReadingContent>;
    speaking?: Partial<PackContent["speaking"]>;
    writing?: Partial<WritingPromptConfig>;
  };

  const [coreRes, skillsRes] = await Promise.allSettled([
    callLlmJson<CorePart>(
      [
        { role: "system", content: coreSystem },
        { role: "user", content: userPrompt },
      ],
      { temperature: 0.65, maxTokens: 3800, timeoutMs: 90000 }
    ),
    callLlmJson<SkillsPart>(
      [
        { role: "system", content: skillsSystem },
        { role: "user", content: userPrompt },
      ],
      { temperature: 0.65, maxTokens: 4200, timeoutMs: 90000 }
    ),
  ]);

  if (coreRes.status === "rejected" && skillsRes.status === "rejected") {
    throw coreRes.reason instanceof Error
      ? coreRes.reason
      : new Error("生成完整主题包失败，请稍后重试");
  }

  const core = coreRes.status === "fulfilled" ? coreRes.value : {};
  const skills = skillsRes.status === "fulfilled" ? skillsRes.value : {};

  const title = core.title?.trim() || input.topic.replace(/\(.*?\)/g, "").trim().slice(0, 48);
  const titleZh = core.titleZh?.trim() || input.topic.replace(/\(.*?\)/g, "").trim().slice(0, 24);
  const summary = core.summary?.trim() || `Master practical English for ${title}.`;
  const contextNote =
    core.contextNote?.trim() || `围绕「${titleZh}」展开听说读写闭环训练。`;

  const baseline = buildBaselineFallbackContent(title, titleZh);
  const normalizedListening = normalizeListeningSection(core.listening, baseline.listening);
  const normalizedExpressions = normalizeExpressionsSection(
    core.expressions,
    baseline.expressions
  );
  const normalizedSpeaking = normalizeSpeakingSection(skills.speaking, baseline.speaking);
  const normalizedWriting = normalizeWritingSection(skills.writing, baseline.writing);

  const packForReadingFallback = {
    title,
    titleZh,
    category: input.category,
    summary,
    contextNote,
    content: {
      listening: normalizedListening,
      expressions: normalizedExpressions,
      speaking: normalizedSpeaking,
      writing: normalizedWriting,
    },
  };

  const normalizedReading = normalizeReadingSection(
    skills.reading,
    buildFallbackReading(packForReadingFallback)
  );

  return {
    title,
    titleZh,
    category: input.category,
    level: input.level,
    durationMin: core.durationMin || 25,
    summary,
    contextNote,
    content: {
      listening: normalizedListening,
      reading: normalizedReading,
      expressions: normalizedExpressions,
      speaking: normalizedSpeaking,
      writing: normalizedWriting,
    },
  };
}

export async function generateFreshVocabBatch(
  excludeWords: string[],
  opts?: { count?: number; topicContext?: string; level?: CefrLevel }
): Promise<
  Array<{
    id: string;
    word: string;
    phonetic: string;
    pos: string;
    meaningZh: string;
    collocation: string;
    exampleEn: string;
    exampleZh: string;
    synonyms?: string[];
    usageTip?: string;
    wordFamily?: string;
  }>
> {
  if (!isAiConfigured()) {
    throw new Error("AI_NOT_CONFIGURED");
  }

  const count = Math.max(8, Math.min(15, opts?.count ?? 12));
  const level = opts?.level || "B2";

  const system = `You are a practical English vocabulary coach for ${level} professionals rebuilding everyday & workplace fluency.
Generate ${count} genuinely high-frequency, immediately usable English words (avoid obscure GRE words; choose high-leverage speaking, reading & writing power words).
Return ONLY valid JSON:
{
  "words": [
    {
      "word": "single lowercase English word (no spaces)",
      "phonetic": "/IPA/",
      "pos": "v. / adj. / n. / adv.",
      "meaningZh": "简洁准确的中文高频义",
      "collocation": "1-2 super common natural collocations",
      "synonyms": ["natural synonym 1", "synonym 2"],
      "wordFamily": "e.g. clarify (v.) / clarification (n.) / clarity (n.)",
      "usageTip": "一句简短中文语境或易错点提示",
      "exampleEn": "Short, natural modern sentence containing the exact word",
      "exampleZh": "地道中文翻译"
    }
  ]
}`;

  const topicPart = opts?.topicContext
    ? `\nAnchor at least half of these words to today's theme: "${opts.topicContext}".`
    : "";

  const userPrompt = `Generate ${count} fresh high-frequency ${level} words.${topicPart}\nDo NOT repeat any of these already-seen words: ${excludeWords
    .slice(0, 100)
    .join(", ")}`;

  const parsed = await callLlmJson<{
    words?: Array<{
      word: string;
      phonetic: string;
      pos: string;
      meaningZh: string;
      collocation: string;
      synonyms?: string[];
      wordFamily?: string;
      usageTip?: string;
      exampleEn: string;
      exampleZh: string;
    }>;
  }>(
    [
      { role: "system", content: system },
      { role: "user", content: userPrompt },
    ],
    { temperature: 0.75, maxTokens: 2800 }
  );

  const list = Array.isArray(parsed.words)
    ? parsed.words
        .filter((w) => w && typeof w.word === "string" && w.word.trim().length > 0 && w.meaningZh)
        .slice(0, count)
    : [];
  if (list.length < 5) throw new Error("AI returned too few words");

  return list.map((w, idx) => ({
    id: `ai-v-${Date.now()}-${idx}`,
    word: String(w.word || "").trim(),
    phonetic: String(w.phonetic || "").trim(),
    pos: String(w.pos || "").trim(),
    meaningZh: String(w.meaningZh || "").trim(),
    collocation: String(w.collocation || "").trim(),
    synonyms: Array.isArray(w.synonyms)
      ? w.synonyms.map((s) => String(s).trim()).filter(Boolean).slice(0, 3)
      : undefined,
    wordFamily: w.wordFamily ? String(w.wordFamily).trim() : undefined,
    usageTip: w.usageTip ? String(w.usageTip).trim() : undefined,
    exampleEn: String(w.exampleEn || "").trim(),
    exampleZh: String(w.exampleZh || "").trim(),
  }));
}

export async function generateSpeakingHints(
  pack: ThemePack,
  messages: RoleplayMessage[]
): Promise<Array<{ en: string; zh: string; tone: string }>> {
  const rp = pack.content.speaking.roleplay;
  const fallback = [
    {
      en: `Sure! To give you a quick update, ${rp.targetExpressions[0] || "things are moving smoothly"}.`,
      zh: "没问题！快速同步一下情况，目前整体都在顺利推进。",
      tone: "自然直接",
    },
    {
      en: `Actually, I'd love to check one quick detail with you before we finalize.`,
      zh: "其实在敲定之前，我想顺便和你确认一个小细节。",
      tone: "委婉礼貌",
    },
  ];

  if (!isAiConfigured()) return fallback;

  const lastPartner = [...messages].reverse().find((m) => m.role === "assistant")?.content || rp.openingLine;
  const system = `You are a live English speaking coach helping a ${pack.level} learner who froze during a roleplay conversation.
Suggest 2 concise, super natural 1-sentence replies the learner could say RIGHT NOW to answer the partner cleanly.
Return ONLY valid JSON:
{
  "hints": [
    { "en": "Natural spoken English reply", "zh": "中文意思", "tone": "2-4字中文风格标签如 轻松自然 / 稳重专业" }
  ]
}`;

  try {
    const raw = await callLlm(
      [
        { role: "system", content: system },
        {
          role: "user",
          content: `Scenario: ${rp.scenarioSetup}\nPartner just said: "${lastPartner}"\nTarget expressions: ${rp.targetExpressions.join(", ")}`,
        },
      ],
      { temperature: 0.7, maxTokens: 400, jsonMode: true }
    );
    const parsed = parseJsonSafe<{ hints?: Array<{ en: string; zh: string; tone: string }> }>(raw);
    return Array.isArray(parsed.hints) && parsed.hints.length > 0
      ? parsed.hints.slice(0, 2)
      : fallback;
  } catch {
    return fallback;
  }
}
