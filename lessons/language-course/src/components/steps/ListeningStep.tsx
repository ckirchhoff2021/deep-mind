"use client";

import { useEffect, useState } from "react";
import {
  AudioLines,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Eye,
  Headphones,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Volume2,
} from "lucide-react";
import { playDialogueSequence, playSpeech, stopAllAudio } from "@/lib/audio-client";
import type { DailyProgress, ListeningState, ThemePack } from "@/lib/types";

const SPEEDS = [0.75, 0.9, 1.0, 1.15, 1.25];

interface Props {
  pack: ThemePack;
  progress: DailyProgress;
  savedFronts: Set<string>;
  refreshing: boolean;
  onRefreshSection: () => Promise<void>;
  onSaveCard: (card: {
    front: string;
    back: string;
    exampleEn?: string;
    exampleZh?: string;
    note?: string;
    cardType: "expression" | "vocab";
  }) => Promise<void>;
  onUpdateProgress: (
    patch: Partial<Omit<DailyProgress, "date" | "packId" | "updatedAt">>
  ) => Promise<void>;
  onNextStep: () => void;
}

export function ListeningStep({
  pack,
  progress,
  savedFronts,
  refreshing,
  onRefreshSection,
  onSaveCard,
  onUpdateProgress,
  onNextStep,
}: Props) {
  const { listening } = pack.content;
  const [state, setState] = useState<ListeningState>(progress.listeningState);
  const [speed, setSpeed] = useState(1.0);
  const [playingLineId, setPlayingLineId] = useState<string | null>(null);
  const [isPlayingAll, setIsPlayingAll] = useState(false);
  const [showScriptPeek, setShowScriptPeek] = useState(false);

  useEffect(() => {
    setState(progress.listeningState);
  }, [pack.id, progress.listeningState]);

  useEffect(() => {
    return () => stopAllAudio();
  }, []);

  const voiceForSpeaker = (speakerName: string) =>
    listening.speakers.find((s) => s.name === speakerName)?.voice ||
    listening.speakers[0]?.voice;

  const handlePlayAll = async () => {
    if (isPlayingAll) {
      stopAllAudio();
      setIsPlayingAll(false);
      setPlayingLineId(null);
      return;
    }
    setIsPlayingAll(true);
    await playDialogueSequence(
      listening.lines.map((l) => ({
        id: l.id,
        text: l.en,
        voice: voiceForSpeaker(l.speaker),
      })),
      speed,
      (id) => setPlayingLineId(id)
    );
    setIsPlayingAll(false);
  };

  const handlePlaySingle = async (lineId: string, text: string, speaker: string) => {
    setIsPlayingAll(false);
    setPlayingLineId(lineId);
    await playSpeech({ text, voice: voiceForSpeaker(speaker), rate: speed });
    setPlayingLineId(null);
  };

  const persistState = async (next: ListeningState, markDone?: boolean) => {
    setState(next);
    await onUpdateProgress({
      listeningState: next,
      ...(markDone ? { listeningDone: true } : {}),
    });
  };

  const handleAnswer = (qId: string, optionIdx: number) => {
    const nextAnswers = { ...state.answers, [qId]: optionIdx };
    const correctCount = listening.comprehensionQuestions.filter(
      (q) => nextAnswers[q.id] === q.answerIndex
    ).length;
    const compScore = Math.round(
      (correctCount / Math.max(1, listening.comprehensionQuestions.length)) * 100
    );
    void persistState({ ...state, answers: nextAnswers, score: Math.max(state.score, compScore) });
  };

  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9'\s]/g, "")
      .replace(/\s+/g, " ")
      .trim();

  const handleCheckDictation = () => {
    let hits = 0;
    for (const b of listening.dictationBlanks) {
      if (normalize(state.dictationInputs[b.id] || "") === normalize(b.targetChunk)) {
        hits += 1;
      }
    }
    const dictScore = Math.round((hits / Math.max(1, listening.dictationBlanks.length)) * 100);
    const compCorrect = listening.comprehensionQuestions.filter(
      (q) => state.answers[q.id] === q.answerIndex
    ).length;
    const compScore = Math.round(
      (compCorrect / Math.max(1, listening.comprehensionQuestions.length)) * 100
    );
    const combined = Math.round(compScore * 0.45 + dictScore * 0.55);
    void persistState({
      ...state,
      dictationChecked: true,
      score: Math.max(60, combined),
    });
  };

  const handleCompleteListening = async () => {
    const finalScore = state.score > 0 ? state.score : 85;
    await persistState({ ...state, step: 3, score: finalScore }, true);
    onNextStep();
  };

  const approxSec = Math.max(30, listening.lines.length * 6);

  return (
    <div className="space-y-6">
      {/* Sub-step header + speed bar + one-click refresh */}
      <div className="paper-card p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
            <Headphones className="h-4 w-4 shrink-0" />
            <span>Step 2 · 精听三步法</span>
            <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] normal-case">
              {listening.lines.length} 句对话 · {listening.comprehensionQuestions.length} 题 · {listening.dictationBlanks.length} 听写
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--bg-subtle)] p-1">
              <span className="px-2 text-[11px] font-medium text-[var(--text-faint)]">语速</span>
              {SPEEDS.map((sp) => (
                <button
                  key={sp}
                  onClick={() => setSpeed(sp)}
                  className={`rounded-lg px-2 py-1 text-xs font-mono-soft font-medium transition ${
                    speed === sp
                      ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                      : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>
            <button
              disabled={refreshing}
              onClick={() => void onRefreshSection()}
              className="btn-secondary inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-medium"
              title="由 AI 重新生成一段 10 句更详实的新对话与听写题，保留其他小节进度"
            >
              {refreshing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 text-[var(--accent)]" />
              )}
              {refreshing ? "AI 重制精听中..." : "一键刷新精听"}
            </button>
          </div>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
          {listening.setting}
        </p>

        {/* 3-phase sub-tabs */}
        <div className="mt-5 grid grid-cols-3 gap-2 rounded-xl bg-[var(--bg-subtle)] p-1">
          {[
            { id: 1 as const, label: "1. 盲听理解", sub: `${listening.comprehensionQuestions.length} 道理解题` },
            { id: 2 as const, label: "2. 挖空听写", sub: `${listening.dictationBlanks.length} 处连读弱读` },
            { id: 3 as const, label: "3. 逐句精读", sub: `${listening.lines.length} 句双语拆解` },
          ].map((tab) => {
            const active = state.step === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => void persistState({ ...state, step: tab.id })}
                className={`rounded-lg px-3 py-2 text-left transition ${
                  active
                    ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                    : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                }`}
              >
                <div className="text-xs font-semibold sm:text-sm">{tab.label}</div>
                <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
                  {tab.sub}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Sub-step 1: Blind Listening */}
      {state.step === 1 && (
        <div className="space-y-5">
          <div className="paper-card p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <button
                  onClick={handlePlayAll}
                  className="btn-primary flex h-12 w-12 items-center justify-center rounded-full shadow-sm"
                  aria-label={isPlayingAll ? "停止播放" : "播放完整对话"}
                >
                  {isPlayingAll ? (
                    <Square className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-5 w-5 fill-current" />
                  )}
                </button>
                <div>
                  <div className="text-sm font-semibold">
                    {isPlayingAll ? "正在播放完整场景对话…" : `盲听完整对话（约 ${approxSec} 秒）`}
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                    说话人：
                    {listening.speakers.map((s) => `${s.name} (${s.role})`).join(" · ")}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setShowScriptPeek((v) => !v)}
                className="btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
              >
                <Eye className="h-3.5 w-3.5" />
                {showScriptPeek ? "隐藏文本" : "偷看字幕"}
              </button>
            </div>

            <div className="mt-4 flex gap-1.5">
              {listening.lines.map((line, idx) => {
                const active = playingLineId === line.id;
                return (
                  <button
                    key={line.id}
                    onClick={() => handlePlaySingle(line.id, line.en, line.speaker)}
                    title={`播放第 ${idx + 1} 句 (${line.speaker})`}
                    className={`h-2 flex-1 rounded-full transition-all ${
                      active
                        ? "bg-[var(--accent)] scale-y-125"
                        : "bg-[var(--border-hairline)] hover:bg-[var(--border-strong)]"
                    }`}
                  />
                );
              })}
            </div>

            {showScriptPeek && (
              <div className="mt-4 space-y-2 rounded-xl bg-[var(--bg-subtle)] p-4 text-sm">
                {listening.lines.map((l) => (
                  <p key={l.id} className="leading-relaxed">
                    <span className="mr-2 font-semibold text-[var(--accent)]">{l.speaker}:</span>
                    <span className="font-editorial">{l.en}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-4">
            {listening.comprehensionQuestions.map((q, qIdx) => {
              const selected = state.answers[q.id];
              const answered = selected !== undefined;
              return (
                <div key={q.id} className="paper-card p-5">
                  <div className="text-xs font-medium text-[var(--text-faint)]">
                    理解题 {qIdx + 1} / {listening.comprehensionQuestions.length}
                  </div>
                  <h4 className="font-editorial mt-1 text-base font-medium leading-snug">
                    {q.question}
                  </h4>
                  <div className="mt-3 space-y-2">
                    {q.options.map((opt, idx) => {
                      const isPicked = selected === idx;
                      const isCorrect = idx === q.answerIndex;
                      let style =
                        "border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]";
                      if (answered && isCorrect) {
                        style =
                          "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-ink)]";
                      } else if (answered && isPicked && !isCorrect) {
                        style =
                          "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--text-ink)]";
                      }
                      return (
                        <button
                          key={idx}
                          onClick={() => handleAnswer(q.id, idx)}
                          className={`flex w-full items-center justify-between rounded-xl border px-4 py-2.5 text-left text-sm transition ${style}`}
                        >
                          <span>{opt}</span>
                          {answered && isCorrect && (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {answered && (
                    <p className="mt-3 rounded-lg bg-[var(--bg-subtle)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
                      解析：{q.explanation}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button
              onClick={() => void persistState({ ...state, step: 2 })}
              className="btn-primary rounded-xl px-5 py-2.5 text-sm font-medium"
            >
              进入第 2 步：关键词挖空听写 →
            </button>
          </div>
        </div>
      )}

      {/* Sub-step 2: Key Chunk Dictation */}
      {state.step === 2 && (
        <div className="space-y-4">
          <div className="paper-card p-5">
            <p className="text-sm text-[var(--text-muted)]">
              点击每句音频仔细听，填写缺失的 <strong>核心连读/地道搭配</strong>（忽略大小写与标点）。
            </p>
          </div>

          {listening.dictationBlanks.map((blank, idx) => {
            const line = listening.lines.find((l) => l.id === blank.lineId);
            const val = state.dictationInputs[blank.id] || "";
            const isCorrect =
              state.dictationChecked && normalize(val) === normalize(blank.targetChunk);
            const isWrong = state.dictationChecked && !isCorrect;

            return (
              <div key={blank.id} className="paper-card p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--text-faint)]">
                    听写 {idx + 1} · 提示：{blank.hintZh}
                  </span>
                  {line && (
                    <button
                      onClick={() => handlePlaySingle(line.id, line.en, line.speaker)}
                      className="btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs"
                    >
                      <Volume2
                        className={`h-3.5 w-3.5 ${
                          playingLineId === line.id ? "text-[var(--accent)]" : ""
                        }`}
                      />
                      播放原句
                    </button>
                  )}
                </div>

                <div className="font-editorial mt-3 flex flex-wrap items-baseline gap-1.5 text-base leading-loose">
                  {blank.before && <span>{blank.before}</span>}
                  <input
                    type="text"
                    value={val}
                    onChange={(e) =>
                      setState((prev) => ({
                        ...prev,
                        dictationChecked: false,
                        dictationInputs: { ...prev.dictationInputs, [blank.id]: e.target.value },
                      }))
                    }
                    placeholder="听音填入短语..."
                    className={`min-w-[160px] rounded-lg border-b-2 bg-[var(--bg-subtle)] px-3 py-0.5 font-sans text-sm outline-none transition ${
                      isCorrect
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : isWrong
                          ? "border-[var(--danger)] bg-[var(--danger-soft)]"
                          : "border-[var(--border-strong)] focus:border-[var(--accent)]"
                    }`}
                  />
                  {blank.after && <span>{blank.after}</span>}
                </div>

                {state.dictationChecked && (
                  <div className="mt-2.5 flex items-center justify-between gap-3 text-xs">
                    {isCorrect ? (
                      <span className="font-medium text-[var(--accent)]">
                        ✓ 完全准确！
                      </span>
                    ) : (
                      <span className="text-[var(--amber)]">
                        参考答案：<strong className="font-mono-soft">{blank.targetChunk}</strong>
                      </span>
                    )}
                    {line?.pronunciationTip && (
                      <span className="text-[var(--text-faint)]">{line.pronunciationTip}</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              onClick={() => void persistState({ ...state, step: 1 })}
              className="btn-secondary rounded-xl px-4 py-2 text-sm"
            >
              ← 返回盲听
            </button>
            <div className="flex items-center gap-2.5">
              <button
                onClick={handleCheckDictation}
                className="btn-secondary rounded-xl px-4 py-2 text-sm font-medium"
              >
                核对听写答案
              </button>
              <button
                onClick={() => void persistState({ ...state, step: 3 })}
                className="btn-primary rounded-xl px-5 py-2.5 text-sm font-medium"
              >
                进入第 3 步：逐句双语精读 →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sub-step 3: Line-by-line Bilingual Breakdown + Connected Speech */}
      {state.step === 3 && (
        <div className="space-y-4">
          <div className="paper-card flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
            <div className="text-sm text-[var(--text-muted)]">
              点击任意一句单句循环精听，留意连读与重音提示，把实用搭配一键收入复习库。
            </div>
            <button
              onClick={handlePlayAll}
              className="btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium"
            >
              {isPlayingAll ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" /> 停止连播
                </>
              ) : (
                <>
                  <RotateCcw className="h-3.5 w-3.5" /> 全文跟听
                </>
              )}
            </button>
          </div>

          <div className="space-y-3">
            {listening.lines.map((line) => {
              const isPlaying = playingLineId === line.id;
              const chunkSaved = line.keyChunk
                ? savedFronts.has(line.keyChunk.toLowerCase())
                : false;

              return (
                <div
                  key={line.id}
                  className={`paper-card p-4 sm:p-5 transition ${
                    isPlaying ? "ring-2 ring-[var(--accent)]" : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent)]">
                          {line.speaker}
                        </span>
                        {line.keyChunk && (
                          <span className="rounded-md bg-[var(--amber-soft)] px-2 py-0.5 text-xs font-medium text-[var(--amber)]">
                            {line.keyChunk}
                          </span>
                        )}
                      </div>
                      <p className="font-editorial mt-2 text-base leading-relaxed sm:text-[17px]">
                        {line.en}
                      </p>
                      <p className="mt-1 text-sm text-[var(--text-muted)]">{line.zh}</p>
                      {line.pronunciationTip && (
                        <p className="mt-2 text-xs text-[var(--text-faint)]">
                          语音提示：{line.pronunciationTip}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-2">
                      <button
                        onClick={() => handlePlaySingle(line.id, line.en, line.speaker)}
                        className="btn-secondary flex h-9 w-9 items-center justify-center rounded-full"
                        title="单句播放"
                      >
                        <Volume2
                          className={`h-4 w-4 ${isPlaying ? "text-[var(--accent)]" : ""}`}
                        />
                      </button>
                      {line.keyChunk && (
                        <button
                          disabled={chunkSaved}
                          onClick={() =>
                            void onSaveCard({
                              front: line.keyChunk!,
                              back: line.zh,
                              exampleEn: line.en,
                              exampleZh: line.zh,
                              note: line.pronunciationTip || "",
                              cardType: "expression",
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] disabled:text-[var(--accent)]"
                        >
                          {chunkSaved ? (
                            <>
                              <Check className="h-3 w-3" /> 已收藏
                            </>
                          ) : (
                            <>
                              <BookmarkPlus className="h-3 w-3" /> 收录
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {listening.connectedSpeechNotes && listening.connectedSpeechNotes.length > 0 && (
            <div className="paper-card p-5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--amber)]">
                <AudioLines className="h-4 w-4" />
                本节连读与弱读语音精讲
              </div>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                {listening.connectedSpeechNotes.map((note, idx) => (
                  <div key={idx} className="rounded-xl bg-[var(--bg-subtle)] p-3.5 text-xs">
                    <div className="font-editorial font-semibold text-[var(--text-ink)]">
                      {note.pattern}
                    </div>
                    {note.example && (
                      <p className="font-editorial mt-1 text-[var(--accent)]">“{note.example}”</p>
                    )}
                    <p className="mt-1 leading-relaxed text-[var(--text-muted)]">{note.tipZh}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              onClick={() => void persistState({ ...state, step: 2 })}
              className="btn-secondary rounded-xl px-4 py-2 text-sm"
            >
              ← 返回听写
            </button>
            <button
              onClick={handleCompleteListening}
              className="btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-medium"
            >
              <CheckCircle2 className="h-4 w-4" />
              完成精听，进入深度精读 →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
