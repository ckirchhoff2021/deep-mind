"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  Eye,
  Keyboard,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  Sparkles,
  Volume2,
} from "lucide-react";
import {
  createRecognizer,
  isSpeechRecognitionSupported,
  playSpeech,
} from "@/lib/audio-client";
import type { DailyVocabSession, DailyVocabWordState } from "@/lib/types";

interface Props {
  session: DailyVocabSession;
  savedFronts: Set<string>;
  onUpdateSession: (words: DailyVocabWordState[]) => Promise<void>;
  onRefreshBatch: () => Promise<void>;
  onSaveCard: (card: {
    front: string;
    back: string;
    exampleEn: string;
    exampleZh: string;
    note: string;
    cardType: "vocab";
  }) => Promise<void>;
  onNextStep: () => void;
}

function maskWordInSentence(sentence: string, word: string): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\b${escaped}[a-z]*\\b`, "gi");
  return sentence.replace(re, "______");
}

export function VocabStep({
  session,
  savedFronts,
  onUpdateSession,
  onRefreshBatch,
  onSaveCard,
  onNextStep,
}: Props) {
  const [mode, setMode] = useState<"read" | "spell">("read");
  const [words, setWords] = useState<DailyVocabWordState[]>(session.words);
  const [refreshing, setRefreshing] = useState(false);

  // Read & pronounce mic state
  const [speakingWordId, setSpeakingWordId] = useState<string | null>(null);
  const [spokenResult, setSpokenResult] = useState<Record<string, { text: string; ok: boolean }>>({});
  const [speechSupported, setSpeechSupported] = useState(false);
  const recRef = useRef<{ start: () => void; stop: () => void } | null>(null);

  // Spell drill state
  const [spellIdx, setSpellIdx] = useState(0);
  const [spellInput, setSpellInput] = useState("");
  const [showHint, setShowHint] = useState(false);
  const [spellFeedback, setSpellFeedback] = useState<"idle" | "correct" | "wrong">("idle");
  const spellInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSpeechSupported(isSpeechRecognitionSupported());
  }, []);

  useEffect(() => {
    setWords(session.words);
    const firstUndone = session.words.findIndex((w) => !w.spellDone);
    setSpellIdx(firstUndone >= 0 ? firstUndone : 0);
  }, [session.words]);

  const currentSpellWord = words[spellIdx];
  const spellDoneCount = words.filter((w) => w.spellDone).length;
  const readDoneCount = words.filter((w) => w.readDone).length;

  const persist = async (next: DailyVocabWordState[]) => {
    setWords(next);
    await onUpdateSession(next);
  };

  const handleListenWord = async (w: DailyVocabWordState, includeExample = false) => {
    await playSpeech({
      text: includeExample ? w.exampleEn : w.word,
      rate: includeExample ? 0.96 : 0.92,
    });
    if (!w.readDone) {
      const next = words.map((item) =>
        item.wordId === w.wordId ? { ...item, readDone: true } : item
      );
      void persist(next);
    }
  };

  const handleTogglePronounce = (w: DailyVocabWordState) => {
    if (speakingWordId === w.wordId) {
      recRef.current?.stop();
      setSpeakingWordId(null);
      return;
    }
    recRef.current?.stop();
    let captured = "";
    const rec = createRecognizer({
      onTranscript: (t) => {
        captured = t;
      },
      onError: () => setSpeakingWordId(null),
      onEnd: () => {
        setSpeakingWordId(null);
        if (captured.trim()) {
          const ok = captured.toLowerCase().includes(w.word.toLowerCase());
          setSpokenResult((prev) => ({ ...prev, [w.wordId]: { text: captured, ok } }));
          if (ok && !w.readDone) {
            const next = words.map((item) =>
              item.wordId === w.wordId ? { ...item, readDone: true } : item
            );
            void persist(next);
          }
        }
      },
    });
    if (!rec) return;
    recRef.current = rec;
    setSpeakingWordId(w.wordId);
    rec.start();
  };

  const handleCheckSpell = async () => {
    if (!currentSpellWord) return;
    const guess = spellInput.trim().toLowerCase();
    const target = currentSpellWord.word.trim().toLowerCase();
    if (!guess) return;

    if (guess === target) {
      setSpellFeedback("correct");
      const next = words.map((w, idx) =>
        idx === spellIdx
          ? { ...w, spellDone: true, readDone: true, spellAttempts: w.spellAttempts + 1 }
          : w
      );
      await persist(next);
      setTimeout(() => {
        const nextUndone = next.findIndex((w, i) => i > spellIdx && !w.spellDone);
        const fallbackUndone = next.findIndex((w) => !w.spellDone);
        const targetIdx = nextUndone >= 0 ? nextUndone : fallbackUndone;
        if (targetIdx >= 0) {
          setSpellIdx(targetIdx);
          setSpellInput("");
          setShowHint(false);
          setSpellFeedback("idle");
          void playSpeech({ text: next[targetIdx].word, rate: 0.92 });
          spellInputRef.current?.focus();
        }
      }, 650);
    } else {
      setSpellFeedback("wrong");
      const next = words.map((w, idx) =>
        idx === spellIdx
          ? { ...w, missed: true, spellAttempts: w.spellAttempts + 1 }
          : w
      );
      await persist(next);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await onRefreshBatch();
    setSpellInput("");
    setShowHint(false);
    setSpellFeedback("idle");
    setRefreshing(false);
  };

  const hintPattern = (word: string) => {
    if (word.length <= 2) return word;
    return `${word[0]}${" _ ".repeat(word.length - 2)}${word[word.length - 1]} (${word.length} 字母)`;
  };

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="paper-card p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
              <Sparkles className="h-4 w-4" />
              <span>Daily 10 High-Frequency Words · 每日 10 词读写拼练</span>
            </div>
            <p className="mt-1.5 text-sm text-[var(--text-muted)]">
              精选职场与日常最高频实用词：先听读记搭配，再听音亲手拼写；拼错的词会自动送入 FSRS 复习库。
            </p>
          </div>

          <button
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="btn-secondary inline-flex shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium sm:self-center"
          >
            {refreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-[var(--accent)]" />
            )}
            {refreshing ? "AI 换词中..." : "AI 换一组新词"}
          </button>
        </div>

        {/* 2-Phase Sub Tabs */}
        <div className="mt-5 grid grid-cols-2 gap-2 rounded-xl bg-[var(--bg-subtle)] p-1">
          <button
            onClick={() => setMode("read")}
            className={`rounded-lg px-3 py-2 text-left transition ${
              mode === "read"
                ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            }`}
          >
            <div className="text-xs font-semibold sm:text-sm">
              1. 认读与发音 ({readDoneCount}/{words.length})
            </div>
            <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
              听音标、看高频搭配、开口读词
            </div>
          </button>
          <button
            onClick={() => {
              setMode("spell");
              if (currentSpellWord) {
                void playSpeech({ text: currentSpellWord.word, rate: 0.92 });
              }
            }}
            className={`rounded-lg px-3 py-2 text-left transition ${
              mode === "spell"
                ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            }`}
          >
            <div className="text-xs font-semibold sm:text-sm">
              2. 听音拼写实战 ({spellDoneCount}/{words.length})
            </div>
            <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
              遮词听写 + 语境填空，彻底治提笔忘字
            </div>
          </button>
        </div>
      </div>

      {/* Mode 1: Read & Listen */}
      {mode === "read" && (
        <div className="space-y-4">
          <div className="grid gap-3.5 sm:grid-cols-2">
            {words.map((w, idx) => {
              const saved = savedFronts.has(w.word.toLowerCase());
              const recState = spokenResult[w.wordId];
              const isRecording = speakingWordId === w.wordId;

              return (
                <article
                  key={w.wordId}
                  className={`paper-card flex flex-col justify-between p-5 transition ${
                    w.spellDone ? "border-[var(--accent)]/40" : ""
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono-soft text-[11px] text-[var(--text-faint)]">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <h3 className="font-editorial text-xl font-bold text-[var(--text-ink)]">
                            {w.word}
                          </h3>
                          <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                            {w.pos}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <span className="font-mono-soft text-xs text-[var(--text-faint)]">
                            {w.phonetic}
                          </span>
                          <span className="text-sm font-medium text-[var(--accent)]">
                            {w.meaningZh}
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          onClick={() => void handleListenWord(w, false)}
                          className="btn-secondary flex h-8 w-8 items-center justify-center rounded-full"
                          title="听单词发音"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                        {speechSupported && (
                          <button
                            onClick={() => handleTogglePronounce(w)}
                            className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                              isRecording
                                ? "bg-[var(--danger)] text-white animate-pulse"
                                : "btn-secondary"
                            }`}
                            title="开口读这个词"
                          >
                            {isRecording ? (
                              <MicOff className="h-3.5 w-3.5" />
                            ) : (
                              <Mic className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {recState && (
                      <div
                        className={`mt-2 rounded-lg px-2.5 py-1 text-xs ${
                          recState.ok
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "bg-[var(--amber-soft)] text-[var(--amber)]"
                        }`}
                      >
                        {recState.ok
                          ? `✓ 发音清晰识别：“${recState.text}”`
                          : `识别为 “${recState.text}”，可听原声再试一次`}
                      </div>
                    )}

                    <p className="mt-2.5 text-xs text-[var(--text-muted)]">
                      高频搭配：<span className="font-editorial font-medium text-[var(--text-ink)]">{w.collocation}</span>
                    </p>

                    <div className="mt-2.5 rounded-xl bg-[var(--bg-subtle)]/80 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-editorial text-xs leading-relaxed text-[var(--text-ink)] sm:text-[13px]">
                          {w.exampleEn}
                        </p>
                        <button
                          onClick={() => void handleListenWord(w, true)}
                          className="shrink-0 text-[var(--text-muted)] hover:text-[var(--accent)]"
                          title="听例句"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--text-muted)]">{w.exampleZh}</p>
                    </div>
                  </div>

                  <div className="mt-3.5 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2.5 text-[11px]">
                    <span className={w.spellDone ? "font-medium text-[var(--accent)]" : "text-[var(--text-faint)]"}>
                      {w.spellDone ? "✓ 已通过拼写" : w.readDone ? "已听读" : "待听读"}
                    </span>
                    <button
                      disabled={saved}
                      onClick={() =>
                        void onSaveCard({
                          front: w.word,
                          back: `${w.pos} ${w.meaningZh}`,
                          exampleEn: w.exampleEn,
                          exampleZh: w.exampleZh,
                          note: `高频搭配：${w.collocation}`,
                          cardType: "vocab",
                        })
                      }
                      className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--accent)] disabled:text-[var(--accent)]"
                    >
                      {saved ? <Check className="h-3 w-3" /> : <BookmarkPlus className="h-3 w-3" />}
                      {saved ? "已入 FSRS" : "收藏复习"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="flex justify-end pt-1">
            <button
              onClick={() => {
                setMode("spell");
                if (currentSpellWord) {
                  void playSpeech({ text: currentSpellWord.word, rate: 0.92 });
                }
              }}
              className="btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-medium"
            >
              <Keyboard className="h-4 w-4" />
              开始第 2 步：10 词听音拼写实战 →
            </button>
          </div>
        </div>
      )}

      {/* Mode 2: Listen & Spell Drill */}
      {mode === "spell" && currentSpellWord && (
        <div className="space-y-4">
          {/* Progress Dots */}
          <div className="flex flex-wrap items-center gap-1.5">
            {words.map((w, idx) => (
              <button
                key={w.wordId}
                onClick={() => {
                  setSpellIdx(idx);
                  setSpellInput("");
                  setShowHint(false);
                  setSpellFeedback("idle");
                  void playSpeech({ text: w.word, rate: 0.92 });
                }}
                className={`flex h-8 w-8 items-center justify-center rounded-lg text-xs font-mono-soft font-semibold transition ${
                  idx === spellIdx
                    ? "bg-[var(--accent)] text-white shadow-xs"
                    : w.spellDone
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : w.missed
                        ? "bg-[var(--amber-soft)] text-[var(--amber)]"
                        : "bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-hairline)]"
                }`}
              >
                {w.spellDone ? "✓" : idx + 1}
              </button>
            ))}
          </div>

          {spellDoneCount >= words.length ? (
            <div className="paper-card p-8 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-[var(--accent)]" />
              <h3 className="font-editorial mt-3 text-2xl font-bold">
                今日 10 个高频词读写拼练全部通关！
              </h3>
              <p className="mt-1.5 text-sm text-[var(--text-muted)]">
                拼写有卡顿的词已经自动收入 FSRS 间隔复习库，接下来继续今天的主题精听吧。
              </p>
              <button
                onClick={onNextStep}
                className="btn-primary mt-5 inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-medium"
              >
                进入今日情景精听 →
              </button>
            </div>
          ) : (
            <div className="paper-card p-6 sm:p-8">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--text-faint)]">
                  第 {spellIdx + 1} / {words.length} 词 · 听音写出正确拼写
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void playSpeech({ text: currentSpellWord.word, rate: 0.88 })}
                    className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-[var(--accent)]" /> 播放读音
                  </button>
                  <button
                    onClick={() => void playSpeech({ text: currentSpellWord.exampleEn, rate: 0.94 })}
                    className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs"
                  >
                    听完整例句
                  </button>
                </div>
              </div>

              <div className="mt-6 space-y-2 text-center">
                <div className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3.5 py-1 text-xs font-medium text-[var(--accent)]">
                  <span>{currentSpellWord.pos}</span>
                  <span>{currentSpellWord.phonetic}</span>
                </div>
                <h3 className="text-2xl font-bold text-[var(--text-ink)]">
                  {currentSpellWord.meaningZh}
                </h3>
                <p className="font-editorial mx-auto max-w-xl pt-2 text-base leading-relaxed text-[var(--text-muted)]">
                  “{maskWordInSentence(currentSpellWord.exampleEn, currentSpellWord.word)}”
                </p>
                <p className="text-xs text-[var(--text-faint)]">{currentSpellWord.exampleZh}</p>
              </div>

              <div className="mx-auto mt-6 max-w-md space-y-3">
                <input
                  ref={spellInputRef}
                  type="text"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={spellInput}
                  onChange={(e) => {
                    setSpellInput(e.target.value);
                    setSpellFeedback("idle");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleCheckSpell();
                    }
                  }}
                  placeholder="输入英文拼写后按 Enter 核对..."
                  className={`font-editorial w-full rounded-xl border-2 bg-[var(--bg-canvas)] px-4 py-3 text-center text-xl font-semibold tracking-wide outline-none transition ${
                    spellFeedback === "correct"
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : spellFeedback === "wrong"
                        ? "border-[var(--danger)] bg-[var(--danger-soft)]"
                        : "border-[var(--border-hairline)] focus:border-[var(--accent)]"
                  }`}
                />

                {spellFeedback === "wrong" && (
                  <div className="rounded-xl bg-[var(--amber-soft)] px-3.5 py-2.5 text-center text-xs text-[var(--amber)]">
                    还差一点！正确拼写是{" "}
                    <strong className="font-editorial text-sm">{currentSpellWord.word}</strong>
                    （已自动加入 FSRS 复习库，请重新敲一遍加深肌肉记忆）
                  </div>
                )}

                {spellFeedback === "correct" && (
                  <div className="text-center text-xs font-semibold text-[var(--accent)]">
                    ✓ 拼写完全正确！
                  </div>
                )}

                {showHint && (
                  <div className="text-center font-mono-soft text-xs text-[var(--text-muted)]">
                    拼写提示：{hintPattern(currentSpellWord.word)}
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <button
                    onClick={() => setShowHint((v) => !v)}
                    className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs"
                  >
                    <Eye className="h-3.5 w-3.5" /> {showHint ? "隐藏提示" : "首尾字母提示"}
                  </button>
                  <button
                    onClick={() => void handleCheckSpell()}
                    className="btn-primary rounded-xl px-6 py-2 text-sm font-medium"
                  >
                    核对拼写 (Enter)
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <button
              onClick={() => setMode("read")}
              className="btn-secondary rounded-xl px-4 py-2 text-sm"
            >
              ← 返回 10 词总览
            </button>
            <button
              onClick={onNextStep}
              className="btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium"
            >
              <CheckCircle2 className="h-4 w-4" />
              进入下一步：精听三步法 →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
