import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Check,
  FileCode2,
  FlaskConical,
  HelpCircle,
  Home,
  List,
  Menu,
  Terminal,
  X,
} from 'lucide-react';
import { CHAPTERS, PARTS } from './content/chapters';
import { OverviewHome } from './components/OverviewHome';
import { ThemeId, ThemeSwitcher } from './components/ThemeSwitcher';

const STORAGE_KEY = 'rl-course-completed-chapters-v1';
const THEME_STORAGE_KEY = 'rl-course-theme-v1';

interface HeadingItem {
  id: string;
  text: string;
}

export default function App() {
  const [activeId, setActiveId] = useState<string>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [headings, setHeadings] = useState<HeadingItem[]>([]);
  const [activeHeadingId, setActiveHeadingId] = useState<string>('');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [theme, setTheme] = useState<ThemeId>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY) as ThemeId | null;
      return saved && ['warm', 'ocean', 'forest', 'violet', 'midnight'].includes(saved) ? saved : 'warm';
    } catch {
      return 'warm';
    }
  });
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });

  const activeIndex = CHAPTERS.findIndex((c) => c.id === activeId);
  const activeChapter = activeIndex >= 0 ? CHAPTERS[activeIndex] : null;

  const selectView = (id: string) => {
    setActiveId(id);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const toggleCompleted = (id: string, forceTrue = false) => {
    setCompletedIds((prev) => {
      const next = new Set(prev);
      if (forceTrue) next.add(id);
      else if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(next)));
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    document.title = activeChapter
      ? `Ch ${activeChapter.number} ${activeChapter.shortTitle} · 强化学习完整课程`
      : '强化学习完整课程 · 从基础概念到大模型 RLHF & GRPO';
  }, [activeChapter]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // 自动扫描当前章节内的 h2 小节标题，构建右侧“本章目录”并监听滚动高亮
  useEffect(() => {
    if (!activeChapter) {
      setHeadings([]);
      setActiveHeadingId('');
      return;
    }

    const timer = window.setTimeout(() => {
      const article = document.querySelector('article');
      if (!article) return;
      const h2s = Array.from(article.querySelectorAll('h2'));
      const list: HeadingItem[] = h2s.map((el, idx) => {
        const id = `section-${activeChapter.id}-${idx}`;
        el.id = id;
        el.classList.add('scroll-mt-20');
        return { id, text: el.textContent?.trim() ?? '' };
      });
      setHeadings(list);
      if (list.length > 0) setActiveHeadingId(list[0].id);

      const observer = new IntersectionObserver(
        (entries) => {
          const visible = entries.filter((e) => e.isIntersecting);
          if (visible.length > 0) {
            setActiveHeadingId(visible[0].target.id);
          }
        },
        { rootMargin: '-80px 0px -65% 0px', threshold: 0.1 }
      );
      h2s.forEach((h) => observer.observe(h));
      return () => observer.disconnect();
    }, 60);

    return () => window.clearTimeout(timer);
  }, [activeChapter]);

  const scrollToSelector = (selector: string) => {
    const el = document.querySelector(selector);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const copyRunCommand = async () => {
    if (!activeChapter) return;
    const cmd = `/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python ${activeChapter.pythonFile}`;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // ignore
    }
  };

  const progressPct = Math.round((completedIds.size / CHAPTERS.length) * 100);

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-stone-200/80">
        <button
          type="button"
          onClick={() => selectView('home')}
          className="flex items-center gap-3 text-left group cursor-pointer w-full"
        >
          <div className="w-10 h-10 rounded-xl bg-stone-900 text-amber-300 flex items-center justify-center shrink-0 shadow-sm">
            <BookOpen className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-base text-stone-900 group-hover:text-amber-800 truncate leading-snug">
              强化学习完整课程
            </div>
            <div className="text-xs text-stone-500 mt-0.5">原理推导 · 交互实验 · 代码实现</div>
          </div>
        </button>

        {/* 学习进度条 */}
        <div className="mt-4">
          <div className="flex justify-between text-xs text-stone-500 mb-1.5">
            <span>课程掌握进度</span>
            <span className="font-mono font-semibold text-stone-700">
              {completedIds.size}/{CHAPTERS.length} ({progressPct}%)
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-stone-200/80 overflow-hidden">
            <div
              className="h-full rounded-full theme-progress-bar transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3.5 py-4 space-y-6">
        <button
          type="button"
          onClick={() => selectView('home')}
          className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
            activeId === 'home'
              ? 'theme-primary-btn shadow-xs'
              : 'text-stone-700 hover:bg-stone-200/60'
          }`}
        >
          <Home className="w-4 h-4 shrink-0" />
          <span>课程全景与算法总表</span>
        </button>

        {PARTS.map((part) => (
          <div key={part.id} className="space-y-1.5">
            <div className="px-3 pb-1 flex items-center gap-2 text-xs font-bold tracking-wide text-stone-500">
              <span className={`w-2 h-2 rounded-full shrink-0 ${part.dot}`} />
              <span>
                {part.label} · {part.title}
              </span>
            </div>
            {CHAPTERS.filter((c) => c.part === part.id).map((ch) => {
              const isActive = activeId === ch.id;
              const isDone = completedIds.has(ch.id);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => selectView(ch.id)}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-sm leading-snug transition-all flex items-center justify-between gap-2 cursor-pointer ${
                    isActive
                      ? 'theme-active-nav font-semibold border shadow-xs'
                      : 'text-stone-700 hover:bg-stone-200/55 border border-transparent'
                  }`}
                >
                  <span className="truncate flex items-baseline gap-2">
                    <span className="font-mono text-xs font-semibold opacity-60 shrink-0">{ch.number}</span>
                    <span className="truncate">{ch.shortTitle}</span>
                  </span>
                  {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <div className="min-h-screen theme-page flex w-full">
      {/* 桌面端固定左侧目录（大气舒展的 288px~300px 侧栏） */}
      <aside className="hidden lg:block w-72 xl:w-[300px] shrink-0 border-r theme-sidebar sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* 移动端抽屉目录 */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-76 max-w-[84vw] theme-sidebar h-full shadow-2xl border-r relative z-10">
            {sidebarContent}
          </div>
          <div className="flex-1 bg-stone-950/40 backdrop-blur-[1px]" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* 右侧主容器：充分利用整个屏幕宽度 */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* 顶部栏 */}
        <header className="sticky top-0 z-30 h-15 theme-header backdrop-blur-md border-b px-5 sm:px-8 lg:px-10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-1.5 rounded-lg hover:bg-stone-200/70 text-stone-700 cursor-pointer"
              aria-label="打开课程目录"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <div className="text-xs sm:text-sm text-stone-500 truncate">
              {activeChapter ? (
                <span>
                  <span className="font-medium text-stone-400">{activeChapter.partTitle}</span>
                  <span className="mx-2 text-stone-300">/</span>
                  <span className="font-semibold text-stone-900">
                    Ch {activeChapter.number} {activeChapter.shortTitle}
                  </span>
                </span>
              ) : (
                <span className="font-semibold text-stone-900">强化学习完整课程 · 全景导览</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeSwitcher theme={theme} onChange={setTheme} />
            {activeChapter && (
              <button
                type="button"
                onClick={() => toggleCompleted(activeChapter.id)}
                className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors flex items-center gap-1.5 cursor-pointer ${
                  completedIds.has(activeChapter.id)
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-white border-stone-300 text-stone-600 hover:border-stone-500'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {completedIds.has(activeChapter.id) ? '已掌握本章' : '标记已学'}
              </button>
            )}
          </div>
        </header>

        {/* 主内容区域：首页全宽舒展，章节页采用「超宽正文 + 紧凑粘性右侧大纲栏」填满视口 */}
        {!activeChapter ? (
          <main className="flex-1 w-full max-w-[1680px] mx-auto px-5 sm:px-8 lg:px-10 py-8 sm:py-10">
            <OverviewHome completedIds={completedIds} onSelectChapter={selectView} />
          </main>
        ) : (
          <div className="flex-1 w-full max-w-[1760px] mx-auto px-5 sm:px-7 lg:px-8 py-8 sm:py-10 flex items-start gap-6 xl:gap-7">
            {/* 中央宽幅阅读与实验区（1440px 屏下约 868px 宽，大屏自动扩展） */}
            <main className="flex-1 min-w-0">
              {/* 章节题头 */}
              <header className="pb-7 mb-9 border-b border-stone-200/80 space-y-4">
                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <span className="px-3 py-1 rounded-full bg-amber-100/80 text-amber-900 font-semibold">
                    {activeChapter.partTitle}
                  </span>
                  <span className="inline-flex items-center gap-1 text-stone-500">
                    <Clock className="w-3.5 h-3.5" /> 预计阅读 {activeChapter.readTime}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-stone-500">
                    <FileCode2 className="w-3.5 h-3.5" /> {activeChapter.pythonFile}
                  </span>
                </div>

                <h1 className="editorial-heading text-3xl sm:text-4xl lg:text-[2.6rem] font-bold text-stone-950 leading-tight">
                  第 {Number(activeChapter.number)} 章：{activeChapter.title}
                </h1>
                <p className="text-base sm:text-[17px] text-stone-600 leading-relaxed max-w-4xl">
                  {activeChapter.subtitle}
                </p>

                <div className="flex flex-wrap gap-2 pt-1">
                  {activeChapter.tags.map((tag) => (
                    <span
                      key={tag}
                      className="px-3 py-1 rounded-lg bg-stone-100 border border-stone-200/80 text-xs font-medium text-stone-600"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              </header>

              {/* 章节正文 + 交互实验台 + 代码 + 自测 */}
              <div className="chapter-prose">
                {activeChapter.render(() => toggleCompleted(activeChapter.id, true))}
              </div>

              {/* 底部上下章导航 */}
              <footer className="mt-14 pt-7 border-t border-stone-200 flex items-center justify-between gap-4">
                {activeIndex > 0 ? (
                  <button
                    type="button"
                    onClick={() => selectView(CHAPTERS[activeIndex - 1].id)}
                    className="flex items-center gap-2.5 px-5 py-3 rounded-xl border border-stone-200 bg-white hover:border-stone-400 text-left transition-all cursor-pointer shadow-xs"
                  >
                    <ChevronLeft className="w-4 h-4 text-stone-500 shrink-0" />
                    <div>
                      <div className="text-[11px] text-stone-400">上一章</div>
                      <div className="text-xs sm:text-sm font-semibold text-stone-800">
                        Ch {CHAPTERS[activeIndex - 1].number} {CHAPTERS[activeIndex - 1].shortTitle}
                      </div>
                    </div>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => selectView('home')}
                    className="flex items-center gap-2 px-5 py-3 rounded-xl border border-stone-200 bg-white hover:border-stone-400 text-xs sm:text-sm font-semibold text-stone-700 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" /> 返回课程全景
                  </button>
                )}

                {activeIndex < CHAPTERS.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => selectView(CHAPTERS[activeIndex + 1].id)}
                    className="flex items-center gap-2.5 px-5 py-3 rounded-xl theme-primary-btn text-right transition-all cursor-pointer shadow-xs"
                  >
                    <div>
                      <div className="text-[11px] opacity-75">下一章</div>
                      <div className="text-xs sm:text-sm font-semibold">
                        Ch {CHAPTERS[activeIndex + 1].number} {CHAPTERS[activeIndex + 1].shortTitle}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 shrink-0" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => selectView('home')}
                    className="flex items-center gap-2 px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                  >
                    完成全部 11 章 · 返回全景总表
                  </button>
                )}
              </footer>
            </main>

            {/* 右侧粘性导航与快捷伴读栏 */}
            <aside className="hidden xl:block w-60 2xl:w-68 shrink-0 sticky top-20 space-y-4">
              {/* 本章小节大纲 */}
              <div className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-[0_1px_4px_rgba(0,0,0,0.02)]">
                <div className="flex items-center gap-2 text-sm font-bold text-stone-800 mb-3 pb-2 border-b border-stone-100">
                  <List className="w-4 h-4 text-stone-500" />
                  <span>本章目录</span>
                </div>
                <nav className="space-y-1">
                  {headings.map((h) => {
                    const isCur = activeHeadingId === h.id;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => {
                          const el = document.getElementById(h.id);
                          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-[13px] leading-snug transition-colors cursor-pointer ${
                          isCur
                            ? 'theme-active-nav font-semibold border'
                            : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900 border border-transparent'
                        }`}
                      >
                        {h.text}
                      </button>
                    );
                  })}
                </nav>
              </div>

              {/* 快捷定位：实验台 / 源码 / 自测 */}
              <div className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-[0_1px_4px_rgba(0,0,0,0.02)] space-y-2">
                <div className="text-xs font-bold text-stone-800 mb-2">快速直达</div>
                <button
                  type="button"
                  onClick={() => scrollToSelector('.lab-dark')}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-stone-50 hover:bg-stone-100 text-xs font-medium text-stone-700 transition-colors cursor-pointer"
                >
                  <FlaskConical className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>直达实时交互实验台</span>
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSelector('section')}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-stone-50 hover:bg-stone-100 text-xs font-medium text-stone-700 transition-colors cursor-pointer"
                >
                  <HelpCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>直达本章概念自测</span>
                </button>
              </div>

              {/* 一键复制本地 Python 运行命令 */}
              <div className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-[0_1px_4px_rgba(0,0,0,0.02)] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-stone-800 flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-sky-600" />
                    本地复现代码
                  </span>
                  <button
                    type="button"
                    onClick={copyRunCommand}
                    className="text-[11px] font-medium text-stone-500 hover:text-stone-900 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedCmd ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    {copiedCmd ? '已复制' : '复制'}
                  </button>
                </div>
                <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-200/70 font-mono text-[11px] text-stone-700 break-all leading-relaxed">
                  {activeChapter.pythonFile}
                </div>
                <p className="text-[11px] text-stone-500 leading-relaxed">
                  CPU 数秒可验证收敛，支持直接使用 <span className="font-mono">research-cli</span> 环境运行。
                </p>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
