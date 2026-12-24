import { getAppSettings } from "./db";
import type {
  CefrLevel,
  PackCategory,
  RoleplayMessage,
  SpeakingFeedback,
  ThemePack,
  WritingCritique,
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

function parseJsonSafe<T>(raw: string): T {
  const cleaned = stripCodeFences(raw);
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Attempt extracting the first JSON object/array block
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new Error("Invalid JSON returned by AI");
  }
}

export function isAiConfigured(): boolean {
  const s = getAppSettings(false);
  if (s.aiProvider === "gemini") {
    return Boolean(s.geminiApiKey);
  }
  return Boolean(s.apiKey && s.apiUrl && s.modelName);
}

export async function callLlm(
  messages: ChatMessage[],
  opts?: { temperature?: number; maxTokens?: number; jsonMode?: boolean }
): Promise<string> {
  const s = getAppSettings(false);
  const temperature = opts?.temperature ?? 0.6;
  const maxTokens = opts?.maxTokens ?? 2400;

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
      signal: AbortSignal.timeout(45000),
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

  if (!s.apiKey || !s.apiUrl || !s.modelName) {
    throw new Error("AI_NOT_CONFIGURED");
  }

  const endpoint = `${s.apiUrl.replace(/\/+$/, "")}/chat/completions`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${s.apiKey}`,
    },
    body: JSON.stringify({
      model: s.modelName,
      messages,
      temperature,
      max_tokens: maxTokens,
    }),
    signal: AbortSignal.timeout(45000),
  });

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

  const system = `You are ${rp.partnerName}, a ${rp.partnerRole} practicing spoken English with a B1-B2 learner (${rp.userRole}).
Scenario: ${rp.scenarioSetup}
Target expressions the learner is practicing: ${rp.targetExpressions.join(", ")}.

Respond naturally as ${rp.partnerName} in 1-2 concise, authentic spoken English sentences (no robotic textbook phrasing). Keep the conversation moving toward a natural wrap-up around turn ${rp.suggestedTurns}.
Return ONLY valid JSON with fields:
{
  "reply": "Your natural spoken reply in English (1-2 sentences)",
  "zhHint": "Natural Chinese translation of your reply",
  "quickTip": "One brief, encouraging Chinese coaching tip (under 30 chars) on their last sentence or a target expression they can try next"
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
    nativeUpgrades: pack.content.expressions.slice(0, 2).map((e) => ({
      phrase: e.phrase,
      meaningZh: e.meaningZh,
      usageExample: e.exampleEn,
    })),
  });

  if (!isAiConfigured() || userUtterances.length === 0) {
    return { feedback: fallback(), usedOfflineFallback: true };
  }

  const system = `You are a senior English speaking coach for B1-B2 professionals rebuilding fluency.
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
    highlights: [
      {
        original: draft.split(/[.!?]/)[0]?.trim() || "Opening sentence",
        issueZh: "开篇可以直接点明核心结论或上下文，并顺手用上本节核心搭配。",
        better: w.sampleNative.split(/[.!?]/)[0]?.trim() + ".",
      },
    ],
    takeawayCards: pack.content.expressions.slice(0, 2).map((e) => ({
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

  const system = `You are a sharp, supportive English writing editor for B1-B2 professionals.
Given a writing prompt and the learner's 3-5 sentence draft, produce a 3-tier rewrite and actionable feedback:
1. correctedVersion: fix grammar/spelling/punctuation while keeping the learner's exact wording & voice as close as possible.
2. nativeVersion: natural, idiomatic everyday workplace English (friendly, effortless, zero Chinglish).
3. proVersion: crisp, polished senior-level executive/technical communication.

Return ONLY valid JSON:
{
  "score": 84,
  "summaryZh": "2 concise Chinese sentences praising what works and highlighting the #1 upgrade opportunity",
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
      { temperature: 0.4, maxTokens: 1600, jsonMode: true }
    );
    const parsed = parseJsonSafe<WritingCritique>(raw);
    return {
      critique: {
        score: Number(parsed.score) || 82,
        summaryZh: parsed.summaryZh || fallback().summaryZh,
        correctedVersion: parsed.correctedVersion || draft,
        nativeVersion: parsed.nativeVersion || w.sampleNative,
        proVersion: parsed.proVersion || w.samplePro,
        highlights: Array.isArray(parsed.highlights) ? parsed.highlights.slice(0, 4) : [],
        takeawayCards: Array.isArray(parsed.takeawayCards)
          ? parsed.takeawayCards.slice(0, 3)
          : fallback().takeawayCards,
      },
      usedOfflineFallback: false,
    };
  } catch {
    return { critique: fallback(), usedOfflineFallback: true };
  }
}

export async function generateCustomPack(input: {
  topic: string;
  level: CefrLevel;
  category: PackCategory;
}): Promise<Omit<ThemePack, "id" | "slug" | "createdAt" | "isSeed" | "sortOrder">> {
  if (!isAiConfigured()) {
    throw new Error("请先在「设置」中配置 AI API Key（或检查 .env.local）后再生成按需定制主题包。");
  }

  const system = `You are an elite curriculum designer creating a realistic 18-minute daily English immersion pack for a B1-B2 Chinese professional rebuilding spoken and written fluency.
Create rich, natural, non-textbook English tailored to the user's requested real-world scenario.
Return ONLY valid JSON matching this exact schema (no markdown fences):
{
  "title": "Concise English title (4-7 words)",
  "titleZh": "精炼中文标题 (8-16字)",
  "summary": "1 English sentence explaining what the learner will master",
  "contextNote": "1-2 Chinese sentences explaining when this scenario occurs and key focus",
  "durationMin": 18,
  "content": {
    "listening": {
      "setting": "1 English sentence setting the scene",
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
        "exampleEn": "Natural English example",
        "exampleZh": "中文翻译",
        "shadowTarget": true
      }
    ],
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
        "targetExpressions": ["phrase1", "phrase2", "phrase3"],
        "suggestedTurns": 4,
        "fallbackReplies": ["reply1", "reply2", "reply3"]
      }
    },
    "writing": {
      "promptTitle": "Short English task title",
      "promptEn": "3-5 sentence practical writing instruction",
      "promptZh": "中文任务要求",
      "contextHint": "中文写作小贴士",
      "targetPhrases": ["phrase1", "phrase2", "phrase3"],
      "sampleGood": "Basic correct B1 version",
      "sampleNative": "Natural idiomatic B2 version",
      "samplePro": "Crisp polished senior professional version"
    }
  }
}
Requirements:
- Exactly 6 dialogue lines (l1..l6), 2 comprehension questions (q1..q2), 3 dictation blanks (d1..d3), 4 key expressions (e1..e4), and 3 shadow prompts (s1..s3).
- Each dictationBlank's before + targetChunk + after must accurately match its lineId's en text!`;

  const userPrompt = `Create a custom daily English pack for this real-life need:
"${input.topic}"
Target CEFR level: ${input.level}
Category: ${input.category}`;

  const raw = await callLlm(
    [
      { role: "system", content: system },
      { role: "user", content: userPrompt },
    ],
    { temperature: 0.65, maxTokens: 3200, jsonMode: true }
  );

  const parsed = parseJsonSafe<{
    title: string;
    titleZh: string;
    summary: string;
    contextNote: string;
    durationMin?: number;
    content: ThemePack["content"];
  }>(raw);

  return {
    title: parsed.title,
    titleZh: parsed.titleZh,
    category: input.category,
    level: input.level,
    durationMin: parsed.durationMin || 18,
    summary: parsed.summary,
    contextNote: parsed.contextNote,
    content: parsed.content,
  };
}

export async function generateFreshVocabBatch(excludeWords: string[]): Promise<
  Array<{
    id: string;
    word: string;
    phonetic: string;
    pos: string;
    meaningZh: string;
    collocation: string;
    exampleEn: string;
    exampleZh: string;
  }>
> {
  if (!isAiConfigured()) {
    throw new Error("AI_NOT_CONFIGURED");
  }

  const system = `You are a practical English vocabulary coach for B1-B2 professionals rebuilding everyday & workplace fluency.
Generate 10 genuinely high-frequency, immediately usable English words (avoid rare GRE words; pick everyday speaking & writing power words like "clarify", "flexible", "straightforward", "compromise", "handle", "reliable").
Return ONLY valid JSON:
{
  "words": [
    {
      "word": "single lowercase English word (no spaces)",
      "phonetic": "/IPA/",
      "pos": "v. / adj. / n. / adv.",
      "meaningZh": "简洁准确的中文高频义",
      "collocation": "1-2 super common natural collocations",
      "exampleEn": "Short, natural modern sentence containing the exact word",
      "exampleZh": "地道中文翻译"
    }
  ]
}`;

  const userPrompt = `Generate 10 fresh high-frequency B1-B2 words. Do NOT repeat any of these already-seen words: ${excludeWords
    .slice(0, 80)
    .join(", ")}`;

  const raw = await callLlm(
    [
      { role: "system", content: system },
      { role: "user", content: userPrompt },
    ],
    { temperature: 0.75, maxTokens: 2000, jsonMode: true }
  );

  const parsed = parseJsonSafe<{
    words?: Array<{
      word: string;
      phonetic: string;
      pos: string;
      meaningZh: string;
      collocation: string;
      exampleEn: string;
      exampleZh: string;
    }>;
  }>(raw);

  const list = Array.isArray(parsed.words) ? parsed.words.slice(0, 10) : [];
  if (list.length < 5) throw new Error("AI returned too few words");

  return list.map((w, idx) => ({
    id: `ai-v-${Date.now()}-${idx}`,
    word: String(w.word || "").trim(),
    phonetic: String(w.phonetic || "").trim(),
    pos: String(w.pos || "").trim(),
    meaningZh: String(w.meaningZh || "").trim(),
    collocation: String(w.collocation || "").trim(),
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
  const system = `You are a live English speaking coach helping a B1-B2 learner who froze during a roleplay conversation.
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
