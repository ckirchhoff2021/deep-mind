import React, { useState } from 'react';
import { CheckCircle2, XCircle, HelpCircle, RotateCcw } from 'lucide-react';

export interface QuizQuestion {
  question: string;
  options: string[];
  answerIndex: number;
  explanation: string;
}

interface QuizBlockProps {
  chapterId: string;
  questions: QuizQuestion[];
  onComplete?: () => void;
}

export const QuizBlock: React.FC<QuizBlockProps> = ({ chapterId, questions, onComplete }) => {
  const [selected, setSelected] = useState<Record<number, number>>({});

  const answeredCount = Object.keys(selected).length;
  const correctCount = questions.reduce(
    (acc, q, idx) => acc + (selected[idx] === q.answerIndex ? 1 : 0),
    0
  );

  const handleSelect = (qIdx: number, optIdx: number) => {
    if (selected[qIdx] !== undefined) return;
    const next = { ...selected, [qIdx]: optIdx };
    setSelected(next);
    if (Object.keys(next).length === questions.length && onComplete) {
      onComplete();
    }
  };

  return (
    <section className="my-10 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-5 border-b border-stone-100">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center">
            <HelpCircle className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-base font-bold text-stone-900">本章概念自测</h3>
            <p className="text-xs text-stone-500">检验你对核心公式与算法本质的理解</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-stone-100 text-stone-700">
            已完成 {answeredCount}/{questions.length} · 答对 {correctCount}
          </span>
          {answeredCount > 0 && (
            <button
              type="button"
              onClick={() => setSelected({})}
              className="text-xs text-stone-500 hover:text-stone-900 flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重做
            </button>
          )}
        </div>
      </div>

      <div className="space-y-6">
        {questions.map((q, qIdx) => {
          const picked = selected[qIdx];
          const isAnswered = picked !== undefined;
          return (
            <div key={`${chapterId}-q-${qIdx}`} className="space-y-2.5">
              <p className="text-sm font-semibold text-stone-900 leading-relaxed">
                {qIdx + 1}. {q.question}
              </p>
              <div className="grid grid-cols-1 gap-2">
                {q.options.map((opt, oIdx) => {
                  const isCorrectOpt = oIdx === q.answerIndex;
                  const isPicked = picked === oIdx;
                  let cls =
                    'border-stone-200 bg-stone-50/50 hover:bg-amber-50/50 hover:border-amber-300 text-stone-800';
                  if (isAnswered) {
                    if (isCorrectOpt) {
                      cls = 'border-emerald-400 bg-emerald-50 text-emerald-950 font-medium';
                    } else if (isPicked) {
                      cls = 'border-rose-300 bg-rose-50 text-rose-900';
                    } else {
                      cls = 'border-stone-200/70 bg-stone-50/30 text-stone-400';
                    }
                  }

                  return (
                    <button
                      key={oIdx}
                      type="button"
                      disabled={isAnswered}
                      onClick={() => handleSelect(qIdx, oIdx)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-sm transition-all flex items-start justify-between gap-3 ${cls} ${
                        !isAnswered ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <span>
                        <span className="font-mono text-xs font-bold mr-2 opacity-60">
                          {String.fromCharCode(65 + oIdx)}.
                        </span>
                        {opt}
                      </span>
                      {isAnswered && isCorrectOpt && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      )}
                      {isAnswered && isPicked && !isCorrectOpt && (
                        <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                      )}
                    </button>
                  );
                })}
              </div>
              {isAnswered && (
                <div
                  className={`p-3 rounded-xl text-xs leading-relaxed border ${
                    picked === q.answerIndex
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                      : 'bg-amber-50/70 border-amber-200 text-amber-950'
                  }`}
                >
                  <span className="font-semibold">解析：</span>
                  {q.explanation}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
