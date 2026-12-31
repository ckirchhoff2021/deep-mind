"use client";

import { useState } from "react";
import { ArrowRight, Clock, Loader2, Sparkles, Wand2 } from "lucide-react";
import type { CefrLevel, PackCategory, ThemePack } from "@/lib/types";

interface Props {
  packs: ThemePack[];
  activePackId: string;
  onSelectPack: (packId: string) => void;
  onPackCreated: (pack: ThemePack) => void;
}

const CATEGORY_LABELS: Record<PackCategory | "all", string> = {
  all: "全部场景",
  tech: "技术沟通",
  workplace: "职场协作",
  daily: "日常流利",
  custom: "专属定制",
};

const QUICK_IDEAS = [
  "明天要给海外团队做英文周会汇报",
  "和美国客户澄清一个 API 迁移方案的兼容风险",
  "全英文面试中被问到最有挑战性的架构项目",
  "海外出差在酒店办理提前入住并询问附近健身房",
];

export function PackLibraryView({
  packs,
  activePackId,
  onSelectPack,
  onPackCreated,
}: Props) {
  const [filter, setFilter] = useState<PackCategory | "all">("all");
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState<CefrLevel>("B2");
  const [category, setCategory] = useState<PackCategory>("workplace");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered =
    filter === "all" ? packs : packs.filter((p) => p.category === filter);

  const handleGenerate = async () => {
    if (topic.trim().length < 3) {
      setError("请描述一下你想要练习的真实场景（至少 3 个字）。");
      return;
    }
    setError(null);
    setGenerating(true);
    try {
      const res = await fetch("/api/packs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: topic.trim(), level, category }),
      });
      const data = (await res.json()) as { pack?: ThemePack; error?: string };
      if (!res.ok || !data.pack) {
        setError(data.error || "生成失败，请稍后重试。");
        return;
      }
      setTopic("");
      onPackCreated(data.pack);
    } catch {
      setError("请求超时或网络异常，请稍后再试。");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Custom On-Demand Pack Generator */}
      <section className="paper-card border-[var(--accent)]/35 p-5 sm:p-6">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
          <Wand2 className="h-3.5 w-3.5" />
          On-Demand Scenario Studio · 按需定制专属主题包
        </div>
        <h2 className="font-editorial mt-1.5 text-2xl font-semibold">
          为你的真实工作或生活需求，即时生成一套 25 分钟听说读写闭环课
        </h2>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          输入任何近期要面对的英文场景，AI 自动生成精听对话、深度精读文章、地道表达、四阶口语训练与句型热身+微写作任务（每节均支持单独一键刷新）。
        </p>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleGenerate();
            }}
            placeholder="例如：明天下午给海外产品总监汇报 Q4 技术路线图..."
            className="flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
          <div className="flex gap-2">
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value as CefrLevel)}
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5 text-xs font-medium outline-none"
            >
              <option value="B1">B1 巩固</option>
              <option value="B1+">B1+ 进阶</option>
              <option value="B2">B2 职场流利</option>
              <option value="B2+">B2+ 专业地道</option>
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as PackCategory)}
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5 text-xs font-medium outline-none"
            >
              <option value="workplace">职场协作</option>
              <option value="tech">技术沟通</option>
              <option value="daily">日常流利</option>
              <option value="custom">专属定制</option>
            </select>
            <button
              disabled={generating}
              onClick={() => void handleGenerate()}
              className="btn-primary inline-flex shrink-0 items-center gap-1.5 rounded-xl px-5 py-2.5 text-sm font-medium"
            >
              {generating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> 生成中...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" /> 生成主题包
                </>
              )}
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[var(--text-faint)]">灵感速填：</span>
          {QUICK_IDEAS.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => setTopic(idea)}
              className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] text-[var(--text-muted)] transition hover:text-[var(--text-ink)]"
            >
              {idea}
            </button>
          ))}
        </div>

        {error && <p className="mt-2.5 text-xs text-[var(--danger)]">{error}</p>}
      </section>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(["all", "tech", "workplace", "daily", "custom"] as const).map((cat) => (
            <button
              key={cat}
              onClick={() => setFilter(cat)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                filter === cat
                  ? "bg-[var(--accent)] text-white"
                  : "bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-hairline)] hover:text-[var(--text-ink)]"
              }`}
            >
              {CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>
        <span className="text-xs text-[var(--text-faint)]">共 {filtered.length} 套主题闭环包</span>
      </div>

      {/* Pack Grid */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {filtered.map((pack) => {
          const isCurrent = pack.id === activePackId;
          return (
            <article
              key={pack.id}
              className={`paper-card flex flex-col justify-between p-5 transition hover:border-[var(--border-strong)] ${
                isCurrent ? "ring-2 ring-[var(--accent)]" : ""
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                      {pack.level}
                    </span>
                    <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                      {CATEGORY_LABELS[pack.category]}
                    </span>
                    {!pack.isSeed && (
                      <span className="rounded-md bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--amber)]">
                        AI 定制
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs text-[var(--text-faint)]">
                    <Clock className="h-3 w-3" /> {pack.durationMin}m
                  </span>
                </div>

                <h3 className="font-editorial mt-3 text-lg font-semibold leading-snug">
                  {pack.title}
                </h3>
                <p className="mt-0.5 text-sm font-medium text-[var(--accent)]">{pack.titleZh}</p>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
                  {pack.contextNote}
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[var(--border-hairline)] pt-3.5">
                <span className="text-[11px] text-[var(--text-faint)]">
                  {pack.content.listening.lines.length} 句精听 ·{" "}
                  {pack.content.reading?.paragraphs.length || 3} 段精读 ·{" "}
                  {pack.content.expressions.length} 组表达
                </span>
                <button
                  onClick={() => onSelectPack(pack.id)}
                  className={`inline-flex items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-medium transition ${
                    isCurrent ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "btn-primary"
                  }`}
                >
                  {isCurrent ? "正在学习中" : "设为今日练习"}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
