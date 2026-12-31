"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  Eye,
  Lightbulb,
  Loader2,
  Mic,
  MicOff,
  Play,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import {
  createRecognizer,
  evaluateShadowTranscript,
  isSpeechRecognitionSupported,
  playSpeech,
} from "@/lib/audio-client";
import type { DailyProgress, RoleplayMessage, SpeakingState, ThemePack } from "@/lib/types";

interface Props {
  pack: ThemePack;
  progress: DailyProgress;
  savedFronts: Set<string>;
  onSaveCard: (card: {
    front: string;
    back: string;
    exampleEn: string;
    note: string;
    cardType: "mistake" | "expression";
  }) => Promise<void>;
  onUpdateProgress: (
    patch: Partial<Omit<DailyProgress, "date" | "packId" | "updatedAt">>
  ) => Promise<void>;
  onNextStep: () => void;
}

export function SpeakingStep({
  pack,
  progress,
  savedFronts,
  onSaveCard,
  onUpdateProgress,
  onNextStep,
}: Props) {
  const { speaking } = pack.content;
  const rp = speaking.roleplay;
  const partnerVoice = pack.content.listening.speakers[0]?.voice;

  const [state, setState] = useState<SpeakingState>(progress.speakingState);
  const [phase, setPhase] = useState<"shadow" | "recall" | "roleplay">("shadow");
  const [activeShadowId, setActiveShadowId] = useState<string | null>(null);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [micError, setMicError] = useState<string | null>(null);
  const [speechSupported, setSpeechSupported] = useState(false);

  // Real audio self-recording playback URLs keyed by prompt id
  const [recordedAudioUrls, setRecordedAudioUrls] = useState<Record<string, string>>({});
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // Quick oral recall (中译英脱口而出) state
  const recallItems = pack.content.listening.lines.slice(0, 4);
  const [recallIdx, setRecallIdx] = useState(0);
  const [recallRevealed, setRecallRevealed] = useState(false);
  const [recallSpoken, setRecallSpoken] = useState("");
  const [isRecordingRecall, setIsRecordingRecall] = useState(false);

  // Roleplay state + Rescue Hints
  const [chatInput, setChatInput] = useState("");
  const [isRecordingChat, setIsRecordingChat] = useState(false);
  const [sendingTurn, setSendingTurn] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [showZhHints, setShowZhHints] = useState(true);
  const [playingMsgIdx, setPlayingMsgIdx] = useState<number | null>(null);
  const [rescueHints, setRescueHints] = useState<Array<{ en: string; zh: string; tone: string }>>([]);
  const [loadingHints, setLoadingHints] = useState(false);

  const recognizerRef = useRef<{ start: () => void; stop: () => void } | null>(null);

  useEffect(() => {
    setSpeechSupported(isSpeechRecognitionSupported());
  }, []);

  useEffect(() => {
    setState(progress.speakingState);
    setRescueHints([]);
  }, [pack.id, progress.speakingState]);

  const persistSpeaking = async (next: SpeakingState, markDone?: boolean) => {
    setState(next);
    await onUpdateProgress({
      speakingState: next,
      ...(markDone ? { speakingDone: true } : {}),
    });
  };

  const stopMediaRecorder = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
  };

  const startMediaRecorder = async (key: string) => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (audioChunksRef.current.length > 0) {
          const blob = new Blob(audioChunksRef.current, { type: mr.mimeType || "audio/webm" });
          const url = URL.createObjectURL(blob);
          setRecordedAudioUrls((prev) => ({ ...prev, [key]: url }));
        }
      };
      mediaRecorderRef.current = mr;
      mr.start();
    } catch {
      // Optional playback recording unavailable; Web Speech recognition can still work
    }
  };

  const playSelfRecording = (key: string) => {
    const url = recordedAudioUrls[key];
    if (!url) return;
    const audio = new Audio(url);
    void audio.play();
  };

  // Phase A: Shadowing mic + real playback recorder
  const toggleShadowMic = (promptId: string, targetText: string) => {
    setMicError(null);
    if (activeShadowId === promptId) {
      recognizerRef.current?.stop();
      stopMediaRecorder();
      setActiveShadowId(null);
      return;
    }
    recognizerRef.current?.stop();
    stopMediaRecorder();

    let finalSpoken = "";
    const rec = createRecognizer({
      onTranscript: (text, isFinal) => {
        setLiveTranscript(text);
        if (isFinal || text) finalSpoken = text;
      },
      onError: (msg) => {
        setMicError(msg);
        stopMediaRecorder();
        setActiveShadowId(null);
      },
      onEnd: () => {
        stopMediaRecorder();
        setActiveShadowId(null);
        if (finalSpoken.trim()) {
          const { score } = evaluateShadowTranscript(targetText, finalSpoken);
          const next: SpeakingState = {
            ...state,
            shadowCompleted: {
              ...state.shadowCompleted,
              [promptId]: { transcript: finalSpoken.trim(), score },
            },
          };
          void persistSpeaking(next);
        }
      },
    });

    if (!rec) {
      setMicError("当前浏览器不支持原生语音识别（推荐 Chrome / Safari / Edge），仍可听原声跟读。");
      return;
    }
    recognizerRef.current = rec;
    setLiveTranscript("");
    setActiveShadowId(promptId);
    void startMediaRecorder(promptId);
    rec.start();
  };

  // Phase B: Quick Oral Recall mic
  const toggleRecallMic = () => {
    setMicError(null);
    const currentItem = recallItems[recallIdx];
    if (!currentItem) return;
    if (isRecordingRecall) {
      recognizerRef.current?.stop();
      stopMediaRecorder();
      setIsRecordingRecall(false);
      return;
    }
    recognizerRef.current?.stop();
    stopMediaRecorder();
    const rec = createRecognizer({
      onTranscript: (t) => setRecallSpoken(t),
      onError: (msg) => {
        setMicError(msg);
        stopMediaRecorder();
        setIsRecordingRecall(false);
      },
      onEnd: () => {
        stopMediaRecorder();
        setIsRecordingRecall(false);
        setRecallRevealed(true);
      },
    });
    if (!rec) {
      setMicError("当前浏览器不支持语音识别，你可以直接口头说出英文后点击「核对地道原声」。");
      return;
    }
    recognizerRef.current = rec;
    setRecallSpoken("");
    setIsRecordingRecall(true);
    void startMediaRecorder(`recall-${currentItem.id}`);
    rec.start();
  };

  // Phase C: Roleplay mic
  const toggleChatMic = () => {
    setMicError(null);
    if (isRecordingChat) {
      recognizerRef.current?.stop();
      setIsRecordingChat(false);
      return;
    }
    recognizerRef.current?.stop();
    const rec = createRecognizer({
      onTranscript: (text) => setChatInput(text),
      onError: (msg) => {
        setMicError(msg);
        setIsRecordingChat(false);
      },
      onEnd: () => setIsRecordingChat(false),
    });
    if (!rec) {
      setMicError("浏览器不支持语音识别，请直接键盘输入你想说的话。");
      return;
    }
    recognizerRef.current = rec;
    setIsRecordingChat(true);
    rec.start();
  };

  const handleGetRescueHints = async () => {
    setLoadingHints(true);
    try {
      const res = await fetch("/api/speaking/hint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packId: pack.id, messages: state.messages }),
      });
      const data = (await res.json()) as {
        hints?: Array<{ en: string; zh: string; tone: string }>;
      };
      if (data.hints) setRescueHints(data.hints);
    } finally {
      setLoadingHints(false);
    }
  };

  const handleSendTurn = async () => {
    const text = chatInput.trim();
    if (!text || sendingTurn) return;
    setSendingTurn(true);
    setChatInput("");
    setRescueHints([]);

    const userMsg: RoleplayMessage = { role: "user", content: text };
    const optimisticMessages = [...state.messages, userMsg];
    setState((prev) => ({ ...prev, messages: optimisticMessages }));

    try {
      const res = await fetch("/api/speaking/roleplay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packId: pack.id,
          history: state.messages,
          userText: text,
        }),
      });
      const data = (await res.json()) as {
        reply?: string;
        zhHint?: string;
        quickTip?: string;
      };
      const assistantMsg: RoleplayMessage = {
        role: "assistant",
        content: data.reply || "Got it—makes total sense!",
        zhHint: data.zhHint,
        quickTip: data.quickTip,
      };
      const nextMessages = [...optimisticMessages, assistantMsg];
      await persistSpeaking({ ...state, messages: nextMessages });
      if (!progress.quietMode) {
        void playSpeech({ text: assistantMsg.content, voice: partnerVoice, rate: 0.98 });
      }
    } catch {
      setMicError("发送失败，请稍后重试。");
    } finally {
      setSendingTurn(false);
    }
  };

  const handleEvaluate = async () => {
    setEvaluating(true);
    try {
      const shadowScores = Object.values(state.shadowCompleted).map((x) => x.score);
      const res = await fetch("/api/speaking/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packId: pack.id,
          messages: state.messages,
          shadowScores,
        }),
      });
      const data = (await res.json()) as { feedback?: SpeakingState["feedback"] };
      if (data.feedback) {
        await persistSpeaking({ ...state, feedback: data.feedback }, true);
      }
    } finally {
      setEvaluating(false);
    }
  };

  const userTurns = state.messages.filter((m) => m.role === "user");
  const allUserTextLower = userTurns.map((m) => m.content.toLowerCase()).join(" ");
  const currentRecall = recallItems[recallIdx];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="paper-card p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
              <Mic className="h-4 w-4" />
              <span>Speaking Gym · 三段式口语强化训练</span>
            </div>
            <p className="mt-1.5 text-sm text-[var(--text-muted)]">
              按「原声跟读回放对比 → 中译英快反脱口而出 → AI 情景实战对话」循序激活口腔肌肉与表达反应力。
            </p>
          </div>
          <button
            onClick={() => void onUpdateProgress({ quietMode: !progress.quietMode })}
            className={`inline-flex shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium transition sm:self-center ${
              progress.quietMode
                ? "bg-[var(--amber-soft)] text-[var(--amber)]"
                : "btn-secondary"
            }`}
          >
            <VolumeX className="h-3.5 w-3.5" />
            {progress.quietMode ? "静音保卡模式已开" : "不便开口？静音保卡"}
          </button>
        </div>

        <div className="mt-5 grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1">
          <button
            onClick={() => setPhase("shadow")}
            className={`rounded-lg px-2.5 py-2 text-left transition ${
              phase === "shadow"
                ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            }`}
          >
            <div className="text-xs font-semibold sm:text-[13px]">
              1. 跟读对比 ({Object.keys(state.shadowCompleted).length}/{speaking.shadowPrompts.length})
            </div>
            <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
              录音回放纠语调
            </div>
          </button>
          <button
            onClick={() => setPhase("recall")}
            className={`rounded-lg px-2.5 py-2 text-left transition ${
              phase === "recall"
                ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            }`}
          >
            <div className="text-xs font-semibold sm:text-[13px]">
              2. 快反开口 ({recallIdx + 1}/{recallItems.length})
            </div>
            <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
              看中文 3 秒脱口说
            </div>
          </button>
          <button
            onClick={() => setPhase("roleplay")}
            className={`rounded-lg px-2.5 py-2 text-left transition ${
              phase === "roleplay"
                ? "bg-[var(--bg-surface)] text-[var(--text-ink)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            }`}
          >
            <div className="text-xs font-semibold sm:text-[13px]">
              3. AI 对练 ({userTurns.length}/{rp.suggestedTurns} 轮)
            </div>
            <div className="hidden text-[11px] text-[var(--text-faint)] sm:block">
              情景实战 + 救场锦囊
            </div>
          </button>
        </div>

        {micError && (
          <p className="mt-3 rounded-lg bg-[var(--amber-soft)] px-3.5 py-2 text-xs text-[var(--amber)]">
            {micError}
          </p>
        )}
      </div>

      {/* Phase 1: Shadowing + Self-Recording Playback */}
      {phase === "shadow" && (
        <div className="space-y-4">
          {speaking.shadowPrompts.map((prompt, idx) => {
            const rec = state.shadowCompleted[prompt.id];
            const isRecording = activeShadowId === prompt.id;
            const hasSelfAudio = Boolean(recordedAudioUrls[prompt.id]);
            const comparison = rec ? evaluateShadowTranscript(prompt.text, rec.transcript) : null;

            return (
              <div key={prompt.id} className="paper-card p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--text-faint)]">
                    影子跟读 {idx + 1} / {speaking.shadowPrompts.length}
                  </span>
                  {rec && (
                    <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent)]">
                      命中率 {rec.score}%
                    </span>
                  )}
                </div>

                <p className="font-editorial mt-2 text-lg font-medium leading-relaxed">
                  {comparison
                    ? comparison.tokens.map((t, i) => (
                        <span
                          key={i}
                          className={`mr-1.5 inline-block ${
                            t.matched
                              ? "text-[var(--accent)]"
                              : "underline decoration-[var(--amber)] decoration-wavy underline-offset-4"
                          }`}
                        >
                          {t.word}
                        </span>
                      ))
                    : prompt.text}
                </p>

                <div className="mt-2 space-y-1 text-xs text-[var(--text-muted)]">
                  <p>表达亮点：{prompt.focusNote}</p>
                  <p className="text-[var(--text-faint)]">语音提示：{prompt.phoneticTip}</p>
                </div>

                {isRecording && (
                  <div className="mt-3 rounded-lg bg-[var(--accent-soft)] px-3.5 py-2 text-xs text-[var(--accent)]">
                    正在同步录音与识别：{liveTranscript || "请自然朗读上方英文..."}
                  </div>
                )}

                {rec && !isRecording && (
                  <div className="mt-3 rounded-lg bg-[var(--bg-subtle)] px-3.5 py-2 text-xs text-[var(--text-muted)]">
                    识别文本：“{rec.transcript}”
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <button
                    onClick={() =>
                      void playSpeech({ text: prompt.text, voice: partnerVoice, rate: 0.94 })
                    }
                    className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-[var(--accent)]" /> 听示范原声
                  </button>
                  <button
                    onClick={() => toggleShadowMic(prompt.id, prompt.text)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium transition ${
                      isRecording ? "bg-[var(--danger)] text-white" : "btn-primary"
                    }`}
                  >
                    {isRecording ? (
                      <>
                        <MicOff className="h-3.5 w-3.5" /> 停止并打分
                      </>
                    ) : (
                      <>
                        <Mic className="h-3.5 w-3.5" />{" "}
                        {speechSupported ? "录音跟读打分" : "尝试语音跟读"}
                      </>
                    )}
                  </button>
                  {hasSelfAudio && (
                    <button
                      onClick={() => playSelfRecording(prompt.id)}
                      className="btn-secondary inline-flex items-center gap-1.5 rounded-xl border-[var(--accent)]/40 px-3.5 py-2 text-xs font-medium text-[var(--accent)]"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" /> 回放我的录音对比
                    </button>
                  )}
                  {!rec && (
                    <button
                      onClick={() => {
                        const next: SpeakingState = {
                          ...state,
                          shadowCompleted: {
                            ...state.shadowCompleted,
                            [prompt.id]: { transcript: prompt.text, score: 88 },
                          },
                        };
                        void persistSpeaking(next);
                      }}
                      className="text-xs text-[var(--text-faint)] underline-offset-2 hover:text-[var(--text-ink)] hover:underline"
                    >
                      已口头跟读过
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          <div className="flex justify-end">
            <button
              onClick={() => setPhase("recall")}
              className="btn-primary rounded-xl px-5 py-2.5 text-sm font-medium"
            >
              进入第 2 关：中译英快反开口 →
            </button>
          </div>
        </div>
      )}

      {/* Phase 2: Quick Oral Recall (中译英脱口而出) */}
      {phase === "recall" && currentRecall && (
        <div className="space-y-4">
          <div className="paper-card p-6 sm:p-8">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--amber)]">
                <Zap className="h-3.5 w-3.5" />
                中译英快反 {recallIdx + 1} / {recallItems.length}
              </span>
              <span className="text-xs text-[var(--text-faint)]">
                看中文 3 秒内直接开口说出英文，不必一字不差
              </span>
            </div>

            <div className="py-7 text-center">
              <h3 className="text-xl font-bold leading-snug text-[var(--text-ink)] sm:text-2xl">
                “{currentRecall.zh}”
              </h3>
              {currentRecall.keyChunk && !recallRevealed && (
                <p className="mt-3 text-xs text-[var(--text-faint)]">
                  关键词提示：试着用上{" "}
                  <span className="font-editorial font-semibold text-[var(--accent)]">
                    {currentRecall.keyChunk}
                  </span>
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                onClick={toggleRecallMic}
                className={`inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-sm font-medium transition ${
                  isRecordingRecall ? "bg-[var(--danger)] text-white animate-pulse" : "btn-primary"
                }`}
              >
                {isRecordingRecall ? (
                  <>
                    <MicOff className="h-4 w-4" /> 说完了，核对原声
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" /> 开口试着说出来
                  </>
                )}
              </button>
              <button
                onClick={() => {
                  setRecallRevealed(true);
                  void playSpeech({ text: currentRecall.en, voice: partnerVoice, rate: 0.96 });
                }}
                className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-medium"
              >
                <Eye className="h-4 w-4" /> 核对地道原声
              </button>
              {recordedAudioUrls[`recall-${currentRecall.id}`] && (
                <button
                  onClick={() => playSelfRecording(`recall-${currentRecall.id}`)}
                  className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-medium text-[var(--accent)]"
                >
                  <Play className="h-3.5 w-3.5 fill-current" /> 听我刚才说的
                </button>
              )}
            </div>

            {recallRevealed && (
              <div className="mt-6 space-y-3 rounded-2xl bg-[var(--bg-subtle)] p-5">
                {recallSpoken && (
                  <div className="text-xs text-[var(--text-muted)]">
                    你刚才说的是：<span className="font-editorial text-[var(--text-ink)]">“{recallSpoken}”</span>
                  </div>
                )}
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                      地道参考表达
                    </div>
                    <p className="font-editorial mt-1 text-base font-semibold text-[var(--text-ink)]">
                      {currentRecall.en}
                    </p>
                  </div>
                  <button
                    onClick={() =>
                      void playSpeech({ text: currentRecall.en, voice: partnerVoice, rate: 0.96 })
                    }
                    className="btn-secondary flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                  >
                    <Volume2 className="h-4 w-4 text-[var(--accent)]" />
                  </button>
                </div>
                {currentRecall.pronunciationTip && (
                  <p className="text-xs text-[var(--text-faint)]">
                    语音提示：{currentRecall.pronunciationTip}
                  </p>
                )}
              </div>
            )}

            <div className="mt-6 flex items-center justify-between border-t border-[var(--border-hairline)] pt-4">
              <button
                disabled={recallIdx === 0}
                onClick={() => {
                  setRecallIdx((i) => Math.max(0, i - 1));
                  setRecallRevealed(false);
                  setRecallSpoken("");
                }}
                className="btn-secondary rounded-xl px-4 py-2 text-xs disabled:opacity-40"
              >
                ← 上一句
              </button>
              {recallIdx < recallItems.length - 1 ? (
                <button
                  onClick={() => {
                    setRecallIdx((i) => i + 1);
                    setRecallRevealed(false);
                    setRecallSpoken("");
                  }}
                  className="btn-primary rounded-xl px-5 py-2 text-xs font-medium"
                >
                  下一句快反 →
                </button>
              ) : (
                <button
                  onClick={() => setPhase("roleplay")}
                  className="btn-primary rounded-xl px-5 py-2 text-xs font-medium"
                >
                  快反完成，进入 AI 实战对话 →
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Phase 3: AI Contextual Roleplay + Rescue Hints */}
      {phase === "roleplay" && (
        <div className="space-y-4">
          <div className="paper-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold">
                  情景实战 · 对话对象：{rp.partnerName} ({rp.partnerRole})
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                  {rp.scenarioSetup}
                </p>
              </div>
              <button
                onClick={() => setShowZhHints((v) => !v)}
                className="btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
              >
                <Eye className="h-3 w-3" /> {showZhHints ? "隐藏中文" : "显示中文"}
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--text-faint)]">鼓励用上：</span>
              {rp.targetExpressions.map((expr) => {
                const used = allUserTextLower.includes(
                  expr.toLowerCase().replace(/\.\.\./g, "").trim().split(" ")[0]
                );
                return (
                  <span
                    key={expr}
                    className={`rounded-full px-2.5 py-0.5 text-xs transition ${
                      used
                        ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                        : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                    }`}
                  >
                    {used ? "✓ " : ""}
                    {expr}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Chat Thread */}
          <div className="paper-card space-y-4 p-5">
            <div className="space-y-4">
              {state.messages.map((msg, idx) => {
                const isPartner = msg.role === "assistant";
                return (
                  <div
                    key={idx}
                    className={`flex flex-col ${isPartner ? "items-start" : "items-end"}`}
                  >
                    <div
                      className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[78%] ${
                        isPartner
                          ? "bg-[var(--bg-subtle)] text-[var(--text-ink)]"
                          : "bg-[var(--accent)] text-white"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className={isPartner ? "font-editorial text-[15px]" : ""}>
                          {msg.content}
                        </p>
                        {isPartner && (
                          <button
                            onClick={async () => {
                              setPlayingMsgIdx(idx);
                              await playSpeech({ text: msg.content, voice: partnerVoice });
                              setPlayingMsgIdx(null);
                            }}
                            className="mt-0.5 shrink-0 text-[var(--text-muted)] hover:text-[var(--accent)]"
                            title="播放语音"
                          >
                            <Volume2
                              className={`h-4 w-4 ${
                                playingMsgIdx === idx ? "text-[var(--accent)]" : ""
                              }`}
                            />
                          </button>
                        )}
                      </div>
                      {isPartner && showZhHints && msg.zhHint && (
                        <p className="mt-1.5 border-t border-[var(--border-hairline)] pt-1.5 text-xs text-[var(--text-muted)]">
                          {msg.zhHint}
                        </p>
                      )}
                    </div>
                    {isPartner && msg.quickTip && (
                      <span className="mt-1 px-1 text-[11px] text-[var(--amber)]">
                        教练提示：{msg.quickTip}
                      </span>
                    )}
                  </div>
                );
              })}

              {sendingTurn && (
                <div className="flex items-center gap-2 text-xs text-[var(--text-faint)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> {rp.partnerName} 正在回复...
                </div>
              )}
            </div>

            {/* Rescue Hints Drawer (卡壳救场锦囊) */}
            <div className="border-t border-[var(--border-hairline)] pt-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <button
                  disabled={loadingHints}
                  onClick={() => void handleGetRescueHints()}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--amber)] hover:underline"
                >
                  {loadingHints ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Lightbulb className="h-3.5 w-3.5" />
                  )}
                  卡壳不知道怎么接话？点此获取 2 个地道救场起手句
                </button>
              </div>

              {rescueHints.length > 0 && (
                <div className="mb-3 grid gap-2 sm:grid-cols-2">
                  {rescueHints.map((h, i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-[var(--amber)]/30 bg-[var(--amber-soft)]/70 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--amber)]">{h.tone}</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => void playSpeech({ text: h.en, rate: 0.96 })}
                            className="text-[var(--text-muted)] hover:text-[var(--accent)]"
                            title="先听示范"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => setChatInput(h.en)}
                            className="font-medium text-[var(--accent)] hover:underline"
                          >
                            填入参考
                          </button>
                        </div>
                      </div>
                      <p className="font-editorial mt-1 text-[13px] text-[var(--text-ink)]">
                        {h.en}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{h.zh}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-end gap-2">
                {!progress.quietMode && (
                  <button
                    onClick={toggleChatMic}
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition ${
                      isRecordingChat
                        ? "bg-[var(--danger)] text-white animate-pulse"
                        : "btn-secondary"
                    }`}
                    title={isRecordingChat ? "停止录音" : "点击语音开口输入"}
                  >
                    {isRecordingChat ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </button>
                )}
                <textarea
                  rows={2}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendTurn();
                    }
                  }}
                  placeholder={
                    progress.quietMode
                      ? "静音保卡模式：用英文直接打字回复（Enter 发送）..."
                      : "点击左侧麦克风开口说，或直接输入英文回复（Enter 发送）..."
                  }
                  className="w-full resize-none rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
                />
                <button
                  disabled={!chatInput.trim() || sendingTurn}
                  onClick={() => void handleSendTurn()}
                  className="btn-primary flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-medium"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              onClick={() => setPhase("recall")}
              className="btn-secondary rounded-xl px-4 py-2 text-sm"
            >
              ← 返回快反开口
            </button>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                disabled={evaluating || userTurns.length === 0}
                onClick={handleEvaluate}
                className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-medium"
              >
                {evaluating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4 text-[var(--amber)]" />
                )}
                {state.feedback ? "重新生成口语复盘" : "结束对话并生成复盘"}
              </button>
              <button
                onClick={async () => {
                  await onUpdateProgress({ speakingDone: true });
                  onNextStep();
                }}
                className="btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium"
              >
                <CheckCircle2 className="h-4 w-4" />
                {progress.quietMode ? "静音跳过/继续微写作 →" : "进入场景微写作 →"}
              </button>
            </div>
          </div>

          {state.feedback && (
            <div className="paper-card space-y-4 border-[var(--accent)]/40 p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                    Speaking Debrief · 口语复盘报告
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--text-ink)]">
                    {state.feedback.fluencyNote}
                  </p>
                </div>
                <div className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <span className="font-editorial text-xl font-bold">
                    {state.feedback.overallScore}
                  </span>
                  <span className="text-[10px]">得分</span>
                </div>
              </div>

              {state.feedback.strengths.length > 0 && (
                <div className="space-y-1 rounded-xl bg-[var(--bg-subtle)] p-3.5 text-xs">
                  <div className="font-semibold text-[var(--accent)]">做得好的地方</div>
                  {state.feedback.strengths.map((s, i) => (
                    <p key={i} className="text-[var(--text-muted)]">
                      • {s}
                    </p>
                  ))}
                </div>
              )}

              {state.feedback.corrections.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-[var(--text-ink)]">
                    表达打磨与纠错（点击可收入复习库）
                  </div>
                  {state.feedback.corrections.map((c, i) => {
                    const saved = savedFronts.has(c.improved.toLowerCase());
                    return (
                      <div
                        key={i}
                        className="rounded-xl border border-[var(--border-hairline)] p-3.5 text-sm"
                      >
                        <p className="text-xs text-[var(--text-faint)] line-through">
                          {c.original}
                        </p>
                        <div className="mt-1 flex items-start justify-between gap-2">
                          <p className="font-editorial font-medium text-[var(--accent)]">
                            {c.improved}
                          </p>
                          <button
                            disabled={saved}
                            onClick={() =>
                              void onSaveCard({
                                front: c.improved,
                                back: c.reasonZh,
                                exampleEn: `原句：${c.original}`,
                                note: "口语对话纠错升级",
                                cardType: "mistake",
                              })
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] disabled:text-[var(--accent)]"
                          >
                            {saved ? <Check className="h-3 w-3" /> : <BookmarkPlus className="h-3 w-3" />}
                            {saved ? "已收藏" : "存卡"}
                          </button>
                        </div>
                        <p className="mt-1 text-xs text-[var(--text-muted)]">{c.reasonZh}</p>
                      </div>
                    );
                  })}
                </div>
              )}

              {state.feedback.nativeUpgrades.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-ink)]">
                    推荐地道升级表达
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {state.feedback.nativeUpgrades.map((u, i) => {
                      const saved = savedFronts.has(u.phrase.toLowerCase());
                      return (
                        <div key={i} className="rounded-xl bg-[var(--bg-subtle)] p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <strong className="font-editorial text-sm text-[var(--text-ink)]">
                              {u.phrase}
                            </strong>
                            <button
                              disabled={saved}
                              onClick={() =>
                                void onSaveCard({
                                  front: u.phrase,
                                  back: u.meaningZh,
                                  exampleEn: u.usageExample,
                                  note: "口语复盘推荐升级表达",
                                  cardType: "expression",
                                })
                              }
                              className="text-[var(--accent)] disabled:opacity-60"
                            >
                              {saved ? "✓ 已存" : "+ 存卡"}
                            </button>
                          </div>
                          <p className="mt-0.5 text-[var(--text-muted)]">{u.meaningZh}</p>
                          <p className="font-editorial mt-1 text-[var(--text-ink)]">
                            “{u.usageExample}”
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
