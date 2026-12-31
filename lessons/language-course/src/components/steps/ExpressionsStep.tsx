"use client";

import { useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  BookOpen,
  Check,
  CheckCircle2,
  Sparkles,
  Volume2,
} from "lucide-react";
import { playSpeech } from "@/lib/audio-client";
import type { DailyProgress, ThemePack } from "@/lib/types";

interface Props {
  pack: ThemePack;
  progress: DailyProgress;
  savedFronts: Set<string>;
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

export function ExpressionsStep({
  pack,
  savedFronts,
  onSaveCard,
  onUpdateProgress,
  onNextStep,
}: Props) {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);

  const primaryVoice = pack.content.listening.speakers[0]?.voice;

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
          note: `${expr.nuanceZh} ${expr.chinglishAvoid}`,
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

  return (
    <div className="space-y-5">
      <div className="paper-card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--accent)]">
            <BookOpen className="h-3.5 w-3.5" />
            Step 3 · Key Idiomatic Expressions · 核心地道表达
          </div>
          <p className="mt-1.5 text-sm text-[var(--text-muted)]">
            掌握今天场景最地道的 {pack.content.expressions.length} 组原生搭配，摆脱中式直译，并在下一步口语和写作中主动用出来。
          </p>
        </div>
        <button
          disabled={savingAll}
          onClick={handleSaveAll}
          className="btn-secondary inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl px-4 py-2 text-xs font-medium sm:self-center"
        >
          <Sparkles className="h-3.5 w-3.5 text-[var(--amber)]" />
          {savingAll ? "收录中..." : "全部加入 FSRS 复习库"}
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {pack.content.expressions.map((expr) => {
          const isSaved = savedFronts.has(expr.phrase.toLowerCase());
          return (
            <article key={expr.id} className="paper-card flex flex-col justify-between p-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-editorial text-xl font-semibold text-[var(--text-ink)]">
                      {expr.phrase}
                    </h3>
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
                    onClick={() => handlePlay(expr.id, expr.phrase.replace(/\[.*?\]/g, ""))}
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

                <div className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--amber-soft)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--amber)]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{expr.chinglishAvoid}</span>
                </div>

                <div className="mt-3.5 rounded-xl bg-[var(--bg-subtle)] p-3.5">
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
                      note: `${expr.nuanceZh} ${expr.chinglishAvoid}`,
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

      <div className="flex justify-end pt-2">
        <button
          onClick={handleComplete}
          className="btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-medium"
        >
          <CheckCircle2 className="h-4 w-4" />
          已掌握表达，进入口语输出 →
        </button>
      </div>
    </div>
  );
}
