"use client";

import { useState } from "react";
import {
  Award,
  BookMarked,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Flame,
  History,
  MessageSquare,
  PenTool,
  RotateCcw,
  Shield,
  TrendingUp,
} from "lucide-react";
import type { CheckinDay, StudyHistoryItem } from "@/lib/types";

export interface DashboardPayload {
  today: string;
  todayCheckedIn: boolean;
  currentStreak: number;
  longestStreak: number;
  streakFreezesLeft: number;
  totalCheckinDays: number;
  totalMinutes: number;
  completedPacksCount: number;
  totalCards: number;
  masteredCards: number;
  dueCards: number;
  weekly: {
    activeDays: number;
    minutes: number;
    reviews: number;
    dimensions: {
      listening: number;
      reading: number;
      speaking: number;
      writing: number;
      review: number;
    };
  };
  heatmap: Array<{
    date: string;
    level: 0 | 1 | 2 | 3 | 4;
    minutes: number;
    steps: number;
    usedFreeze: boolean;
  }>;
  recentCheckins: CheckinDay[];
}

interface Props {
  data: DashboardPayload;
  history: StudyHistoryItem[];
  onUseFreeze: () => Promise<string>;
  onReviewPack: (packId: string) => void;
}

const HEATMAP_STYLES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "bg-[var(--bg-subtle)]",
  1: "bg-[#c9e8de] dark:bg-[#193b32]",
  2: "bg-[#89cbb6] dark:bg-[#225c4d]",
  3: "bg-[#3fa388] dark:bg-[#2f816c]",
  4: "bg-[#136f5b] dark:bg-[#3fb393]",
};

export function DashboardView({ data, history, onUseFreeze, onReviewPack }: Props) {
  const [freezeMsg, setFreezeMsg] = useState<string | null>(null);
  const [busyFreeze, setBusyFreeze] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(history[0]?.id ?? null);
  const [selectedDateFilter, setSelectedDateFilter] = useState<string | null>(null);

  const handleFreeze = async () => {
    setBusyFreeze(true);
    const msg = await onUseFreeze();
    setFreezeMsg(msg);
    setBusyFreeze(false);
  };

  const columns: DashboardPayload["heatmap"][] = [];
  for (let i = 0; i < data.heatmap.length; i += 7) {
    columns.push(data.heatmap.slice(i, i + 7));
  }

  const dims = [
    { label: "精听理解 Listening", value: data.weekly.dimensions.listening, hint: "本周精听均分" },
    { label: "深度精读 Reading", value: data.weekly.dimensions.reading, hint: "本周精读理解均分" },
    { label: "情景口语 Speaking", value: data.weekly.dimensions.speaking, hint: "本周口语复盘/独白均分" },
    { label: "实战写作 Writing", value: data.weekly.dimensions.writing, hint: "本周三层精批均分" },
    { label: "间隔巩固 Review", value: data.weekly.dimensions.review, hint: `本周完成 ${data.weekly.reviews} 次卡片复习` },
  ];

  const weeklySummary =
    data.weekly.activeDays >= 5
      ? `本周已坚持打卡 ${data.weekly.activeDays} 天，累计沉浸 ${data.weekly.minutes} 分钟。输出节奏非常稳健，你的英语语感正在快速回暖！`
      : data.weekly.activeDays >= 2
        ? `本周已完成 ${data.weekly.activeDays} 天打卡（${data.weekly.minutes} 分钟），再坚持几天就能把每日微习惯彻底固化。`
        : "新的一周刚开始！完成今天 25 分钟听说读写闭环，就能点亮你的第一格热力图，并在下方永久留存你的口语和写作档案。";

  const visibleHistory = selectedDateFilter
    ? history.filter((h) => h.date === selectedDateFilter)
    : history;

  return (
    <div className="space-y-6">
      {/* Top 4 KPI Cards */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="paper-card p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-faint)]">
            <span>当前连续打卡</span>
            <Flame className="h-4 w-4 text-[var(--amber)]" />
          </div>
          <div className="font-editorial mt-2 text-3xl font-bold text-[var(--text-ink)]">
            {data.currentStreak}{" "}
            <span className="font-sans text-sm font-normal text-[var(--text-muted)]">天</span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-faint)]">
            历史最长 {data.longestStreak} 天 · 累计 {data.totalCheckinDays} 天
          </p>
        </div>

        <div className="paper-card p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-faint)]">
            <span>本月免断卡盾牌</span>
            <Shield className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <div className="font-editorial mt-2 text-3xl font-bold text-[var(--text-ink)]">
            {data.streakFreezesLeft}{" "}
            <span className="font-sans text-sm font-normal text-[var(--text-muted)]">/ 2 张</span>
          </div>
          <div className="mt-1.5 flex items-center justify-between">
            <span className="text-[11px] text-[var(--text-faint)]">漏打昨日可补救</span>
            <button
              disabled={busyFreeze || data.streakFreezesLeft <= 0}
              onClick={() => void handleFreeze()}
              className="text-[11px] font-medium text-[var(--accent)] hover:underline disabled:opacity-40"
            >
              保护昨日
            </button>
          </div>
        </div>

        <div className="paper-card p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-faint)]">
            <span>沉淀地道表达</span>
            <BookMarked className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <div className="font-editorial mt-2 text-3xl font-bold text-[var(--text-ink)]">
            {data.totalCards}{" "}
            <span className="font-sans text-sm font-normal text-[var(--text-muted)]">张卡</span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-faint)]">
            已长期掌握 {data.masteredCards} 张 · 今日到期 {data.dueCards} 张
          </p>
        </div>

        <div className="paper-card p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-faint)]">
            <span>累计专注时长</span>
            <Clock className="h-4 w-4 text-[var(--amber)]" />
          </div>
          <div className="font-editorial mt-2 text-3xl font-bold text-[var(--text-ink)]">
            {data.totalMinutes}{" "}
            <span className="font-sans text-sm font-normal text-[var(--text-muted)]">分钟</span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-faint)]">
            已通关 {data.completedPacksCount} 套真实场景主题包
          </p>
        </div>
      </div>

      {freezeMsg && (
        <div className="rounded-xl bg-[var(--accent-soft)] px-4 py-2.5 text-xs font-medium text-[var(--accent)]">
          {freezeMsg}
        </div>
      )}

      {/* 24-Week Interactive Heatmap */}
      <section className="paper-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
              <Calendar className="h-3.5 w-3.5" />
              24 周打卡热力图
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              点击任意有颜色的日期格子，可在下方筛选查看当天的完整学习档案。
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-faint)]">
            <span>少</span>
            {([0, 1, 2, 3, 4] as const).map((lv) => (
              <span key={lv} className={`h-3 w-3 rounded-[3px] ${HEATMAP_STYLES[lv]}`} />
            ))}
            <span>全闭环</span>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto pb-1">
          <div className="inline-flex gap-1.5">
            {columns.map((col, cIdx) => (
              <div key={cIdx} className="flex flex-col gap-1.5">
                {col.map((cell) => {
                  const isSelected = selectedDateFilter === cell.date;
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onClick={() =>
                        setSelectedDateFilter((curr) => (curr === cell.date ? null : cell.date))
                      }
                      title={`${cell.date} · ${
                        cell.usedFreeze
                          ? "使用保卡盾"
                          : cell.steps > 0
                            ? `完成 ${cell.steps}/6 课节 · ${cell.minutes} 分钟`
                            : "未打卡"
                      }`}
                      className={`h-3.5 w-3.5 rounded-[3px] transition-transform hover:scale-125 ${
                        cell.usedFreeze ? "bg-[var(--amber)]/75" : HEATMAP_STYLES[cell.level]
                      } ${isSelected ? "ring-2 ring-[var(--text-ink)]" : ""}`}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Weekly 4D Balance + Reflection */}
      <div className="grid gap-5 lg:grid-cols-5">
        <section className="paper-card p-5 sm:p-6 lg:col-span-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
            <TrendingUp className="h-3.5 w-3.5" />
            本周听说读写 + 复习 五维均衡度
          </div>
          <div className="mt-4 space-y-4">
            {dims.map((d) => (
              <div key={d.label}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-ink)]">{d.label}</span>
                  <span className="font-mono-soft text-[var(--text-muted)]">
                    {d.value > 0 ? `${d.value} / 100` : "本周待练"}
                  </span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-all duration-500"
                    style={{ width: `${Math.max(4, d.value)}%` }}
                  />
                </div>
                <p className="mt-1 text-[11px] text-[var(--text-faint)]">{d.hint}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="paper-card flex flex-col justify-between p-5 sm:p-6 lg:col-span-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--amber)]">
              <Award className="h-3.5 w-3.5" />
              本周复盘小结
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[var(--text-ink)]">{weeklySummary}</p>
            <div className="mt-5 grid grid-cols-3 gap-2 rounded-xl bg-[var(--bg-subtle)] p-3.5 text-center">
              <div>
                <div className="font-editorial text-xl font-bold">{data.weekly.activeDays}</div>
                <div className="text-[11px] text-[var(--text-faint)]">活跃天数</div>
              </div>
              <div>
                <div className="font-editorial text-xl font-bold">{data.weekly.minutes}</div>
                <div className="text-[11px] text-[var(--text-faint)]">沉浸分钟</div>
              </div>
              <div>
                <div className="font-editorial text-xl font-bold">{data.weekly.reviews}</div>
                <div className="text-[11px] text-[var(--text-faint)]">卡片巩固</div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Full Clickable Study History & Review Archive */}
      <section className="paper-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
              <History className="h-3.5 w-3.5" />
              学习历史档案 · 回看口语对话与写作批改
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              每次练习的口语对话记录、AI 纠错点评、英文写作草稿与三层改写都会自动归档在这里，随时点开复盘或整课重练。
            </p>
          </div>
          {selectedDateFilter && (
            <button
              onClick={() => setSelectedDateFilter(null)}
              className="btn-secondary rounded-lg px-3 py-1 text-xs"
            >
              正在筛选 {selectedDateFilter} · 显示全部
            </button>
          )}
        </div>

        {visibleHistory.length === 0 ? (
          <div className="mt-5 rounded-xl bg-[var(--bg-subtle)] p-8 text-center text-sm text-[var(--text-muted)]">
            {selectedDateFilter
              ? `${selectedDateFilter} 当天暂无详细学习档案。`
              : "暂无历史学习记录——去「今日闭环」完成任意一个环节后，这里就会实时记录你的每一次听力、口语和写作足迹。"}
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {visibleHistory.map((item) => {
              const isOpen = expandedId === item.id;
              const userTurns = item.speakingState.messages.filter((m) => m.role === "user");
              return (
                <div
                  key={item.id}
                  className="overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/60"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : item.id)}
                      className="flex flex-1 items-center gap-3 text-left"
                    >
                      <span className="font-mono-soft shrink-0 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] border border-[var(--border-hairline)]">
                        {item.date}
                      </span>
                      <div className="min-w-0">
                        <div className="font-editorial truncate text-sm font-semibold text-[var(--text-ink)] sm:text-base">
                          {item.packTitle}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                          <span>{item.packTitleZh}</span>
                          <span>·</span>
                          <span>
                            {item.completedSteps}/6 课节 · {item.minutesSpent} 分钟
                            {item.readingDone ? ` · 精读 ${item.readingState?.score || 85}分` : ""}
                          </span>
                          {item.checkedIn && (
                            <span className="font-medium text-[var(--accent)]">· 已打卡</span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => onReviewPack(item.packId)}
                        className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> 重练此课
                      </button>
                      <button
                        onClick={() => setExpandedId(isOpen ? null : item.id)}
                        className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                        aria-label="展开详情"
                      >
                        {isOpen ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="grid gap-4 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:grid-cols-2 sm:p-5">
                      {/* Speaking Snapshot */}
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-ink)]">
                          <span className="inline-flex items-center gap-1.5">
                            <MessageSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
                            口语练习记录
                          </span>
                          {(item.speakingState.feedback || item.speakingState.monologueFeedback) && (
                            <span className="font-mono-soft text-[var(--accent)]">
                              得分{" "}
                              {item.speakingState.feedback?.overallScore ??
                                item.speakingState.monologueFeedback?.score}
                            </span>
                          )}
                        </div>
                        {userTurns.length > 0 || item.speakingState.monologueTranscript ? (
                          <div className="space-y-2 rounded-xl bg-[var(--bg-subtle)] p-3.5 text-xs leading-relaxed">
                            {item.speakingState.messages.slice(0, 6).map((m, idx) => (
                              <p key={idx}>
                                <strong className="mr-1.5 text-[var(--accent)]">
                                  {m.role === "assistant" ? "Partner:" : "You:"}
                                </strong>
                                <span className="font-editorial text-[var(--text-ink)]">
                                  {m.content}
                                </span>
                              </p>
                            ))}
                            {item.speakingState.feedback?.fluencyNote && (
                              <p className="border-t border-[var(--border-hairline)] pt-2 text-[var(--text-muted)]">
                                复盘点评：{item.speakingState.feedback.fluencyNote}
                              </p>
                            )}
                            {item.speakingState.monologueTranscript && (
                              <div className="border-t border-[var(--border-hairline)] pt-2">
                                <div className="text-[11px] font-medium text-[var(--amber)]">
                                  60 秒独白记录
                                  {item.speakingState.monologueFeedback
                                    ? `（${item.speakingState.monologueFeedback.score} 分）`
                                    : ""}
                                  ：
                                </div>
                                <p className="font-editorial mt-0.5 text-[var(--text-ink)]">
                                  {item.speakingState.monologueTranscript}
                                </p>
                              </div>
                            )}
                          </div>
                        ) : (
                          <p className="rounded-xl bg-[var(--bg-subtle)] p-3.5 text-xs text-[var(--text-faint)]">
                            {item.quietMode ? "当天使用静音保卡模式，跳过口语。" : "当天未记录口语对话。"}
                          </p>
                        )}
                      </div>

                      {/* Writing Snapshot */}
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-ink)]">
                          <span className="inline-flex items-center gap-1.5">
                            <PenTool className="h-3.5 w-3.5 text-[var(--accent)]" />
                            微写作与 AI 改写记录
                          </span>
                          {item.writingState.critique && (
                            <span className="font-mono-soft text-[var(--accent)]">
                              得分 {item.writingState.critique.score}
                            </span>
                          )}
                        </div>
                        {item.writingState.draft ? (
                          <div className="space-y-2.5 rounded-xl bg-[var(--bg-subtle)] p-3.5 text-xs leading-relaxed">
                            <div>
                              <div className="text-[11px] font-medium text-[var(--text-faint)]">
                                你的原文：
                              </div>
                              <p className="font-editorial mt-0.5 text-[var(--text-ink)]">
                                {item.writingState.draft}
                              </p>
                            </div>
                            {item.writingState.critique && (
                              <div className="border-t border-[var(--border-hairline)] pt-2">
                                <div className="text-[11px] font-medium text-[var(--accent)]">
                                  AI 地道自然版：
                                </div>
                                <p className="font-editorial mt-0.5 text-[var(--text-ink)]">
                                  {item.writingState.critique.nativeVersion}
                                </p>
                              </div>
                            )}
                          </div>
                        ) : (
                          <p className="rounded-xl bg-[var(--bg-subtle)] p-3.5 text-xs text-[var(--text-faint)]">
                            当天未提交英文写作草稿。
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
