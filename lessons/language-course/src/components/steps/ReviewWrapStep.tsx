"use client";

import { useEffect, useState } from "react";
import {
  Award,
  CheckCircle2,
  Flame,
  Layers,
  RotateCw,
  Sparkles,
  Volume2,
} from "lucide-react";
import { previewIntervals } from "@/lib/fsrs";
import { playSpeech } from "@/lib/audio-client";
import type { DailyProgress, FsrsRating, SrsCard, ThemePack } from "@/lib/types";

interface Props {
  pack: ThemePack;
  progress: DailyProgress;
  dueCards: SrsCard[];
  streak: number;
  onReviewCard: (cardId: string, rating: FsrsRating) => Promise<void>;
  onSeedExpressionsToSrs: () => Promise<void>;
  onCompleteCheckin: () => Promise<void>;
  onGoToDashboard: () => void;
}

export function ReviewWrapStep({
  pack,
  progress,
  dueCards,
  streak,
  onReviewCard,
  onSeedExpressionsToSrs,
  onCompleteCheckin,
  onGoToDashboard,
}: Props) {
  const [queue, setQueue] = useState<SrsCard[]>(dueCards.slice(0, 8));
  const [flipped, setFlipped] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    setQueue(dueCards.slice(0, 8));
  }, [dueCards]);

  const current = queue[0];

  const handleRate = async (rating: FsrsRating) => {
    if (!current) return;
    await onReviewCard(current.id, rating);
    setFlipped(false);
    setReviewedCount((n) => n + 1);
    setQueue((prev) => prev.slice(1));
  };

  const handleQuickSeed = async () => {
    setSeeding(true);
    await onSeedExpressionsToSrs();
    setSeeding(false);
  };

  const intervals = current ? previewIntervals(current) : null;

  return (
    <div className="space-y-6">
      {/* Quick FSRS Review Block */}
      <div className="paper-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--accent)]">
              <Layers className="h-3.5 w-3.5" />
              Step 7 · FSRS Quick Consolidation · 科学间隔巩固
            </div>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              快速过一遍今日到期卡片（本轮已完成 {reviewedCount} 张，剩余 {queue.length} 张）。
            </p>
          </div>
          {queue.length === 0 && reviewedCount === 0 && (
            <button
              disabled={seeding}
              onClick={handleQuickSeed}
              className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--amber)]" />
              {seeding ? "生成中..." : `将本课 ${pack.content.expressions.length} 个表达生成复习卡`}
            </button>
          )}
        </div>

        {current ? (
          <div className="mt-5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-6">
            <div className="flex items-center justify-between text-xs text-[var(--text-faint)]">
              <span className="uppercase tracking-wider">{current.cardType}</span>
              <button
                onClick={() => void playSpeech({ text: current.front, rate: 0.96 })}
                className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--accent)]"
              >
                <Volume2 className="h-3.5 w-3.5" /> 发音
              </button>
            </div>

            <div className="py-6 text-center">
              <h3 className="font-editorial text-2xl font-semibold text-[var(--text-ink)]">
                {current.front}
              </h3>

              {flipped ? (
                <div className="mt-5 space-y-2 border-t border-[var(--border-hairline)] pt-4 text-left">
                  <p className="text-base font-medium text-[var(--accent)]">{current.back}</p>
                  {current.exampleEn && (
                    <p className="font-editorial text-sm text-[var(--text-ink)]">
                      “{current.exampleEn}”
                    </p>
                  )}
                  {current.exampleZh && (
                    <p className="text-xs text-[var(--text-muted)]">{current.exampleZh}</p>
                  )}
                  {current.note && (
                    <p className="text-xs text-[var(--text-faint)]">备注：{current.note}</p>
                  )}
                </div>
              ) : (
                <button
                  onClick={() => setFlipped(true)}
                  className="btn-secondary mt-6 inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium"
                >
                  <RotateCw className="h-4 w-4" /> 点击翻面查看释义与例句
                </button>
              )}
            </div>

            {flipped && intervals && (
              <div className="grid grid-cols-4 gap-2 pt-2">
                {(
                  [
                    { r: 1 as const, label: "忘了", tone: "text-[var(--danger)]" },
                    { r: 2 as const, label: "吃力", tone: "text-[var(--amber)]" },
                    { r: 3 as const, label: "记得", tone: "text-[var(--accent)]" },
                    { r: 4 as const, label: "秒答", tone: "text-[var(--text-ink)]" },
                  ] as const
                ).map((btn) => (
                  <button
                    key={btn.r}
                    onClick={() => void handleRate(btn.r)}
                    className="btn-secondary flex flex-col items-center rounded-xl py-2.5 text-center"
                  >
                    <span className={`text-sm font-semibold ${btn.tone}`}>{btn.label}</span>
                    <span className="mt-0.5 text-[11px] text-[var(--text-faint)]">
                      {intervals[btn.r]}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-5 rounded-2xl bg-[var(--accent-soft)] p-5 text-center">
            <CheckCircle2 className="mx-auto h-7 w-7 text-[var(--accent)]" />
            <p className="mt-2 text-sm font-medium text-[var(--text-ink)]">
              {reviewedCount > 0
                ? `太棒了！刚才巩固了 ${reviewedCount} 张记忆卡片。`
                : "当前暂无到期卡片——你可以一键将本课表达加入 FSRS 复习库，明天系统会自动提醒巩固。"}
            </p>
          </div>
        )}
      </div>

      {/* Daily Check-in Settlement Card */}
      <div className="paper-card border-[var(--accent)]/40 p-6 sm:p-7">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--amber-soft)] px-3 py-1 text-xs font-semibold text-[var(--amber)]">
              <Flame className="h-3.5 w-3.5" />
              当前连胜 {streak} 天
            </div>
            <h3 className="font-editorial text-2xl font-semibold">
              {progress.checkedIn ? "今日英语闭环已打卡完成" : "完成今日闭环打卡"}
            </h3>
            <p className="text-sm text-[var(--text-muted)]">
              主题：{pack.title}（{pack.titleZh}）
              {progress.quietMode ? " · 静音保卡模式" : ""}
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {!progress.checkedIn ? (
              <button
                onClick={() => void onCompleteCheckin()}
                className="btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold shadow-sm"
              >
                <Award className="h-4 w-4" />
                完成今日打卡
              </button>
            ) : (
              <button
                onClick={onGoToDashboard}
                className="btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold"
              >
                查看年度热力图与周报 →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
