"use client";

import { useEffect, useMemo, useState } from "react";
import {
  BookOpenText,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Volume2,
} from "lucide-react";
import { playDialogueSequence, playSpeech, stopAllAudio } from "@/lib/audio-client";
import type { DailyProgress, ReadingState, ThemePack } from "@/lib/types";

interface Props {
  pack: ThemePack;
  progress: DailyProgress;
  savedFronts: Set<string>;
  refreshing: boolean;
  onRefreshSection: () => Promise<void>;
  onSaveCard: (card: {
    front: string;
    back: string;
    exampleEn?: string;
    exampleZh?: string;
    note?: string;
    cardType: "expression" | "vocab" | "writing";
  }) => Promise<void>;
  onUpdateProgress: (
    patch: Partial<Omit<DailyProgress, "date" | "packId" | "updatedAt">>
  ) => Promise<void>;
  onNextStep: () => void;
}

const QUESTION_TYPE_LABELS: Record<string, string> = {
  main_idea: "主旨大意",
  detail: "细节定位",
  inference: "逻辑推断",
  vocab: "语境猜词",
};

export function ReadingStep({
  pack,
  progress,
  savedFronts,
  refreshing,
  onRefreshSection,
  onSaveCard,
  onUpdateProgress,
  onNextStep,
}: Props) {
  const reading = pack.content.reading!;
  const [state, setState] = useState<ReadingState>(progress.readingState);
  const [subTab, setSubTab] = useState<"read" | "grammar" | "quiz">("read");
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [isReadingAll, setIsReadingAll] = useState(false);

  useEffect(() => {
    setState(progress.readingState);
  }, [pack.id, progress.readingState]);

  useEffect(() => {
    return () => stopAllAudio();
  }, []);

  const wordCount = useMemo(
    () =>
      reading.paragraphs
        .map((p) => p.en.trim().split(/\s+/).filter(Boolean).length)
        .reduce((a, b) => a + b, 0),
    [reading.paragraphs]
  );

  const primaryVoice = pack.content.listening.speakers[0]?.voice;

  const persist = async (next: ReadingState, markDone?: boolean) => {
    setState(next);
    await onUpdateProgress({
      readingState: next,
      ...(markDone ? { readingDone: true } : {}),
    });
  };

  const handleReadAll = async () => {
    if (isReadingAll) {
      stopAllAudio();
      setIsReadingAll(false);
      setPlayingId(null);
      return;
    }
    setIsReadingAll(true);
    await playDialogueSequence(
      reading.paragraphs.map((p) => ({
        id: p.id,
        text: p.en,
        voice: primaryVoice,
      })),
      0.96,
      (id) => setPlayingId(id)
    );
    setIsReadingAll(false);
  };

  const handlePlayParagraph = async (id: string, text: string) => {
    setIsReadingAll(false);
    setPlayingId(id);
    await playSpeech({ text, voice: primaryVoice, rate: 0.96 });
    setPlayingId(null);
    if (!state.paragraphsRead.includes(id)) {
      void persist({ ...state, paragraphsRead: [...state.paragraphsRead, id] });
    }
  };

  const handleAnswer = (qId: string, optIdx: number) => {
    const nextAnswers = { ...state.answers, [qId]: optIdx };
    const correctCount = reading.questions.filter(
      (q) => nextAnswers[q.id] === q.answerIndex
    ).length;
    const score = Math.round((correctCount / Math.max(1, reading.questions.length)) * 100);
    void persist({ ...state, answers: nextAnswers, score: Math.max(60, score) });
  };

  const answeredCount = Object.keys(state.answers).length;

  const handleComplete = async () => {
    const finalScore = state.score > 0 ? state.score : 85;
    await persist({ ...state, score: finalScore }, true);
    onNextStep();
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="paper-card p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
              <BookOpenText className="h-4 w-4 shrink-0" />
              <span>Step 3 · Deep Reading · 深度精读与句型拆解</span>
              <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] normal-case">
                {reading.genre}
              </span>
            </div>
            <h2 className="font-editorial mt-2 text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
              {reading.title}
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              约 {wordCount} 词 · {reading.paragraphs.length} 段精读 · {reading.keyVocabulary.length}{" "}
              个核心词汇 · {reading.grammarBreakdowns.length} 组长难句公式 ·{" "}
              {reading.questions.length} 道阅读理解题
            </p>
          </div>

          <button
            disabled={refreshing}
            onClick={() => void onRefreshSection()}
            className="btn-secondary inline-flex shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium"
            title="仅刷新本节精读文章、词汇与理解题，保留其他小节进度"
          >
            {refreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-[var(--accent)]" />
            )}
            {refreshing ? "AI 重写精读中..." : "一键刷新精读"}
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="mt-5 grid grid-cols-3 gap-2 rounded-xl bg-[var(--bg-subtle)] p-1">
          {[
            { id: "read" as const, label: "1. 精读与生词", sub: `${wordCount} 词原文` },
            {
              id: "grammar" as const,
              label: `2. 长难句拆解 (${reading.grammarBreakdowns.length})`,
              sub: "提炼可套用公式",
            },
            {
              id: "quiz" as const,
              label: `3. 阅读理解 (${answeredCount}/${reading.questions.length})`,
              sub: "主旨细节推断",
            },
          ].map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setSubTab(tab.id)}
                className={`rounded-lg px-3 py-2 text-left transition ${
                  active
                    ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                    : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                }`}
              >
                <div className="text-xs font-semibold sm:text-sm">{tab.label}</div>
                <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
                  {tab.sub}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1: Article + Key Vocabulary */}
      {subTab === "read" && (
        <div className="space-y-5">
          <div className="paper-card p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3.5">
              <button
                onClick={() => void handleReadAll()}
                className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium"
              >
                {isReadingAll ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current text-[var(--accent)]" /> 停止朗读
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current text-[var(--accent)]" /> 全文有声伴读
                  </>
                )}
              </button>
              <button
                onClick={() =>
                  void persist({ ...state, showTranslation: !state.showTranslation })
                }
                className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium"
              >
                {state.showTranslation ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" /> 隐藏中文译文（沉浸纯英）
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" /> 显示逐段中文对照
                  </>
                )}
              </button>
            </div>

            <div className="space-y-5">
              {reading.paragraphs.map((p, idx) => {
                const isPlaying = playingId === p.id;
                const isRead = state.paragraphsRead.includes(p.id);
                return (
                  <div
                    key={p.id}
                    className={`rounded-2xl p-4 transition ${
                      isPlaying
                        ? "bg-[var(--accent-soft)]/70 ring-1 ring-[var(--accent)]"
                        : "bg-[var(--bg-subtle)]/55"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-[11px] text-[var(--text-faint)]">
                          <span className="font-mono-soft font-semibold">P{idx + 1}</span>
                          {isRead && (
                            <span className="text-[var(--accent)]">✓ 已跟听精读</span>
                          )}
                        </div>
                        <p className="font-editorial text-[15px] leading-[1.85] text-[var(--text-ink)] sm:text-base">
                          {p.en}
                        </p>
                      </div>
                      <button
                        onClick={() => void handlePlayParagraph(p.id, p.en)}
                        className="btn-secondary flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                        title="朗读本段"
                      >
                        <Volume2
                          className={`h-3.5 w-3.5 ${isPlaying ? "text-[var(--accent)]" : ""}`}
                        />
                      </button>
                    </div>
                    {state.showTranslation && p.zh && (
                      <p className="mt-3 border-t border-[var(--border-hairline)] pt-2.5 text-sm leading-relaxed text-[var(--text-muted)]">
                        {p.zh}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Highlighted Reading Vocabulary */}
          {reading.keyVocabulary.length > 0 && (
            <div className="paper-card p-5 sm:p-6">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                <Sparkles className="h-3.5 w-3.5" />
                文中高价值词汇与词块 ({reading.keyVocabulary.length})
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {reading.keyVocabulary.map((v) => {
                  const saved = savedFronts.has(v.term.toLowerCase());
                  return (
                    <div
                      key={v.term}
                      className="flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 p-3.5"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="font-editorial text-sm font-bold text-[var(--text-ink)]">
                              {v.term}
                            </span>
                            {v.phonetic && (
                              <span className="font-mono-soft ml-2 text-[11px] text-[var(--text-faint)]">
                                {v.phonetic}
                              </span>
                            )}
                          </div>
                          <button
                            onClick={() =>
                              void playSpeech({ text: v.term, voice: primaryVoice, rate: 0.94 })
                            }
                            className="shrink-0 text-[var(--text-muted)] hover:text-[var(--accent)]"
                            title="听发音"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <p className="mt-1 text-xs font-medium text-[var(--accent)]">
                          {v.meaningZh}
                        </p>
                        {v.contextNote && (
                          <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                            {v.contextNote}
                          </p>
                        )}
                      </div>
                      <div className="mt-2.5 flex justify-end">
                        <button
                          disabled={saved}
                          onClick={() =>
                            void onSaveCard({
                              front: v.term,
                              back: v.meaningZh,
                              note: v.contextNote,
                              cardType: "vocab",
                            })
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--accent)] disabled:text-[var(--accent)]"
                        >
                          {saved ? (
                            <>
                              <Check className="h-3 w-3" /> 已入 FSRS
                            </>
                          ) : (
                            <>
                              <BookmarkPlus className="h-3 w-3" /> 收录到 FSRS
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              onClick={() => setSubTab("grammar")}
              className="btn-primary rounded-xl px-5 py-2.5 text-sm font-medium"
            >
              下一步：长难句结构与公式拆解 →
            </button>
          </div>
        </div>
      )}

      {/* Tab 2: Grammar & Sentence Structure Breakdown */}
      {subTab === "grammar" && (
        <div className="space-y-4">
          {reading.grammarBreakdowns.map((g, idx) => {
            const saved = savedFronts.has(g.takeawayFormula.toLowerCase());
            return (
              <div key={g.id} className="paper-card space-y-3 p-5 sm:p-6">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--accent)]">
                    长难句拆解 #{idx + 1}
                  </span>
                  <button
                    onClick={() =>
                      void playSpeech({ text: g.sentence, voice: primaryVoice, rate: 0.92 })
                    }
                    className="btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
                  >
                    <Volume2 className="h-3.5 w-3.5" /> 听原句节奏
                  </button>
                </div>
                <p className="font-editorial rounded-xl bg-[var(--bg-subtle)] p-4 text-base leading-relaxed text-[var(--text-ink)]">
                  “{g.sentence}”
                </p>
                <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                  <strong className="text-[var(--text-ink)]">结构拆解：</strong>
                  {g.structureZh}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--accent-soft)] px-4 py-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                      可直接复用的高级句型公式
                    </div>
                    <div className="font-editorial mt-0.5 text-sm font-semibold text-[var(--text-ink)]">
                      {g.takeawayFormula}
                    </div>
                  </div>
                  <button
                    disabled={saved}
                    onClick={() =>
                      void onSaveCard({
                        front: g.takeawayFormula,
                        back: g.structureZh,
                        exampleEn: g.sentence,
                        note: "深度精读长难句复用公式",
                        cardType: "writing",
                      })
                    }
                    className="btn-secondary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium disabled:text-[var(--accent)]"
                  >
                    {saved ? (
                      <>
                        <Check className="h-3.5 w-3.5" /> 已收藏
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="h-3.5 w-3.5" /> 存为句型卡
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}

          <div className="flex items-center justify-between">
            <button
              onClick={() => setSubTab("read")}
              className="btn-secondary rounded-xl px-4 py-2 text-sm"
            >
              ← 返回原文精读
            </button>
            <button
              onClick={() => setSubTab("quiz")}
              className="btn-primary rounded-xl px-5 py-2.5 text-sm font-medium"
            >
              进入阅读理解精测 →
            </button>
          </div>
        </div>
      )}

      {/* Tab 3: Reading Comprehension Quiz */}
      {subTab === "quiz" && (
        <div className="space-y-4">
          {reading.questions.map((q, idx) => {
            const picked = state.answers[q.id];
            const answered = picked !== undefined;
            return (
              <div key={q.id} className="paper-card p-5">
                <div className="flex items-center gap-2 text-xs text-[var(--text-faint)]">
                  <span>
                    阅读题 {idx + 1} / {reading.questions.length}
                  </span>
                  <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                    {QUESTION_TYPE_LABELS[q.type] || "阅读理解"}
                  </span>
                </div>
                <h4 className="font-editorial mt-1.5 text-base font-medium leading-snug">
                  {q.question}
                </h4>
                <div className="mt-3 space-y-2">
                  {q.options.map((opt, optIdx) => {
                    const isPicked = picked === optIdx;
                    const isCorrect = optIdx === q.answerIndex;
                    let style =
                      "border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]";
                    if (answered && isCorrect) {
                      style = "border-[var(--accent)] bg-[var(--accent-soft)]";
                    } else if (answered && isPicked && !isCorrect) {
                      style = "border-[var(--danger)] bg-[var(--danger-soft)]";
                    }
                    return (
                      <button
                        key={optIdx}
                        onClick={() => handleAnswer(q.id, optIdx)}
                        className={`flex w-full items-center justify-between rounded-xl border px-4 py-2.5 text-left text-sm transition ${style}`}
                      >
                        <span>{opt}</span>
                        {answered && isCorrect && (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                        )}
                      </button>
                    );
                  })}
                </div>
                {answered && (
                  <p className="mt-3 rounded-lg bg-[var(--bg-subtle)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
                    解析：{q.explanation}
                  </p>
                )}
              </div>
            );
          })}

          <div className="flex items-center justify-between pt-2">
            <button
              onClick={() => setSubTab("grammar")}
              className="btn-secondary rounded-xl px-4 py-2 text-sm"
            >
              ← 返回长难句拆解
            </button>
            <button
              onClick={() => void handleComplete()}
              className="btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-medium"
            >
              <CheckCircle2 className="h-4 w-4" />
              完成深度精读，进入核心地道表达 →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
