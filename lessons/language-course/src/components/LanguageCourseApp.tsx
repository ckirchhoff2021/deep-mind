"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  BookOpen,
  BookOpenText,
  Check,
  Compass,
  Flame,
  Headphones,
  Layers,
  Loader2,
  Lock,
  Mic,
  Moon,
  PenTool,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
  VolumeX,
} from "lucide-react";
import { VocabStep } from "./steps/VocabStep";
import { ListeningStep } from "./steps/ListeningStep";
import { ReadingStep } from "./steps/ReadingStep";
import { ExpressionsStep } from "./steps/ExpressionsStep";
import { SpeakingStep } from "./steps/SpeakingStep";
import { WritingStep } from "./steps/WritingStep";
import { ReviewWrapStep } from "./steps/ReviewWrapStep";
import { PackLibraryView } from "./PackLibraryView";
import { ReviewDeckView } from "./ReviewDeckView";
import { DashboardView, type DashboardPayload } from "./DashboardView";
import { SettingsView } from "./SettingsView";
import { stopAllAudio } from "@/lib/audio-client";
import type {
  AppSettings,
  DailyProgress,
  DailyVocabSession,
  DailyVocabWordState,
  FsrsRating,
  RefreshableSection,
  SrsCard,
  StudyHistoryItem,
  ThemePack,
} from "@/lib/types";

type NavTab = "today" | "library" | "review" | "dashboard" | "settings";
type StudyStep = 1 | 2 | 3 | 4 | 5 | 6 | 7;

interface InitialData {
  packs: ThemePack[];
  todayPack: ThemePack;
  todayProgress: DailyProgress;
  dailyVocab: DailyVocabSession;
  cards: SrsCard[];
  dueCards: SrsCard[];
  dashboard: DashboardPayload;
  history: StudyHistoryItem[];
  settings: AppSettings;
  voices: Array<{ id: string; label: string }>;
}

const CATEGORY_ZH: Record<ThemePack["category"], string> = {
  daily: "日常流利",
  workplace: "职场沟通",
  tech: "技术专题",
  custom: "AI 今日定制",
};

const SECTION_ZH: Record<RefreshableSection, string> = {
  listening: "精听三步",
  reading: "深度精读",
  expressions: "地道表达",
  speaking: "口语强化",
  writing: "实战写作",
};

export function LanguageCourseApp({ initial }: { initial: InitialData }) {
  const [nav, setNav] = useState<NavTab>("today");
  const [step, setStep] = useState<StudyStep>(1);
  const [dark, setDark] = useState(false);

  const [packs, setPacks] = useState<ThemePack[]>(initial.packs);
  const [activePack, setActivePack] = useState<ThemePack>(initial.todayPack);
  const [progress, setProgress] = useState<DailyProgress>(initial.todayProgress);
  const [dailyVocab, setDailyVocab] = useState<DailyVocabSession>(initial.dailyVocab);
  const [cards, setCards] = useState<SrsCard[]>(initial.cards);
  const [dueCards, setDueCards] = useState<SrsCard[]>(initial.dueCards);
  const [dashboard, setDashboard] = useState<DashboardPayload>(initial.dashboard);
  const [history, setHistory] = useState<StudyHistoryItem[]>(initial.history);
  const [settings, setSettings] = useState<AppSettings>(initial.settings);

  const [generatingFresh, setGeneratingFresh] = useState(false);
  const [autoGenerating, setAutoGenerating] = useState(false);
  const [pendingAutoDaily, setPendingAutoDaily] = useState<{
    pack: ThemePack;
    progress: DailyProgress;
    vocab?: DailyVocabSession;
  } | null>(null);
  const [refreshingSection, setRefreshingSection] = useState<RefreshableSection | null>(null);
  const [sectionVersions, setSectionVersions] = useState<Record<RefreshableSection, number>>({
    listening: 0,
    reading: 0,
    expressions: 0,
    speaking: 0,
    writing: 0,
  });
  const [toast, setToast] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(!initial.settings.passcodeEnabled);
  const [passInput, setPassInput] = useState("");
  const [passError, setPassError] = useState<string | null>(null);

  const sessionStartRef = useRef<number>(Date.now());
  const autoDailyTriggeredRef = useRef(false);
  const userInteractedRef = useRef(false);

  useEffect(() => {
    const savedTheme = localStorage.getItem("language-course-theme");
    const prefersDark =
      savedTheme === "dark" ||
      (!savedTheme && window.matchMedia("(prefers-color-scheme: dark)").matches);
    setDark(prefersDark);
    document.documentElement.classList.toggle("dark", prefersDark);

    if (initial.settings.passcodeEnabled && sessionStorage.getItem("language-course-unlocked") === "1") {
      setUnlocked(true);
    }
  }, [initial.settings.passcodeEnabled]);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("language-course-theme", next ? "dark" : "light");
  };

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3600);
  }, []);

  const savedFronts = useMemo(
    () => new Set(cards.map((c) => c.front.toLowerCase())),
    [cards]
  );

  const refreshDashboardAndHistory = useCallback(async () => {
    const [dashRes, histRes] = await Promise.all([
      fetch("/api/dashboard"),
      fetch("/api/history"),
    ]);
    if (dashRes.ok) {
      setDashboard((await dashRes.json()) as DashboardPayload);
    }
    if (histRes.ok) {
      const h = (await histRes.json()) as { history: StudyHistoryItem[] };
      setHistory(h.history);
    }
  }, []);

  const refreshCards = useCallback(async () => {
    const [allRes, dueRes] = await Promise.all([
      fetch("/api/srs?filter=all"),
      fetch("/api/srs?filter=due"),
    ]);
    if (allRes.ok) {
      const d = (await allRes.json()) as { cards: SrsCard[] };
      setCards(d.cards);
    }
    if (dueRes.ok) {
      const d = (await dueRes.json()) as { cards: SrsCard[] };
      setDueCards(d.cards);
    }
  }, []);

  const applyAutoDailyPayload = useCallback(
    (payload: { pack: ThemePack; progress: DailyProgress; vocab?: DailyVocabSession }) => {
      stopAllAudio();
      setPacks((prev) => [payload.pack, ...prev.filter((p) => p.id !== payload.pack.id)]);
      setActivePack(payload.pack);
      setProgress(payload.progress);
      if (payload.vocab) setDailyVocab(payload.vocab);
      setPendingAutoDaily(null);
      setStep(1);
      setNav("today");
      showToast(`已切换到今日专属新课：${payload.pack.titleZh}`);
    },
    [showToast]
  );

  const triggerAutoDaily = useCallback(
    async (force = false) => {
      if (autoGenerating) return;
      setAutoGenerating(true);
      try {
        const res = await fetch("/api/packs/auto-daily", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ force }),
        });
        const data = (await res.json()) as {
          generated?: boolean;
          date?: string;
          pack?: ThemePack;
          progress?: DailyProgress;
          vocab?: DailyVocabSession;
          reason?: string;
          error?: string;
        };
        if (data.generated && data.pack && data.progress) {
          setPacks((prev) => [data.pack!, ...prev.filter((p) => p.id !== data.pack!.id)]);
          setSettings((prev) => ({
            ...prev,
            lastAutoGeneratedDate: data.date || dashboard.today,
          }));
          if (!force && userInteractedRef.current) {
            // Avoid interrupting an active study session; let learner switch with one click
            setPendingAutoDaily({
              pack: data.pack,
              progress: data.progress,
              vocab: data.vocab,
            });
            showToast(`今日新课「${data.pack.titleZh}」已备好，可点击顶部横幅随时切换`);
          } else {
            applyAutoDailyPayload({
              pack: data.pack,
              progress: data.progress,
              vocab: data.vocab,
            });
          }
        } else if (force && data.error) {
          showToast(data.error);
        }
      } catch {
        if (force) showToast("自动备课请求超时，请稍后再试");
      } finally {
        setAutoGenerating(false);
      }
    },
    [applyAutoDailyPayload, autoGenerating, dashboard.today, showToast]
  );

  // Automatic daily course generation when enabled and today hasn't been generated yet
  useEffect(() => {
    if (autoDailyTriggeredRef.current) return;
    if (!unlocked) return;
    if (!settings.autoGenerateDaily) return;
    if (settings.lastAutoGeneratedDate === dashboard.today) return;
    autoDailyTriggeredRef.current = true;
    void triggerAutoDaily(false);
  }, [unlocked, settings.autoGenerateDaily, settings.lastAutoGeneratedDate, dashboard.today, triggerAutoDaily]);

  const handleUpdateProgress = useCallback(
    async (patch: Partial<Omit<DailyProgress, "date" | "packId" | "updatedAt">>) => {
      userInteractedRef.current = true;
      const elapsedMins = Math.max(
        progress.minutesSpent,
        Math.round((Date.now() - sessionStartRef.current) / 60000) + 1
      );
      const res = await fetch("/api/progress", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packId: activePack.id,
          patch: { ...patch, minutesSpent: elapsedMins },
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { progress: DailyProgress };
        setProgress(data.progress);
        void refreshCards();
        void refreshDashboardAndHistory();
      }
    },
    [activePack.id, progress.minutesSpent, refreshCards, refreshDashboardAndHistory]
  );

  const handleRefreshSection = useCallback(
    async (section: RefreshableSection) => {
      if (refreshingSection) return;
      userInteractedRef.current = true;
      stopAllAudio();
      setRefreshingSection(section);
      try {
        const res = await fetch(`/api/packs/${activePack.id}/refresh-section`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ section }),
        });
        const data = (await res.json()) as {
          pack?: ThemePack;
          progress?: DailyProgress;
          error?: string;
        };
        if (!res.ok || !data.pack || !data.progress) {
          showToast(data.error || `刷新「${SECTION_ZH[section]}」失败，请稍后重试`);
          return;
        }
        setActivePack(data.pack);
        setPacks((prev) => prev.map((p) => (p.id === data.pack!.id ? data.pack! : p)));
        setProgress(data.progress);
        setSectionVersions((prev) => ({ ...prev, [section]: prev[section] + 1 }));
        void refreshDashboardAndHistory();
        showToast(`已用 AI 刷新「${SECTION_ZH[section]}」内容，其他小节进度已保留！`);
      } catch {
        showToast("刷新超时，请稍后再试");
      } finally {
        setRefreshingSection(null);
      }
    },
    [activePack.id, refreshingSection, refreshDashboardAndHistory, showToast]
  );

  const handleSaveCard = useCallback(
    async (input: {
      front: string;
      back: string;
      exampleEn?: string;
      exampleZh?: string;
      note?: string;
      cardType: SrsCard["cardType"];
    }) => {
      const res = await fetch("/api/srs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...input,
          sourcePackId: activePack.id,
          sourcePackTitle: activePack.title,
        }),
      });
      if (res.ok) {
        await refreshCards();
        await refreshDashboardAndHistory();
        showToast(`已收录「${input.front.slice(0, 26)}」到 FSRS 复习库`);
      }
    },
    [activePack.id, activePack.title, refreshCards, refreshDashboardAndHistory, showToast]
  );

  const handleReviewCard = useCallback(
    async (cardId: string, rating: FsrsRating) => {
      const res = await fetch(`/api/srs/${cardId}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating }),
      });
      if (res.ok) {
        const data = (await res.json()) as { label?: string };
        await refreshCards();
        await refreshDashboardAndHistory();
        if (data.label) {
          showToast(`下次复习已安排：${data.label}`);
        }
      }
    },
    [refreshCards, refreshDashboardAndHistory, showToast]
  );

  const handleDeleteCard = useCallback(
    async (cardId: string) => {
      const res = await fetch(`/api/srs/${cardId}/review`, { method: "DELETE" });
      if (res.ok) {
        await refreshCards();
        await refreshDashboardAndHistory();
        showToast("已移除该复习卡片");
      }
    },
    [refreshCards, refreshDashboardAndHistory, showToast]
  );

  const handleSelectPack = async (packId: string) => {
    userInteractedRef.current = true;
    stopAllAudio();
    const res = await fetch(`/api/packs/${packId}`);
    if (res.ok) {
      const data = (await res.json()) as { pack: ThemePack; progress: DailyProgress };
      setActivePack(data.pack);
      setProgress(data.progress);
      setStep(1);
      setNav("today");
      showToast(`已切换主题：${data.pack.titleZh}`);
    }
  };

  const handleGenerateFreshToday = useCallback(async () => {
    if (generatingFresh) return;
    userInteractedRef.current = true;
    stopAllAudio();
    setGeneratingFresh(true);
    try {
      const res = await fetch("/api/packs/fresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        pack?: ThemePack;
        progress?: DailyProgress;
        error?: string;
      };
      if (!res.ok || !data.pack || !data.progress) {
        showToast(data.error || "生成全新主题失败，请稍后重试");
        return;
      }
      setPacks((prev) => [data.pack!, ...prev]);
      setActivePack(data.pack);
      setProgress(data.progress);
      setStep(2);
      setNav("today");
      showToast(`已为你生成今日全新主题：${data.pack.titleZh}`);
    } catch {
      showToast("生成超时，请稍后再试");
    } finally {
      setGeneratingFresh(false);
    }
  }, [generatingFresh, showToast]);

  // Global keyboard shortcut: Alt/Option + N -> AI generate fresh daily theme
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.altKey && (e.code === "KeyN" || e.key.toLowerCase() === "n")) {
        e.preventDefault();
        void handleGenerateFreshToday();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleGenerateFreshToday]);

  const handleUpdateDailyVocab = useCallback(
    async (words: DailyVocabWordState[]) => {
      userInteractedRef.current = true;
      const res = await fetch("/api/vocab", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ words }),
      });
      if (res.ok) {
        const data = (await res.json()) as { session: DailyVocabSession };
        setDailyVocab(data.session);
        void refreshCards();
        void refreshDashboardAndHistory();
      }
    },
    [refreshCards, refreshDashboardAndHistory]
  );

  const handleRefreshVocabBatch = useCallback(
    async (opts?: { useTopic?: boolean }): Promise<{ ok: boolean; error?: string }> => {
      userInteractedRef.current = true;
      stopAllAudio();
      try {
        const res = await fetch("/api/vocab", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "ai",
            topicContext: opts?.useTopic ? `${activePack.title} (${activePack.titleZh})` : undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          session?: DailyVocabSession;
          source?: string;
          error?: string;
        };
        if (!res.ok || !data.session) {
          const error = data.error || "刷新词汇失败，请稍后重试";
          showToast(error);
          return { ok: false, error };
        }
        setDailyVocab(data.session);
        showToast(
          data.source === "ai"
            ? opts?.useTopic
              ? `AI 已结合「${activePack.titleZh}」生成 ${data.session.words.length} 个主题核心词！`
              : `AI 已为你换好一组全新 ${data.session.words.length} 个高频词！`
            : `已切换到下一组 ${data.session.words.length} 个精选高频词！`
        );
        return { ok: true };
      } catch {
        const error = "刷新词汇请求超时或网络异常，请稍后再试";
        showToast(error);
        return { ok: false, error };
      }
    },
    [activePack.title, activePack.titleZh, showToast]
  );

  const handlePackCreated = (pack: ThemePack) => {
    setPacks((prev) => [pack, ...prev]);
    void handleSelectPack(pack.id);
    showToast(`专属主题包「${pack.titleZh}」已生成！`);
  };

  const handleSeedCurrentExpressions = async () => {
    for (const expr of activePack.content.expressions) {
      await fetch("/api/srs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          front: expr.phrase,
          back: expr.meaningZh,
          exampleEn: expr.exampleEn,
          exampleZh: expr.exampleZh,
          note: `${expr.nuanceZh} ${expr.chinglishAvoid}`.trim(),
          cardType: "expression",
          sourcePackId: activePack.id,
          sourcePackTitle: activePack.title,
        }),
      });
    }
    await refreshCards();
    await refreshDashboardAndHistory();
    showToast("已将本课核心表达全部生成 FSRS 复习卡");
  };

  const handleCompleteCheckin = async () => {
    await handleUpdateProgress({ reviewDone: true, checkedIn: true });
    showToast("今日英语听说读写闭环打卡成功！学习记录已同步归档。");
  };

  const handleUseFreeze = async (): Promise<string> => {
    const res = await fetch("/api/dashboard", { method: "POST", body: "{}" });
    const data = (await res.json()) as { message?: string; dashboard?: DashboardPayload };
    if (data.dashboard) setDashboard(data.dashboard);
    return data.message || "操作完成";
  };

  const handleUnlock = async () => {
    setPassError(null);
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: passInput }),
    });
    if (res.ok) {
      sessionStorage.setItem("language-course-unlocked", "1");
      setUnlocked(true);
    } else {
      setPassError("口令不正确，请重试");
    }
  };

  if (!unlocked) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="paper-card w-full max-w-sm p-7 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="font-editorial mt-4 text-2xl font-bold">language-course</h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">请输入个人访问口令进入英语书房</p>
          <input
            type="password"
            value={passInput}
            onChange={(e) => setPassInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleUnlock();
            }}
            placeholder="访问口令"
            className="mt-5 w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-2.5 text-center text-sm outline-none focus:border-[var(--accent)]"
          />
          {passError && <p className="mt-2 text-xs text-[var(--danger)]">{passError}</p>}
          <button
            onClick={() => void handleUnlock()}
            className="btn-primary mt-4 w-full rounded-xl py-2.5 text-sm font-medium"
          >
            解锁进入
          </button>
        </div>
      </div>
    );
  }

  const stepsMeta = [
    {
      id: 1 as const,
      label: `每日${dailyVocab.words.length}词`,
      icon: Sparkles,
      done: dailyVocab.done,
    },
    { id: 2 as const, label: "精听三步", icon: Headphones, done: progress.listeningDone },
    { id: 3 as const, label: "深度精读", icon: BookOpenText, done: progress.readingDone },
    { id: 4 as const, label: "地道表达", icon: BookOpen, done: progress.expressionsDone },
    { id: 5 as const, label: "口语强化", icon: Mic, done: progress.speakingDone },
    { id: 6 as const, label: "实战写作", icon: PenTool, done: progress.writingDone },
    { id: 7 as const, label: "巩固打卡", icon: Layers, done: progress.reviewDone || progress.checkedIn },
  ];

  const completedCount = stepsMeta.filter((s) => s.done).length;

  const navItems: Array<{ id: NavTab; label: string; icon: typeof BookOpen; badge?: number }> = [
    { id: "today", label: "今日闭环", icon: BookOpen },
    { id: "library", label: "主题库", icon: Compass },
    { id: "review", label: "间隔复习", icon: Layers, badge: dueCards.length },
    { id: "dashboard", label: "记录与看板", icon: BarChart3 },
    { id: "settings", label: "设置", icon: Settings },
  ];

  return (
    <div className="min-h-screen pb-24 sm:pb-14">
      <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/90 backdrop-blur-lg">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-8 lg:px-10">
          <button
            onClick={() => setNav("today")}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent)] font-editorial text-sm font-bold text-white shadow-xs">
              en
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-editorial text-base font-bold tracking-tight">language-course</span>
              <span className="hidden text-xs text-[var(--text-faint)] sm:inline">
                听说读写闭环书房
              </span>
            </div>
          </button>

          <nav className="hidden items-center gap-1 md:flex">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = nav === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setNav(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[13px] font-medium transition ${
                    active
                      ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs border border-[var(--border-hairline)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.2 text-[10px] font-semibold text-white">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setNav("dashboard")}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--amber-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--amber)] transition hover:opacity-90"
              title="连续打卡天数"
            >
              <Flame className="h-3.5 w-3.5" />
              {dashboard.currentStreak} 天
            </button>
            <button
              onClick={toggleTheme}
              className="btn-secondary flex h-8 w-8 items-center justify-center rounded-xl"
              title={dark ? "切换浅色模式" : "切换深色模式"}
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      {autoGenerating && (
        <div className="border-b border-[var(--border-hairline)] bg-[var(--accent-soft)] px-4 py-2 text-center text-xs font-medium text-[var(--accent)]">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            正在根据你的学习画像后台生成今日专属听说读写课程与主题词汇，不影响当前学习…
          </span>
        </div>
      )}

      {!autoGenerating && pendingAutoDaily && (
        <div className="border-b border-[var(--border-hairline)] bg-[var(--accent-soft)] px-4 py-2.5 text-center text-xs font-medium text-[var(--accent)]">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" />
              今日专属新课「{pendingAutoDaily.pack.titleZh}」已自动备好！
            </span>
            <button
              onClick={() => applyAutoDailyPayload(pendingAutoDaily)}
              className="btn-primary rounded-lg px-3 py-1 text-[11px] font-semibold"
            >
              立即切换到今日新课
            </button>
            <button
              onClick={() => setPendingAutoDaily(null)}
              className="text-[11px] text-[var(--text-muted)] underline-offset-2 hover:underline"
            >
              稍后在主题库查看
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 pt-6 sm:px-8 sm:pt-8 lg:px-10">
        {nav === "today" && (
          <div className="grid items-start gap-7 lg:grid-cols-12">
            <div className="min-w-0 space-y-6 lg:col-span-8">
              <section className="paper-card p-6 sm:p-7">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--text-faint)]">
                      <span className="text-[var(--accent)]">今日主题</span>
                      <span>·</span>
                      <span className="font-mono-soft">{dashboard.today}</span>
                      <span>·</span>
                      <span>{CATEGORY_ZH[activePack.category]}</span>
                      <span>·</span>
                      <span>{activePack.level}</span>
                      <span>·</span>
                      <span>约 {activePack.durationMin} 分钟</span>
                      {progress.quietMode && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] text-[var(--amber)]">
                          <VolumeX className="h-3 w-3" /> 静音保卡
                        </span>
                      )}
                      {progress.checkedIn && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] text-white">
                          <Check className="h-3 w-3" /> 今日已打卡
                        </span>
                      )}
                    </div>

                    <h1 className="font-editorial text-2xl font-bold tracking-tight text-[var(--text-ink)] sm:text-[30px] sm:leading-tight">
                      {activePack.title}
                    </h1>
                    <p className="text-[15px] font-medium text-[var(--text-muted)]">
                      {activePack.titleZh}
                    </p>
                    <p className="text-[13px] leading-relaxed text-[var(--text-faint)]">
                      {activePack.contextNote}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      disabled={generatingFresh}
                      onClick={() => void handleGenerateFreshToday()}
                      className="btn-secondary inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium"
                      title="快捷键 Alt/Option + N：由 AI 自动生成一套不重样的全新听说读写主题课"
                    >
                      {generatingFresh ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5 text-[var(--accent)]" />
                      )}
                      <span>{generatingFresh ? "AI 备课中..." : "AI 换全新主题"}</span>
                      {!generatingFresh && (
                        <kbd className="hidden rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-soft text-[10px] text-[var(--text-faint)] sm:inline">
                          ⌥N
                        </kbd>
                      )}
                    </button>
                  </div>
                </div>

                {/* Mobile/Tablet compact 7-step horizontal bar */}
                <div className="mt-5 flex gap-1 overflow-x-auto rounded-2xl bg-[var(--bg-subtle)] p-1.5 lg:hidden">
                  {stepsMeta.map((s) => {
                    const Icon = s.icon;
                    const active = step === s.id;
                    return (
                      <button
                        key={s.id}
                        onClick={() => setStep(s.id)}
                        className={`flex min-w-[66px] flex-1 flex-col items-center justify-center rounded-xl px-1.5 py-2 text-center transition ${
                          active
                            ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                            : s.done
                              ? "text-[var(--accent)]"
                              : "text-[var(--text-muted)]"
                        }`}
                      >
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${
                            s.done
                              ? "bg-[var(--accent)] text-white"
                              : active
                                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                                : "text-[var(--text-faint)]"
                          }`}
                        >
                          {s.done ? <Check className="h-3 w-3" /> : <Icon className="h-3.5 w-3.5" />}
                        </span>
                        <span className="mt-1 whitespace-nowrap text-[10px] font-medium">
                          {s.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {step === 1 && (
                <VocabStep
                  session={dailyVocab}
                  topicContext={`${activePack.title} (${activePack.titleZh})`}
                  savedFronts={savedFronts}
                  onUpdateSession={handleUpdateDailyVocab}
                  onRefreshBatch={handleRefreshVocabBatch}
                  onSaveCard={handleSaveCard}
                  onNextStep={() => setStep(2)}
                />
              )}
              {step === 2 && (
                <ListeningStep
                  key={`${activePack.id}-listening-${sectionVersions.listening}`}
                  pack={activePack}
                  progress={progress}
                  savedFronts={savedFronts}
                  refreshing={refreshingSection === "listening"}
                  onRefreshSection={() => handleRefreshSection("listening")}
                  onSaveCard={handleSaveCard}
                  onUpdateProgress={handleUpdateProgress}
                  onNextStep={() => setStep(3)}
                />
              )}
              {step === 3 && (
                <ReadingStep
                  key={`${activePack.id}-reading-${sectionVersions.reading}`}
                  pack={activePack}
                  progress={progress}
                  savedFronts={savedFronts}
                  refreshing={refreshingSection === "reading"}
                  onRefreshSection={() => handleRefreshSection("reading")}
                  onSaveCard={handleSaveCard}
                  onUpdateProgress={handleUpdateProgress}
                  onNextStep={() => setStep(4)}
                />
              )}
              {step === 4 && (
                <ExpressionsStep
                  key={`${activePack.id}-expressions-${sectionVersions.expressions}`}
                  pack={activePack}
                  progress={progress}
                  savedFronts={savedFronts}
                  refreshing={refreshingSection === "expressions"}
                  onRefreshSection={() => handleRefreshSection("expressions")}
                  onSaveCard={handleSaveCard}
                  onUpdateProgress={handleUpdateProgress}
                  onNextStep={() => setStep(5)}
                />
              )}
              {step === 5 && (
                <SpeakingStep
                  key={`${activePack.id}-speaking-${sectionVersions.speaking}`}
                  pack={activePack}
                  progress={progress}
                  savedFronts={savedFronts}
                  refreshing={refreshingSection === "speaking"}
                  onRefreshSection={() => handleRefreshSection("speaking")}
                  onSaveCard={handleSaveCard}
                  onUpdateProgress={handleUpdateProgress}
                  onNextStep={() => setStep(6)}
                />
              )}
              {step === 6 && (
                <WritingStep
                  key={`${activePack.id}-writing-${sectionVersions.writing}`}
                  pack={activePack}
                  progress={progress}
                  savedFronts={savedFronts}
                  refreshing={refreshingSection === "writing"}
                  onRefreshSection={() => handleRefreshSection("writing")}
                  onSaveCard={handleSaveCard}
                  onUpdateProgress={handleUpdateProgress}
                  onNextStep={() => setStep(7)}
                />
              )}
              {step === 7 && (
                <ReviewWrapStep
                  pack={activePack}
                  progress={progress}
                  dueCards={dueCards}
                  streak={dashboard.currentStreak}
                  onReviewCard={handleReviewCard}
                  onSeedExpressionsToSrs={handleSeedCurrentExpressions}
                  onCompleteCheckin={handleCompleteCheckin}
                  onGoToDashboard={() => setNav("dashboard")}
                />
              )}
            </div>

            {/* Right Sticky Study Companion Sidebar */}
            <aside className="hidden space-y-5 lg:sticky lg:top-24 lg:col-span-4 lg:block">
              <div className="paper-card p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                    今日闭环进度
                  </span>
                  <span className="font-mono-soft text-xs font-medium text-[var(--text-muted)]">
                    {completedCount} / 7
                  </span>
                </div>

                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-all duration-500"
                    style={{ width: `${(completedCount / 7) * 100}%` }}
                  />
                </div>

                <div className="mt-4 space-y-1.5">
                  {stepsMeta.map((s) => {
                    const Icon = s.icon;
                    const active = step === s.id;
                    return (
                      <button
                        key={s.id}
                        onClick={() => setStep(s.id)}
                        className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left transition ${
                          active
                            ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                            : "hover:bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                        }`}
                      >
                        <span className="flex items-center gap-2.5 text-[13px]">
                          <span
                            className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${
                              s.done
                                ? "bg-[var(--accent)] text-white"
                                : active
                                  ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                                  : "bg-[var(--bg-subtle)] text-[var(--text-faint)]"
                            }`}
                          >
                            {s.done ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
                          </span>
                          <span>
                            {s.id}. {s.label}
                          </span>
                        </span>
                        <span className="text-[11px] opacity-75">
                          {s.done ? "已完成" : active ? "进行中" : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="paper-card p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    本课地道表达速查 ({activePack.content.expressions.length})
                  </span>
                  <button
                    onClick={() => setStep(4)}
                    className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                  >
                    精学详情
                  </button>
                </div>
                <div className="mt-3 space-y-2.5">
                  {activePack.content.expressions.map((expr) => (
                    <div
                      key={expr.id}
                      className="rounded-xl bg-[var(--bg-subtle)]/75 px-3.5 py-2.5"
                    >
                      <div className="font-editorial text-[13px] font-semibold text-[var(--text-ink)]">
                        {expr.phrase}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {expr.meaningZh}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="paper-card p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    换个场景练练
                  </span>
                  <button
                    onClick={() => setNav("library")}
                    className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                  >
                    全部 {packs.length} 套 →
                  </button>
                </div>
                <div className="mt-3 space-y-1.5">
                  {packs
                    .filter((p) => p.id !== activePack.id)
                    .slice(0, 4)
                    .map((p) => (
                      <button
                        key={p.id}
                        onClick={() => void handleSelectPack(p.id)}
                        className="flex w-full flex-col rounded-xl px-3 py-2 text-left transition hover:bg-[var(--bg-subtle)]"
                      >
                        <span className="font-editorial truncate text-xs font-semibold text-[var(--text-ink)]">
                          {p.title}
                        </span>
                        <span className="mt-0.5 text-[11px] text-[var(--text-faint)]">
                          {p.titleZh} · {p.level}
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            </aside>
          </div>
        )}

        {nav === "library" && (
          <PackLibraryView
            packs={packs}
            activePackId={activePack.id}
            onSelectPack={(id) => void handleSelectPack(id)}
            onPackCreated={handlePackCreated}
          />
        )}

        {nav === "review" && (
          <ReviewDeckView
            cards={cards}
            dueCards={dueCards}
            onReviewCard={handleReviewCard}
            onCreateCard={handleSaveCard}
            onDeleteCard={handleDeleteCard}
          />
        )}

        {nav === "dashboard" && (
          <DashboardView
            data={dashboard}
            history={history}
            onUseFreeze={handleUseFreeze}
            onReviewPack={(id) => void handleSelectPack(id)}
          />
        )}

        {nav === "settings" && (
          <SettingsView
            settings={settings}
            voices={initial.voices}
            autoGenerating={autoGenerating}
            onRunAutoDailyNow={() => void triggerAutoDaily(true)}
            onSaved={(next) => {
              setSettings(next);
              showToast("设置已保存");
            }}
          />
        )}
      </main>

      <nav className="fixed right-0 bottom-0 left-0 z-30 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md md:hidden">
        <div className="grid grid-cols-5 px-1 py-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = nav === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setNav(item.id)}
                className={`relative flex flex-col items-center justify-center rounded-xl py-1.5 text-[10px] font-medium transition ${
                  active ? "text-[var(--accent)]" : "text-[var(--text-faint)]"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="mt-0.5">{item.label}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute top-0.5 right-3 rounded-full bg-[var(--accent)] px-1 text-[9px] text-white">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {toast && (
        <div className="fixed right-4 bottom-20 z-40 rounded-xl bg-[var(--text-ink)] px-4 py-2.5 text-xs font-medium text-[var(--bg-canvas)] shadow-lg sm:right-6 sm:bottom-6">
          {toast}
        </div>
      )}
    </div>
  );
}
