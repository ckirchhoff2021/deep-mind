"use client";

import { useEffect, useState } from "react";
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  Loader2,
  PenTool,
  Sparkles,
  Volume2,
} from "lucide-react";
import { playSpeech } from "@/lib/audio-client";
import type { DailyProgress, ThemePack, WritingCritique, WritingState } from "@/lib/types";

interface Props {
  pack: ThemePack;
  progress: DailyProgress;
  savedFronts: Set<string>;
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
  onSaveCard,
  onUpdateProgress,
  onNextStep,
}: Props) {
  const w = pack.content.writing;
  const [state, setState] = useState<WritingState>(progress.writingState);
  const [activeTier, setActiveTier] = useState<"corrected" | "native" | "pro">("native");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setState(progress.writingState);
  }, [pack.id, progress.writingState]);

  const wordCount = state.draft.trim() ? state.draft.trim().split(/\s+/).length : 0;
  const sentenceCount = state.draft
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .filter(Boolean).length;

  const draftLower = state.draft.toLowerCase();

  const handleSubmitCritique = async () => {
    if (state.draft.trim().length < 10) {
      setError("请至少写下 1–2 句完整英文后再提交精批。");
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
      const next: WritingState = { draft: state.draft, critique: data.critique };
      setState(next);
      await onUpdateProgress({ writingState: next, writingDone: true });
    } catch {
      setError("网络请求失败，请检查服务是否正常运行。");
    } finally {
      setLoading(false);
    }
  };

  const insertPhrase = (phrase: string) => {
    const clean = phrase.replace(/\.\.\./g, " ").replace(/\s+/g, " ").trim();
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
      {/* Prompt Card */}
      <div className="paper-card p-5 sm:p-6">
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--accent)]">
          <PenTool className="h-3.5 w-3.5" />
          Step 5 · Micro-Writing & 3-Tier Editorial Critique · 场景微写作
        </div>
        <h3 className="font-editorial mt-2 text-xl font-semibold">{w.promptTitle}</h3>
        <p className="font-editorial mt-1.5 text-sm leading-relaxed text-[var(--text-ink)]">
          {w.promptEn}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{w.promptZh}</p>
        <p className="mt-2 text-xs text-[var(--amber)]">小贴士：{w.contextHint}</p>

        {/* Target phrases tracker */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[var(--text-faint)]">点击可插入 / 鼓励复用：</span>
          {w.targetPhrases.map((phrase) => {
            const firstToken = phrase.toLowerCase().replace(/\.\.\./g, "").trim().split(" ")[0];
            const used = firstToken && draftLower.includes(firstToken);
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

      {/* Editor */}
      <div className="paper-card p-5">
        <textarea
          rows={6}
          value={state.draft}
          onChange={(e) => setState((prev) => ({ ...prev, draft: e.target.value }))}
          placeholder="Write your 3–5 sentences here. Focus on clarity and try weaving in 1–2 expressions from today..."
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

      {/* 3-Tier Critique Result */}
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

          {/* 3-Tier Switcher */}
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

          {/* Inline Highlights */}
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

          {/* One-click FSRS Takeaway Cards */}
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

      <div className="flex justify-end pt-1">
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
  );
}
