"use client";

const blobUrlCache = new Map<string, string>();
let activeAudio: HTMLAudioElement | null = null;
let stopSequenceFlag = false;

export function stopAllAudio() {
  stopSequenceFlag = true;
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function speakWithBrowser(text: string, rate = 1.0): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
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
    utter.onend = () => resolve();
    utter.onerror = () => resolve();
    window.speechSynthesis.speak(utter);
  });
}

export async function playSpeech(opts: {
  text: string;
  voice?: string;
  rate?: number;
}): Promise<"server" | "browser"> {
  stopAllAudio();
  stopSequenceFlag = false;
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
      const ct = res.headers.get("content-type") || "";
      if (res.ok && ct.includes("audio/")) {
        const blob = await res.blob();
        url = URL.createObjectURL(blob);
        blobUrlCache.set(cacheKey, url);
      }
    }

    if (url) {
      await new Promise<void>((resolve) => {
        const audio = new Audio(url);
        audio.playbackRate = rate;
        activeAudio = audio;
        audio.onended = () => {
          if (activeAudio === audio) activeAudio = null;
          resolve();
        };
        audio.onerror = () => {
          if (activeAudio === audio) activeAudio = null;
          resolve();
        };
        audio.play().catch(() => resolve());
      });
      return "server";
    }
  } catch {
    // fall back to browser speech synthesis
  }

  await speakWithBrowser(opts.text, rate);
  return "browser";
}

export async function playDialogueSequence(
  lines: Array<{ id: string; text: string; voice?: string }>,
  rate: number,
  onLineStart: (id: string | null) => void
) {
  stopAllAudio();
  stopSequenceFlag = false;
  for (const item of lines) {
    if (stopSequenceFlag) break;
    onLineStart(item.id);
    await playSpeech({ text: item.text, voice: item.voice, rate });
    if (stopSequenceFlag) break;
    await new Promise((r) => setTimeout(r, 260));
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
}): { start: () => void; stop: () => void } | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition || w.webkitSpeechRecognition) as
    | (new () => SpeechRecognitionLike)
    | undefined;
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = "en-US";
  rec.continuous = false;
  rec.interimResults = true;

  rec.onresult = (event) => {
    let text = "";
    let isFinal = false;
    for (let i = 0; i < event.results.length; i++) {
      text += event.results[i][0].transcript;
      if (event.results[i].isFinal) isFinal = true;
    }
    callbacks.onTranscript(text.trim(), isFinal);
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
