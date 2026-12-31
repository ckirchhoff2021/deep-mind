"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  BookOpen,
  Check,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Sparkles,
  Volume2,
} from "lucide-react";
import { playSpeech } from "@/lib/audio-client";
import type { DailyProgress, KeyExpression, ThemePack } from "@/lib/types";

interface Props {
  pack: ThemePack;
  progress: DailyProgress;
  savedFronts: Set<string>;
  refreshing: boolean;
  onRefreshSection: () => Promise<void>;
  onSaveCard: (card: {
    front: string;
    back: string;
    exampleEn: string;
    exampleZh: string;
    note: string;
    cardType: "expression";
  }) => Promise<void>;
  onUpdateProgress: (
    patch: Partial<Omit<DailyProgress, "date" | "packId" | "updatedAt">>
  ) => Promise<void>;
  onNextStep: () => void;
}

const REGISTER_LABELS: Record<NonNullable<KeyExpression["register"]>, string> = {
  casual: "口语高频",
  workplace: "职场实用",
  formal: "正式书面",
  universal: "通用地道",
};

function cleanPhrase(p: string) {
  return p.replace(/\[.*?\]/g, "").replace(/\s+/g, " ").trim();
}

export function ExpressionsStep({
  pack,
  savedFronts,
  refreshing,
  onRefreshSection,
  onSaveCard,
  onUpdateProgress,
  onNextStep,
}: Props) {
  const [tab, setTab] = useState<"learn" | "quiz">("learn");
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});

  const primaryVoice = pack.content.listening.speakers[0]?.voice;

  // Build deterministic context matching quiz from pack expressions
  const quizItems = useMemo(() => {
    const exprs = pack.content.expressions;
    return exprs.map((expr, idx) => {
      const target = cleanPhrase(expr.phrase);
      const distractors = exprs
        .filter((_, i) => i !== idx)
        .slice(0, 3)
        .map((d) => cleanPhrase(d.phrase));
      const allOpts = [target, ...distractors].sort((a, b) => a.localeCompare(b));
      return {
        id: expr.id,
        meaningZh: expr.meaningZh,
        exampleZh: expr.exampleZh,
        nuanceZh: expr.nuanceZh,
        answer: target,
        exampleEn: expr.exampleEn,
        options: allOpts,
      };
    });
  }, [pack.content.expressions]);

  const handlePlay = async (id: string, text: string) => {
    setPlayingId(id);
    await playSpeech({ text, voice: primaryVoice, rate: 0.96 });
    setPlayingId(null);
  };

  const handleSaveAll = async () => {
    setSavingAll(true);
    for (const expr of pack.content.expressions) {
      if (!savedFronts.has(expr.phrase.toLowerCase())) {
        await onSaveCard({
          front: expr.phrase,
          back: expr.meaningZh,
          exampleEn: expr.exampleEn,
          exampleZh: expr.exampleZh,
          note: `${expr.nuanceZh} ${expr.chinglishAvoid}`.trim(),
          cardType: "expression",
        });
      }
    }
    setSavingAll(false);
  };

  const handleComplete = async () => {
    await onUpdateProgress({ expressionsDone: true });
    onNextStep();
  };

  const correctQuizCount = quizItems.filter((q) => quizAnswers[q.id] === q.answer).length;

  return (
    <div className="space-y-5">
      <div className="paper-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--accent)]">
              <BookOpen className="h-3.5 w-3.5" />
              Step 4 · Key Idiomatic Expressions · 核心地道表达 ({pack.content.expressions.length} 组)
            </div>
            <p className="mt-1.5 text-sm text-[var(--text-muted)]">
              精学本场景最地道的 {pack.content.expressions.length} 组原生搭配（含语域辨析、同义替换、中式避坑与双例句），再做一遍语境选词小测巩固输出。
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              disabled={refreshing}
              onClick={() => void onRefreshSection()}
              className="btn-secondary inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium"
              title="由 AI 换一组 6 个全新地道表达，保留其他小节进度"
            >
              {refreshing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 text-[var(--accent)]" />
              )}
              {refreshing ? "AI 换表达中..." : "一键刷新表达"}
            </button>
            <button
              disabled={savingAll}
              onClick={handleSaveAll}
              className="btn-secondary inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--amber)]" />
              {savingAll ? "收录中..." : "全部入 FSRS"}
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2 rounded-xl bg-[var(--bg-subtle)] p-1">
          <button
            onClick={() => setTab("learn")}
            className={`rounded-lg px-3 py-2 text-left transition ${
              tab === "learn"
                ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            }`}
          >
            <div className="text-xs font-semibold sm:text-sm">
              1. 精学卡片 ({pack.content.expressions.length} 组)
            </div>
            <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
              语境辨析、同义替换与避坑例句
            </div>
          </button>
          <button
            onClick={() => setTab("quiz")}
            className={`rounded-lg px-3 py-2 text-left transition ${
              tab === "quiz"
                ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            }`}
          >
            <div className="text-xs font-semibold sm:text-sm">
              2. 语境应用速测 ({correctQuizCount}/{quizItems.length})
            </div>
            <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
              看场景选出最地道的表达，检验是否真掌握
            </div>
          </button>
        </div>
      </div>

      {tab === "learn" && (
        <div className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2">
            {pack.content.expressions.map((expr) => {
              const isSaved = savedFronts.has(expr.phrase.toLowerCase());
              return (
                <article key={expr.id} className="paper-card flex flex-col justify-between p-5">
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-editorial text-xl font-semibold text-[var(--text-ink)]">
                            {expr.phrase}
                          </h3>
                          {expr.register && (
                            <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                              {REGISTER_LABELS[expr.register]}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <span className="font-mono-soft text-xs text-[var(--text-faint)]">
                            {expr.phonetic}
                          </span>
                          <span className="text-sm font-medium text-[var(--accent)]">
                            {expr.meaningZh}
                          </span>
                        </div>
                      </div>
                      <button
                        onClick={() => handlePlay(expr.id, cleanPhrase(expr.phrase))}
                        className="btn-secondary flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                        title="听短语发音"
                      >
                        <Volume2
                          className={`h-4 w-4 ${
                            playingId === expr.id ? "text-[var(--accent)]" : ""
                          }`}
                        />
                      </button>
                    </div>

                    <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
                      {expr.nuanceZh}
                    </p>

                    {expr.synonyms && expr.synonyms.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-faint)]">
                        <span>同义替换：</span>
                        {expr.synonyms.map((syn) => (
                          <span
                            key={syn}
                            className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-editorial text-[var(--text-muted)]"
                          >
                            {syn}
                          </span>
                        ))}
                      </div>
                    )}

                    {expr.chinglishAvoid && (
                      <div className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--amber-soft)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--amber)]">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{expr.chinglishAvoid}</span>
                      </div>
                    )}

                    <div className="mt-3.5 space-y-2.5 rounded-xl bg-[var(--bg-subtle)] p-3.5">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-editorial text-sm leading-relaxed text-[var(--text-ink)]">
                            “{expr.exampleEn}”
                          </p>
                          <button
                            onClick={() => handlePlay(`${expr.id}-ex`, expr.exampleEn)}
                            className="shrink-0 rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--accent)]"
                            title="播放例句"
                          >
                            <Volume2
                              className={`h-3.5 w-3.5 ${
                                playingId === `${expr.id}-ex` ? "text-[var(--accent)]" : ""
                              }`}
                            />
                          </button>
                        </div>
                        <p className="mt-1 text-xs text-[var(--text-muted)]">{expr.exampleZh}</p>
                      </div>

                      {expr.example2En && (
                        <div className="border-t border-[var(--border-hairline)] pt-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-editorial text-xs leading-relaxed text-[var(--text-ink)]">
                              “{expr.example2En}”
                            </p>
                            <button
                              onClick={() => handlePlay(`${expr.id}-ex2`, expr.example2En!)}
                              className="shrink-0 rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--accent)]"
                              title="播放对比例句"
                            >
                              <Volume2
                                className={`h-3.5 w-3.5 ${
                                  playingId === `${expr.id}-ex2` ? "text-[var(--accent)]" : ""
                                }`}
                              />
                            </button>
                          </div>
                          {expr.example2Zh && (
                            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                              {expr.example2Zh}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[var(--border-hairline)] pt-3">
                    <span className="text-[11px] text-[var(--text-faint)]">
                      {expr.shadowTarget ? "★ 建议口语重点复用" : "高频地道搭配"}
                    </span>
                    <button
                      disabled={isSaved}
                      onClick={() =>
                        void onSaveCard({
                          front: expr.phrase,
                          back: expr.meaningZh,
                          exampleEn: expr.exampleEn,
                          exampleZh: expr.exampleZh,
                          note: `${expr.nuanceZh} ${expr.chinglishAvoid}`.trim(),
                          cardType: "expression",
                        })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                        isSaved
                          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "btn-secondary"
                      }`}
                    >
                      {isSaved ? (
                        <>
                          <Check className="h-3.5 w-3.5" /> 已存入 FSRS
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="h-3.5 w-3.5" /> 加入 FSRS 复习
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
            <button
              onClick={() => setTab("quiz")}
              className="btn-secondary rounded-xl px-5 py-2.5 text-sm font-medium"
            >
              做一下语境应用速测
            </button>
            <button
              onClick={handleComplete}
              className="btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-medium"
            >
              <CheckCircle2 className="h-4 w-4" />
              已掌握表达，进入口语强化 →
            </button>
          </div>
        </div>
      )}

      {tab === "quiz" && (
        <div className="space-y-4">
          {quizItems.map((q, idx) => {
            const picked = quizAnswers[q.id];
            const answered = Boolean(picked);
            const isCorrect = picked === q.answer;
            return (
              <div key={q.id} className="paper-card p-5">
                <div className="text-xs font-medium text-[var(--text-faint)]">
                  速测 {idx + 1} / {quizItems.length} · 选出最贴合该中文意图的英文地道表达
                </div>
                <p className="mt-2 text-base font-semibold text-[var(--text-ink)]">
                  “{q.exampleZh}”
                </p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">核心词义：{q.meaningZh}</p>

                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {q.options.map((opt) => {
                    const chosen = picked === opt;
                    const rightOpt = opt === q.answer;
                    let cls =
                      "border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]";
                    if (answered && rightOpt) {
                      cls = "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold";
                    } else if (answered && chosen && !rightOpt) {
                      cls = "border-[var(--danger)] bg-[var(--danger-soft)]";
                    }
                    return (
                      <button
                        key={opt}
                        onClick={() => setQuizAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                        className={`font-editorial rounded-xl border px-3.5 py-2.5 text-left text-sm transition ${cls}`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>

                {answered && (
                  <div className="mt-3 rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2.5 text-xs leading-relaxed">
                    <div className={isCorrect ? "font-semibold text-[var(--accent)]" : "font-semibold text-[var(--amber)]"}>
                      {isCorrect ? "✓ 精准命中！" : `参考答案：${q.answer}`}
                    </div>
                    <p className="font-editorial mt-1 text-[var(--text-ink)]">“{q.exampleEn}”</p>
                    <p className="mt-0.5 text-[var(--text-muted)]">{q.nuanceZh}</p>
                  </div>
                )}
              </div>
            );
          })}

          <div className="flex items-center justify-between pt-2">
            <button
              onClick={() => setTab("learn")}
              className="btn-secondary rounded-xl px-4 py-2 text-sm"
            >
              ← 返回精学卡片
            </button>
            <button
              onClick={handleComplete}
              className="btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-medium"
            >
              <CheckCircle2 className="h-4 w-4" />
              完成表达练习，进入口语强化 →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
