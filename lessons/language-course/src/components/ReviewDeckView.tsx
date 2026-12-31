"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Layers,
  Plus,
  RotateCw,
  Search,
  Trash2,
  Volume2,
} from "lucide-react";
import { previewIntervals } from "@/lib/fsrs";
import { playSpeech } from "@/lib/audio-client";
import type { FsrsRating, SrsCard } from "@/lib/types";

interface Props {
  cards: SrsCard[];
  dueCards: SrsCard[];
  onReviewCard: (cardId: string, rating: FsrsRating) => Promise<void>;
  onCreateCard: (card: {
    front: string;
    back: string;
    exampleEn: string;
    note: string;
    cardType: SrsCard["cardType"];
  }) => Promise<void>;
  onDeleteCard: (cardId: string) => Promise<void>;
}

const TYPE_LABELS: Record<SrsCard["cardType"], string> = {
  expression: "地道表达",
  mistake: "口语/语法纠错",
  writing: "写作升级",
  vocab: "生词搭配",
};

export function ReviewDeckView({
  cards,
  dueCards,
  onReviewCard,
  onCreateCard,
  onDeleteCard,
}: Props) {
  const [tab, setTab] = useState<"queue" | "manage">("queue");
  const [flipped, setFlipped] = useState(false);
  const [search, setSearch] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [newFront, setNewFront] = useState("");
  const [newBack, setNewBack] = useState("");
  const [newExample, setNewExample] = useState("");
  const [newNote, setNewNote] = useState("");

  const activeCard = dueCards[0];
  const intervals = activeCard ? previewIntervals(activeCard) : null;

  useEffect(() => {
    setFlipped(false);
  }, [activeCard?.id]);

  // Keyboard shortcuts for fast desktop review
  useEffect(() => {
    if (tab !== "queue" || !activeCard) return;
    const handler = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.code === "Space" && !flipped) {
        e.preventDefault();
        setFlipped(true);
      } else if (flipped && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        void onReviewCard(activeCard.id, Number(e.key) as FsrsRating);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [tab, activeCard, flipped, onReviewCard]);

  const handleAddCard = async () => {
    if (!newFront.trim() || !newBack.trim()) return;
    await onCreateCard({
      front: newFront.trim(),
      back: newBack.trim(),
      exampleEn: newExample.trim(),
      note: newNote.trim(),
      cardType: "vocab",
    });
    setNewFront("");
    setNewBack("");
    setNewExample("");
    setNewNote("");
    setShowAdd(false);
  };

  const filteredCards = cards.filter((c) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      c.front.toLowerCase().includes(q) ||
      c.back.toLowerCase().includes(q) ||
      c.exampleEn.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="paper-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
            <Layers className="h-3.5 w-3.5" />
            FSRS Spaced Repetition · 科学间隔复习台
          </div>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            共收录 <strong>{cards.length}</strong> 张卡片 · 当前到期{" "}
            <strong className="text-[var(--accent)]">{dueCards.length}</strong> 张（支持键盘空格翻面，数字键 1–4 评分）。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-xl bg-[var(--bg-subtle)] p-1">
            <button
              onClick={() => setTab("queue")}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === "queue"
                  ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                  : "text-[var(--text-muted)]"
              }`}
            >
              到期复习 ({dueCards.length})
            </button>
            <button
              onClick={() => setTab("manage")}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === "manage"
                  ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                  : "text-[var(--text-muted)]"
              }`}
            >
              卡片库 ({cards.length})
            </button>
          </div>
          <button
            onClick={() => {
              setTab("manage");
              setShowAdd((v) => !v);
            }}
            className="btn-primary inline-flex items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" /> 新增卡片
          </button>
        </div>
      </div>

      {/* Due Review Queue */}
      {tab === "queue" && (
        <div>
          {activeCard ? (
            <div className="paper-card mx-auto max-w-2xl p-6 sm:p-8">
              <div className="flex items-center justify-between text-xs text-[var(--text-faint)]">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent)]">
                    {TYPE_LABELS[activeCard.cardType]}
                  </span>
                  {activeCard.sourcePackTitle && (
                    <span>来源：{activeCard.sourcePackTitle}</span>
                  )}
                </div>
                <button
                  onClick={() => void playSpeech({ text: activeCard.front, rate: 0.95 })}
                  className="btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
                >
                  <Volume2 className="h-3.5 w-3.5" /> 发音
                </button>
              </div>

              <div className="py-10 text-center">
                <h2 className="font-editorial text-2xl font-semibold leading-snug sm:text-3xl">
                  {activeCard.front}
                </h2>
                {!flipped && (
                  <p className="mt-3 text-xs text-[var(--text-faint)]">
                    先在脑中回想它的含义并试着口头造一个句子，再翻面核对
                  </p>
                )}
              </div>

              {flipped ? (
                <div className="space-y-5 border-t border-[var(--border-hairline)] pt-5">
                  <div className="space-y-2">
                    <p className="text-lg font-semibold text-[var(--accent)]">{activeCard.back}</p>
                    {activeCard.exampleEn && (
                      <div className="flex items-start justify-between gap-2 rounded-xl bg-[var(--bg-subtle)] p-3.5">
                        <div>
                          <p className="font-editorial text-sm text-[var(--text-ink)]">
                            “{activeCard.exampleEn}”
                          </p>
                          {activeCard.exampleZh && (
                            <p className="mt-1 text-xs text-[var(--text-muted)]">
                              {activeCard.exampleZh}
                            </p>
                          )}
                        </div>
                        <button
                          onClick={() =>
                            void playSpeech({ text: activeCard.exampleEn, rate: 0.96 })
                          }
                          className="shrink-0 p-1 text-[var(--text-muted)] hover:text-[var(--accent)]"
                        >
                          <Volume2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                    {activeCard.note && (
                      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                        笔记：{activeCard.note}
                      </p>
                    )}
                  </div>

                  {intervals && (
                    <div className="grid grid-cols-4 gap-2.5">
                      {(
                        [
                          { r: 1 as const, label: "1 忘了", tone: "text-[var(--danger)]" },
                          { r: 2 as const, label: "2 吃力", tone: "text-[var(--amber)]" },
                          { r: 3 as const, label: "3 记得", tone: "text-[var(--accent)]" },
                          { r: 4 as const, label: "4 秒答", tone: "text-[var(--text-ink)]" },
                        ] as const
                      ).map((b) => (
                        <button
                          key={b.r}
                          onClick={() => void onReviewCard(activeCard.id, b.r)}
                          className="btn-secondary flex flex-col items-center rounded-xl py-3"
                        >
                          <span className={`text-sm font-semibold ${b.tone}`}>{b.label}</span>
                          <span className="mt-0.5 text-[11px] text-[var(--text-faint)]">
                            {intervals[b.r]}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex justify-center">
                  <button
                    onClick={() => setFlipped(true)}
                    className="btn-primary inline-flex items-center gap-2 rounded-xl px-7 py-3 text-sm font-medium"
                  >
                    <RotateCw className="h-4 w-4" /> 显示答案（Space）
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="paper-card mx-auto max-w-xl p-10 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-[var(--accent)]" />
              <h3 className="font-editorial mt-3 text-xl font-semibold">今日到期卡片已全部清空</h3>
              <p className="mt-1.5 text-sm text-[var(--text-muted)]">
                继续完成每日闭环学习时，顺手把觉得地道的表达和 AI 改写出的错句点「加入 FSRS」，它们会按遗忘曲线自动排期出现在这里。
              </p>
            </div>
          )}
        </div>
      )}

      {/* Card Management Tab */}
      {tab === "manage" && (
        <div className="space-y-4">
          {showAdd && (
            <div className="paper-card space-y-3 border-[var(--accent)]/40 p-5">
              <div className="text-sm font-semibold">手动新增复习卡片</div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  value={newFront}
                  onChange={(e) => setNewFront(e.target.value)}
                  placeholder="英文表达 / 短语 / 句型（正面）"
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
                />
                <input
                  value={newBack}
                  onChange={(e) => setNewBack(e.target.value)}
                  placeholder="中文含义 / 核心用法（背面）"
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
                />
                <input
                  value={newExample}
                  onChange={(e) => setNewExample(e.target.value)}
                  placeholder="自然英文例句（可选）"
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
                />
                <input
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="语境备注 / 避坑提醒（可选）"
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setShowAdd(false)}
                  className="btn-secondary rounded-xl px-4 py-1.5 text-xs"
                >
                  取消
                </button>
                <button
                  onClick={() => void handleAddCard()}
                  className="btn-primary rounded-xl px-4 py-1.5 text-xs font-medium"
                >
                  保存卡片
                </button>
              </div>
            </div>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--text-faint)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索已收录的表达、例句或中文释义..."
              className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2.5 pr-4 pl-10 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>

          {filteredCards.length === 0 ? (
            <div className="paper-card p-8 text-center text-sm text-[var(--text-muted)]">
              暂无匹配的卡片。去今日闭环中收藏几个表达，或点击上方「新增卡片」。
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {filteredCards.map((c) => {
                const isDue = new Date(c.due) <= new Date();
                return (
                  <div key={c.id} className="paper-card flex flex-col justify-between p-4">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                          {TYPE_LABELS[c.cardType]}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[11px] ${
                              isDue ? "font-semibold text-[var(--amber)]" : "text-[var(--text-faint)]"
                            }`}
                          >
                            {isDue ? "待复习" : `间隔 ${c.scheduledDays} 天`}
                          </span>
                          <button
                            onClick={() => void playSpeech({ text: c.front, rate: 0.96 })}
                            className="p-1 text-[var(--text-muted)] hover:text-[var(--accent)]"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => void onDeleteCard(c.id)}
                            className="p-1 text-[var(--text-faint)] hover:text-[var(--danger)]"
                            title="删除卡片"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <h4 className="font-editorial mt-2 text-base font-semibold">{c.front}</h4>
                      <p className="mt-0.5 text-xs text-[var(--accent)]">{c.back}</p>
                      {c.exampleEn && (
                        <p className="font-editorial mt-1.5 text-xs text-[var(--text-muted)]">
                          “{c.exampleEn}”
                        </p>
                      )}
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-faint)]">
                      <span>已复习 {c.reps} 次</span>
                      <span>稳定度 S={c.stability.toFixed(1)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
