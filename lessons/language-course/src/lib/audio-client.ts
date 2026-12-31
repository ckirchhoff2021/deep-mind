"use client";

const blobUrlCache = new Map<string, string>();
let activeAudio: HTMLAudioElement | null = null;
let activeAudioFinish: (() => void) | null = null;
let playbackToken = 0;

export function stopAllAudio() {
  playbackToken += 1;
  if (activeAudio) {
    const prev = activeAudio;
    activeAudio = null;
    try {
      prev.pause();
    } catch {
      // ignore media state errors during teardown
    }
    try {
      prev.currentTime = 0;
    } catch {
      // ignore InvalidStateError before metadata loads
    }
  }
  if (activeAudioFinish) {
    const fn = activeAudioFinish;
    activeAudioFinish = null;
    fn();
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function speakWithBrowser(text: string, rate = 1.0, token: number): Promise<void> {
  return new Promise((resolve) => {
    if (
      token !== playbackToken ||
      typeof window === "undefined" ||
      !("speechSynthesis" in window)
    ) {
      resolve();
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-US";
    utter.rate = Math.min(1.5, Math.max(0.6, rate));
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find((v) => /Samantha|Alex|Google US English|Ava|Allison/i.test(v.name)) ||
      voices.find((v) => v.lang.startsWith("en-US")) ||
      voices.find((v) => v.lang.startsWith("en"));
    if (preferred) utter.voice = preferred;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (activeAudioFinish === finish) activeAudioFinish = null;
      resolve();
    };
    activeAudioFinish = finish;
    utter.onend = finish;
    utter.onerror = finish;
    window.speechSynthesis.speak(utter);
  });
}

async function playSingleWithToken(
  opts: { text: string; voice?: string; rate?: number },
  token: number
): Promise<"server" | "browser"> {
  if (token !== playbackToken) return "server";
  const rate = opts.rate ?? 1.0;
  const cacheKey = `${opts.voice || "default"}|${opts.text}`;

  try {
    let url = blobUrlCache.get(cacheKey);
    if (!url) {
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: opts.text,
          voice: opts.voice,
          speed: 1.0, // synthesize at 1.0x and control speed smoothly client-side
        }),
      });
      if (token !== playbackToken) return "server";
      const ct = res.headers.get("content-type") || "";
      if (res.ok && ct.includes("audio/")) {
        const blob = await res.blob();
        if (token !== playbackToken) return "server";
        url = URL.createObjectURL(blob);
        blobUrlCache.set(cacheKey, url);
      }
    }

    if (token !== playbackToken) return "server";

    if (url) {
      await new Promise<void>((resolve) => {
        if (token !== playbackToken) {
          resolve();
          return;
        }
        const audio = new Audio(url);
        audio.playbackRate = rate;
        activeAudio = audio;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (activeAudio === audio) activeAudio = null;
          if (activeAudioFinish === finish) activeAudioFinish = null;
          resolve();
        };
        activeAudioFinish = finish;
        audio.onended = finish;
        audio.onerror = finish;
        try {
          const playPromise = audio.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(finish);
          }
        } catch {
          finish();
        }
      });
      return "server";
    }
  } catch {
    // fall back to browser speech synthesis
  }

  if (token !== playbackToken) return "browser";
  await speakWithBrowser(opts.text, rate, token);
  return "browser";
}

export async function playSpeech(opts: {
  text: string;
  voice?: string;
  rate?: number;
}): Promise<"server" | "browser"> {
  stopAllAudio();
  const token = playbackToken;
  return playSingleWithToken(opts, token);
}

export function playAudioUrl(url: string): Promise<void> {
  stopAllAudio();
  const token = playbackToken;
  return new Promise<void>((resolve) => {
    if (!url || token !== playbackToken || typeof Audio === "undefined") {
      resolve();
      return;
    }
    const audio = new Audio(url);
    activeAudio = audio;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (activeAudio === audio) activeAudio = null;
      if (activeAudioFinish === finish) activeAudioFinish = null;
      resolve();
    };
    activeAudioFinish = finish;
    audio.onended = finish;
    audio.onerror = finish;
    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(finish);
      }
    } catch {
      finish();
    }
  });
}

export async function playDialogueSequence(
  lines: Array<{ id: string; text: string; voice?: string }>,
  rate: number,
  onLineStart: (id: string | null) => void
) {
  stopAllAudio();
  const token = playbackToken;
  for (const item of lines) {
    if (token !== playbackToken) break;
    onLineStart(item.id);
    await playSingleWithToken({ text: item.text, voice: item.voice, rate }, token);
    if (token !== playbackToken) break;
    await new Promise<void>((r) => {
      const timer = setTimeout(r, 260);
      const prevFinish = activeAudioFinish;
      activeAudioFinish = () => {
        clearTimeout(timer);
        if (prevFinish) prevFinish();
        r();
      };
    });
  }
  onLineStart(null);
}

// ── Speech Recognition (Browser Web Speech API) ───────

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<{ 0: { transcript: string }; isFinal?: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function createRecognizer(callbacks: {
  onTranscript: (text: string, isFinal: boolean) => void;
  onEnd: () => void;
  onError: (msg: string) => void;
  continuous?: boolean;
}): { start: () => void; stop: () => void } | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition || w.webkitSpeechRecognition) as
    | (new () => SpeechRecognitionLike)
    | undefined;
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = "en-US";
  rec.continuous = Boolean(callbacks.continuous);
  rec.interimResults = true;

  rec.onresult = (event) => {
    const parts: string[] = [];
    let isFinal = false;
    for (let i = 0; i < event.results.length; i++) {
      const piece = event.results[i][0].transcript.trim();
      if (piece) parts.push(piece);
      if (event.results[i].isFinal) isFinal = true;
    }
    callbacks.onTranscript(parts.join(" ").replace(/\s+/g, " ").trim(), isFinal);
  };

  rec.onerror = (e) => {
    if (e.error === "no-speech") {
      callbacks.onError("没有检测到人声，可以靠近麦克风再试一次，或直接输入文本。");
    } else if (e.error === "not-allowed") {
      callbacks.onError("浏览器未授予麦克风权限，请在地址栏允许麦克风访问或改用打字输入。");
    } else {
      callbacks.onError(`语音识别中断（${e.error}），可重试或改用打字。`);
    }
  };

  rec.onend = () => callbacks.onEnd();

  return {
    start: () => rec.start(),
    stop: () => rec.stop(),
  };
}

// ── Word-level Shadowing Comparison ───────────────────

function normalizeWord(w: string): string {
  return w.toLowerCase().replace(/[^a-z0-9']/g, "");
}

export function evaluateShadowTranscript(
  target: string,
  spoken: string
): {
  score: number;
  tokens: Array<{ word: string; matched: boolean }>;
} {
  const targetRaw = target.split(/\s+/).filter(Boolean);
  const spokenSet = new Set(
    spoken
      .split(/\s+/)
      .map(normalizeWord)
      .filter(Boolean)
  );

  let hits = 0;
  const tokens = targetRaw.map((w) => {
    const norm = normalizeWord(w);
    const matched = !norm || spokenSet.has(norm);
    if (matched) hits += 1;
    return { word: w, matched };
  });

  const score = targetRaw.length ? Math.round((hits / targetRaw.length) * 100) : 0;
  return { score, tokens };
}

const STOPWORDS = new Set([
  "a", "an", "the", "to", "in", "on", "at", "of", "for", "up", "out", "it",
  "be", "is", "are", "was", "were", "with", "by", "from", "into", "over", "about",
]);

/**
 * Checks whether a learner's English text actually uses a target phrase/idiom
 * (avoids false positives like matching "on" inside "Monday" for "on the same page").
 */
export function isTargetPhraseUsed(text: string, phrase: string): boolean {
  const normText = text.toLowerCase().replace(/[^a-z0-9'\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!normText) return false;
  const cleanedPhrase = phrase
    .toLowerCase()
    .replace(/\[.*?\]/g, " ")
    .replace(/\.\.\./g, " ")
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleanedPhrase) return false;

  // Direct phrase match with word boundaries
  const escapedFull = cleanedPhrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`\\b${escapedFull}\\b`).test(normText)) {
    return true;
  }

  // Match significant content words (supports verb/noun inflections like "aligned" / "locking")
  const tokens = cleanedPhrase.split(" ").filter(Boolean);
  const contentWords = tokens.filter((w) => !STOPWORDS.has(w) && w.length >= 3);
  const wordsToCheck = contentWords.length > 0 ? contentWords : tokens;
  const textWords = normText.split(" ");

  const wordMatches = (target: string) => {
    const stem =
      target.length >= 5 && (target.endsWith("e") || target.endsWith("y"))
        ? target.slice(0, -1)
        : target;
    return textWords.some((tw) => tw === target || (stem.length >= 4 && tw.startsWith(stem)));
  };

  const matchedCount = wordsToCheck.filter(wordMatches).length;
  if (wordsToCheck.length <= 2) {
    return matchedCount === wordsToCheck.length;
  }
  return matchedCount >= Math.ceil(wordsToCheck.length * 0.7);
}
