import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  HelpCircle,
  Sparkles,
  BookOpenCheck,
} from 'lucide-react';
import type { EnglishSentenceCorrection } from '../../services/englishCorrectionTypes';

interface EnglishCorrectionCardProps {
  correction: EnglishSentenceCorrection;
}

export const EnglishCorrectionCard: React.FC<EnglishCorrectionCardProps> = ({
  correction,
}) => {
  const [showDetails, setShowDetails] = useState(true);
  const [copied, setCopied] = useState(false);

  if (!correction.hasMistake && !correction.isLowConfidenceAsr) {
    return null;
  }

  // Low speech-recognition confidence note — never mark user grammatically wrong
  if (correction.isLowConfidenceAsr && !correction.hasMistake) {
    return (
      <div
        data-testid="asr-confidence-note"
        className="w-full max-w-[92%] sm:max-w-[88%] mt-1.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/60 px-3.5 py-2.5 text-left"
      >
        <div className="flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300">
          <HelpCircle className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold text-slate-700 dark:text-slate-200">
              Possibly misheard by speech recognition
            </span>
            {correction.asrNote ? (
              <p className="text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                {correction.asrNote}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const handleCopy = async () => {
    if (!correction.correctedSentence) return;
    try {
      await navigator.clipboard.writeText(correction.correctedSentence);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <div
      data-testid="english-correction-card"
      className="w-full max-w-[94%] sm:max-w-[90%] mt-1.5 rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/30 p-3.5 text-left space-y-2.5 shadow-xs"
    >
      {/* Card Header + Quick Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-amber-800 dark:text-amber-300">
          <BookOpenCheck className="w-3.5 h-3.5 shrink-0" />
          <span>English Correction</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            className="min-h-[30px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/70 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-amber-100/60 dark:hover:bg-slate-800 inline-flex items-center gap-1 transition-colors whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="text-emerald-700 dark:text-emerald-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3 shrink-0" />
                <span>Copy</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowDetails((prev) => !prev)}
            className="min-h-[30px] px-2.5 py-1 rounded-lg bg-white/70 dark:bg-slate-900/70 border border-amber-200/80 dark:border-amber-800/60 text-[11px] font-bold text-amber-900 dark:text-amber-200 hover:bg-white dark:hover:bg-slate-800 inline-flex items-center gap-1 transition-colors whitespace-nowrap"
          >
            {showDetails ? (
              <>
                <ChevronUp className="w-3 h-3 shrink-0" />
                <span>Hide details</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3 h-3 shrink-0" />
                <span>Show details</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Corrected Sentence */}
      <div className="rounded-xl bg-white dark:bg-slate-900/90 border border-emerald-200/80 dark:border-emerald-800/60 px-3 py-2">
        <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-0.5">
          Corrected Sentence
        </p>
        <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-relaxed">
          &ldquo;{correction.correctedSentence}&rdquo;
        </p>
      </div>

      {/* Expandable Details */}
      {showDetails && (
        <div className="space-y-2 pt-0.5">
          {/* Original Sentence */}
          <div className="text-xs text-slate-700 dark:text-slate-300">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
              You Said (Original)
            </span>
            <p className="italic text-slate-600 dark:text-slate-300 leading-snug">
              &ldquo;{correction.originalSentence}&rdquo;
            </p>
          </div>

          {/* Highlighted Mistakes */}
          {correction.mistakes.length > 0 && (
            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 block">
                Mistakes Found
              </span>
              <ul className="space-y-1">
                {correction.mistakes.map((m, idx) => (
                  <li
                    key={`${correction.sentenceId}_m${idx}`}
                    className="text-xs text-slate-800 dark:text-slate-200 flex flex-wrap items-baseline gap-1.5"
                  >
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      {m.label}:
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 line-through decoration-rose-500/70">
                      {m.incorrectPart}
                    </span>
                    <span className="text-slate-400">→</span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-semibold">
                      {m.correction}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Short Explanation */}
          {correction.explanation && (
            <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                Explanation
              </span>
              <p>{correction.explanation}</p>
            </div>
          )}

          {/* Optional More Natural Expression */}
          {correction.naturalExpression && (
            <div className="rounded-xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-800/60 px-3 py-2 text-xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1 mb-0.5">
                <Sparkles className="w-3 h-3 shrink-0" />
                More Natural Expression
              </span>
              <p className="font-medium text-indigo-950 dark:text-indigo-100 leading-snug">
                &ldquo;{correction.naturalExpression}&rdquo;
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default EnglishCorrectionCard;
