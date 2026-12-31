"use client";

import { useEffect, useState } from "react";
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  Eye,
  ListChecks,
  Loader2,
  PenTool,
  RefreshCw,
  Sparkles,
  Volume2,
} from "lucide-react";
import { isTargetPhraseUsed, playSpeech } from "@/lib/audio-client";
import type { DailyProgress, ThemePack, WritingCritique, WritingState } from "@/lib/types";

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
    note: string;
    cardType: "mistake" | "writing" | "expression";
  }) => Promise<void>;
  onUpdateProgress: (
    patch: Partial<Omit<DailyProgress, "date" | "packId" | "updatedAt">>
  ) => Promise<void>;
  onNextStep: () => void;
}

export function WritingStep({
  pack,
  progress,
  savedFronts,
  refreshing,
  onRefreshSection,
  onSaveCard,
  onUpdateProgress,
  onNextStep,
}: Props) {
  const w = pack.content.writing;
  const warmups = w.warmupSentences || [];
  const checklist = w.checklist || [];

  const [subTab, setSubTab] = useState<"warmup" | "essay">(warmups.length > 0 ? "warmup" : "essay");
  const [state, setState] = useState<WritingState>(progress.writingState);
  const [revealedWarmups, setRevealedWarmups] = useState<Record<string, boolean>>({});
  const [activeTier, setActiveTier] = useState<"corrected" | "native" | "pro">("native");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setState(progress.writingState);
    setRevealedWarmups({});
  }, [pack.id, progress.writingState]);

  const wordCount = state.draft.trim() ? state.draft.trim().split(/\s+/).length : 0;
  const sentenceCount = state.draft
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .filter(Boolean).length;

  const draftLower = state.draft.toLowerCase();

  const handleSubmitCritique = async () => {
    if (state.draft.trim().length < 15) {
      setError("请至少写下 2 句以上完整英文后再提交精批。");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/writing/critique", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packId: pack.id, draft: state.draft }),
      });
      const data = (await res.json()) as { critique?: WritingCritique; error?: string };
      if (!res.ok || !data.critique) {
        setError(data.error || "批改失败，请稍后重试。");
        return;
      }
      const next: WritingState = { ...state, critique: data.critique };
      setState(next);
      await onUpdateProgress({ writingState: next, writingDone: true });
    } catch {
      setError("网络请求失败，请检查服务是否正常运行。");
    } finally {
      setLoading(false);
    }
  };

  const insertPhrase = (phrase: string) => {
    const clean = phrase.replace(/\.\.\./g, " ").replace(/\[.*?\]/g, "").replace(/\s+/g, " ").trim();
    setState((prev) => ({
      ...prev,
      draft: prev.draft ? `${prev.draft.trimEnd()} ${clean} ` : `${clean} `,
    }));
  };

  const tierText = (c: WritingCritique) => {
    if (activeTier === "corrected") return c.correctedVersion;
    if (activeTier === "pro") return c.proVersion;
    return c.nativeVersion;
  };

  return (
    <div className="space-y-5">
      {/* Prompt & Refresh Header */}
      <div className="paper-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--accent)]">
              <PenTool className="h-3.5 w-3.5" />
              <span>Step 6 · Writing Workshop · 句型热身与实战精批</span>
              {w.wordGoal && (
                <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] normal-case">
                  目标 {w.wordGoal}
                </span>
              )}
            </div>
            <h3 className="font-editorial mt-2 text-xl font-semibold">{w.promptTitle}</h3>
          </div>

          <button
            disabled={refreshing}
            onClick={() => void onRefreshSection()}
            className="btn-secondary inline-flex shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium"
            title="换一套全新的中式改写热身题与写作场景，保留其他小节进度"
          >
            {refreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-[var(--accent)]" />
            )}
            {refreshing ? "AI 换写作题中..." : "一键刷新写作"}
          </button>
        </div>

        {/* 2-stage sub-tabs */}
        <div className="mt-5 grid grid-cols-2 gap-2 rounded-xl bg-[var(--bg-subtle)] p-1">
          <button
            onClick={() => setSubTab("warmup")}
            className={`rounded-lg px-3 py-2 text-left transition ${
              subTab === "warmup"
                ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            }`}
          >
            <div className="text-xs font-semibold sm:text-sm">
              1. 句型升级热身 ({warmups.length} 句)
            </div>
            <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
              把中式直译改写成地道原生表达
            </div>
          </button>
          <button
            onClick={() => setSubTab("essay")}
            className={`rounded-lg px-3 py-2 text-left transition ${
              subTab === "essay"
                ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            }`}
          >
            <div className="text-xs font-semibold sm:text-sm">
              2. 场景实战与三层精批 {state.critique ? "✓" : ""}
            </div>
            <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
              纠错版 / 地道版 / 专业版 + 四维打分
            </div>
          </button>
        </div>
      </div>

      {/* Stage 1: Sentence Upgrade Warm-up */}
      {subTab === "warmup" && (
        <div className="space-y-4">
          {warmups.map((item, idx) => {
            const revealed = Boolean(revealedWarmups[item.id]);
            const userRewrite = state.warmupInputs?.[item.id] || "";
            const saved = savedFronts.has(item.nativeAnswer.toLowerCase());
            return (
              <div key={item.id} className="paper-card space-y-3 p-5">
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-faint)]">
                  <span>
                    热身改写 {idx + 1} / {warmups.length}
                  </span>
                  <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 font-medium text-[var(--accent)]">
                    提示词块：{item.targetHint}
                  </span>
                </div>

                <div className="rounded-xl bg-[var(--amber-soft)]/75 px-4 py-3">
                  <div className="text-[11px] font-semibold text-[var(--amber)]">
                    中式/生硬原句：
                  </div>
                  <p className="font-editorial mt-0.5 text-sm text-[var(--text-ink)]">
                    {item.chinglish}
                  </p>
                  {item.meaningZh && (
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      想表达：{item.meaningZh}
                    </p>
                  )}
                </div>

                <input
                  type="text"
                  value={userRewrite}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      warmupInputs: { ...(prev.warmupInputs || {}), [item.id]: e.target.value },
                    }))
                  }
                  placeholder={`试着用 "${item.targetHint}" 重写这一句...`}
                  className="font-editorial w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
                />

                <div className="flex items-center justify-between">
                  <button
                    onClick={() =>
                      setRevealedWarmups((prev) => ({ ...prev, [item.id]: !revealed }))
                    }
                    className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {revealed ? "隐藏地道范例" : "对照地道原生写法"}
                  </button>
                  {revealed && (
                    <button
                      disabled={saved}
                      onClick={() =>
                        void onSaveCard({
                          front: item.nativeAnswer,
                          back: item.meaningZh || item.explanationZh,
                          exampleEn: `升级自：${item.chinglish}`,
                          note: item.explanationZh,
                          cardType: "writing",
                        })
                      }
                      className="inline-flex items-center gap-1 text-xs text-[var(--accent)] disabled:opacity-60"
                    >
                      {saved ? <Check className="h-3.5 w-3.5" /> : <BookmarkPlus className="h-3.5 w-3.5" />}
                      {saved ? "已入 FSRS" : "收藏此句"}
                    </button>
                  )}
                </div>

                {revealed && (
                  <div className="rounded-xl bg-[var(--accent-soft)]/70 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-semibold text-[var(--accent)]">
                          地道原生升级版
                        </div>
                        <p className="font-editorial mt-0.5 text-sm font-semibold text-[var(--text-ink)]">
                          {item.nativeAnswer}
                        </p>
                      </div>
                      <button
                        onClick={() => void playSpeech({ text: item.nativeAnswer, rate: 0.96 })}
                        className="shrink-0 text-[var(--accent)]"
                      >
                        <Volume2 className="h-4 w-4" />
                      </button>
                    </div>
                    <p className="mt-1.5 text-xs text-[var(--text-muted)]">{item.explanationZh}</p>
                  </div>
                )}
              </div>
            );
          })}

          <div className="flex justify-end">
            <button
              onClick={() => setSubTab("essay")}
              className="btn-primary rounded-xl px-5 py-2.5 text-sm font-medium"
            >
              热身完毕，进入场景实战写作 →
            </button>
          </div>
        </div>
      )}

      {/* Stage 2: Practical Writing + 3-Tier Editorial Critique */}
      {subTab === "essay" && (
        <div className="space-y-5">
          <div className="paper-card p-5 sm:p-6">
            <p className="font-editorial text-sm leading-relaxed text-[var(--text-ink)]">
              {w.promptEn}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">{w.promptZh}</p>
            <p className="mt-2 text-xs text-[var(--amber)]">写作贴士：{w.contextHint}</p>

            {checklist.length > 0 && (
              <div className="mt-4 rounded-xl bg-[var(--bg-subtle)]/80 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-ink)]">
                  <ListChecks className="h-3.5 w-3.5 text-[var(--accent)]" />
                  写作内容检查清单
                </div>
                <ul className="mt-2 grid gap-1.5 text-xs text-[var(--text-muted)] sm:grid-cols-2">
                  {checklist.map((item, i) => (
                    <li key={i}>• {item}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--text-faint)]">点击可插入 / 鼓励复用：</span>
              {w.targetPhrases.map((phrase) => {
                const used = isTargetPhraseUsed(draftLower, phrase);
                return (
                  <button
                    key={phrase}
                    type="button"
                    onClick={() => insertPhrase(phrase)}
                    className={`rounded-full px-2.5 py-1 text-xs transition ${
                      used
                        ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                        : "bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                    }`}
                  >
                    {used ? "✓ " : "+ "}
                    {phrase}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="paper-card p-5">
            <textarea
              rows={7}
              value={state.draft}
              onChange={(e) => setState((prev) => ({ ...prev, draft: e.target.value }))}
              placeholder="Write 5–8 natural sentences here (aim for 80–140 words). Try weaving in 2+ target phrases from today..."
              className="font-editorial w-full resize-y rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-base leading-relaxed outline-none focus:border-[var(--accent)]"
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="font-mono-soft text-xs text-[var(--text-faint)]">
                {wordCount} words · {sentenceCount} sentences
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  disabled={loading}
                  onClick={handleSubmitCritique}
                  className="btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  {state.critique ? "重新生成三层精批" : "提交 AI 三层精批"}
                </button>
              </div>
            </div>
            {error && <p className="mt-2 text-xs text-[var(--danger)]">{error}</p>}
          </div>

          {state.critique && (
            <div className="paper-card space-y-5 border-[var(--accent)]/40 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                    3-Tier Writing Critique · 三层对照精批
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-ink)]">
                    {state.critique.summaryZh}
                  </p>
                </div>
                <div className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <span className="font-editorial text-xl font-bold">{state.critique.score}</span>
                  <span className="text-[10px]">写作分</span>
                </div>
              </div>

              {state.critique.dimensions && (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    { label: "语法准确", val: state.critique.dimensions.grammar },
                    { label: "地道自然", val: state.critique.dimensions.naturalness },
                    { label: "逻辑连贯", val: state.critique.dimensions.coherence },
                    { label: "词汇表达", val: state.critique.dimensions.vocabulary },
                  ].map((d) => (
                    <div key={d.label} className="rounded-xl bg-[var(--bg-subtle)] p-3 text-center">
                      <div className="font-editorial text-lg font-bold text-[var(--accent)]">
                        {d.val}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">{d.label}</div>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1">
                  {[
                    { id: "corrected" as const, title: "1. 语法纠错版", desc: "保留原意最小改动" },
                    { id: "native" as const, title: "2. 地道自然版", desc: "母语者日常职场口吻" },
                    { id: "pro" as const, title: "3. 专业升级版", desc: "干练高级表达" },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTier(tab.id)}
                      className={`rounded-lg px-2.5 py-2 text-left transition ${
                        activeTier === tab.id
                          ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                          : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                      }`}
                    >
                      <div className="text-xs font-semibold">{tab.title}</div>
                      <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
                        {tab.desc}
                      </div>
                    </button>
                  ))}
                </div>

                <div className="mt-3 rounded-xl bg-[var(--bg-subtle)] p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-editorial text-base leading-relaxed text-[var(--text-ink)]">
                      {tierText(state.critique)}
                    </p>
                    <button
                      onClick={() => void playSpeech({ text: tierText(state.critique!), rate: 0.96 })}
                      className="btn-secondary flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                      title="朗读该版本"
                    >
                      <Volume2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              {state.critique.highlights.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-[var(--text-ink)]">关键改写点拨</div>
                  {state.critique.highlights.map((h, i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-[var(--border-hairline)] p-3.5 text-sm"
                    >
                      <p className="text-xs text-[var(--text-faint)] line-through">{h.original}</p>
                      <p className="font-editorial mt-1 font-medium text-[var(--accent)]">
                        → {h.better}
                      </p>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">{h.issueZh}</p>
                    </div>
                  ))}
                </div>
              )}

              {state.critique.takeawayCards.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-[var(--text-ink)]">
                    一键沉淀到 FSRS 间隔复习库
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {state.critique.takeawayCards.map((tc, i) => {
                      const saved = savedFronts.has(tc.front.toLowerCase());
                      return (
                        <div
                          key={i}
                          className="flex flex-col justify-between rounded-xl bg-[var(--bg-subtle)] p-3.5"
                        >
                          <div>
                            <div className="font-editorial text-sm font-semibold">{tc.front}</div>
                            <div className="mt-0.5 text-xs text-[var(--text-muted)]">{tc.back}</div>
                            {tc.exampleEn && (
                              <div className="font-editorial mt-1.5 text-xs text-[var(--text-ink)]">
                                “{tc.exampleEn}”
                              </div>
                            )}
                          </div>
                          <button
                            disabled={saved}
                            onClick={() =>
                              void onSaveCard({
                                front: tc.front,
                                back: tc.back,
                                exampleEn: tc.exampleEn,
                                note: tc.note,
                                cardType: tc.cardType,
                              })
                            }
                            className={`mt-3 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                              saved
                                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                                : "btn-secondary"
                            }`}
                          >
                            {saved ? (
                              <>
                                <Check className="h-3.5 w-3.5" /> 已存入 FSRS
                              </>
                            ) : (
                              <>
                                <BookmarkPlus className="h-3.5 w-3.5" /> 存入复习卡
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            {warmups.length > 0 ? (
              <button
                onClick={() => setSubTab("warmup")}
                className="btn-secondary rounded-xl px-4 py-2 text-sm"
              >
                ← 返回句型热身
              </button>
            ) : (
              <span />
            )}
            <button
              onClick={async () => {
                await onUpdateProgress({ writingState: state, writingDone: true });
                onNextStep();
              }}
              className="btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-medium"
            >
              <CheckCircle2 className="h-4 w-4" />
              进入最后一步：今日巩固与打卡结算 →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
