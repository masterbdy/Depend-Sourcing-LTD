import React, { useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  GraduationCap,
  Languages,
  RotateCcw,
} from 'lucide-react';
import {
  STRUCTURED_ENGLISH_CURRICULUM,
  TEACHER_LEVEL_METADATA,
} from '../../services/englishTeacherCurriculum';
import type {
  StructuredLessonBlueprint,
  TeacherFocusArea,
  TeacherMistakeCorrection,
  TeacherProgressState,
} from '../../services/englishTeacherTypes';

const FOCUS_OPTIONS: Array<{ id: TeacherFocusArea; label: string }> = [
  { id: 'auto', label: 'Smart Next' },
  { id: 'diagnostic', label: 'Level Check' },
  { id: 'grammar', label: 'Grammar' },
  { id: 'vocabulary', label: 'Vocabulary' },
  { id: 'sentence_formation', label: 'Sentences' },
];

export const TeacherBanglaCorrectionCard: React.FC<{
  correction: TeacherMistakeCorrection;
}> = ({ correction }) => {
  if (!correction.hasMistake) {
    return (
      <div className="mt-2 max-w-[88%] rounded-2xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/80 dark:bg-emerald-950/40 px-3 py-2 text-xs space-y-1">
        <div className="flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>সঠিক ইংরেজি · {correction.ruleName}</span>
        </div>
        {correction.explanationBn && (
          <p className="text-[11px] text-slate-700 dark:text-slate-200 leading-relaxed">
            {correction.explanationBn}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="mt-2 max-w-[88%] rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/40 p-3 text-xs space-y-2 shadow-sm">
      <div className="flex items-center gap-1.5 font-black text-amber-800 dark:text-amber-200">
        <Languages className="w-3.5 h-3.5 shrink-0" />
        <span>Teacher Correction · {correction.ruleName}</span>
      </div>

      <div className="space-y-1">
        <p className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
          আপনি বলেছেন:{' '}
          <span className="font-semibold line-through">{correction.userSaid}</span>
        </p>
        <p className="text-xs font-black text-emerald-700 dark:text-emerald-300">
          সঠিক ইংরেজি: {correction.correctedSentence}
        </p>
      </div>

      {correction.mistakes.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {correction.mistakes.map((m, idx) => (
            <span
              key={`${m.incorrectPart}_${idx}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-amber-200 dark:border-amber-700 text-[11px]"
            >
              <span className="text-rose-600 dark:text-rose-400 line-through">
                {m.incorrectPart}
              </span>
              <span className="text-slate-400">→</span>
              <span className="font-bold text-emerald-700 dark:text-emerald-300">
                {m.correction}
              </span>
            </span>
          ))}
        </div>
      )}

      <div className="pt-1 border-t border-amber-200/80 dark:border-amber-800/60">
        <span className="block text-[10px] font-bold text-amber-800 dark:text-amber-300 mb-0.5">
          বাংলায় ব্যাখ্যা
        </span>
        <p className="text-[11px] text-slate-800 dark:text-slate-100 leading-relaxed">
          {correction.explanationBn}
        </p>
      </div>

      {correction.naturalTipEn && (
        <p className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
          Natural Tip: &ldquo;{correction.naturalTipEn}&rdquo;
        </p>
      )}
    </div>
  );
};

interface AiEnglishTeacherPanelProps {
  progress: TeacherProgressState | null;
  activeLesson: StructuredLessonBlueprint;
  focusArea: TeacherFocusArea;
  isCallActive: boolean;
  onSelectFocusArea: (area: TeacherFocusArea) => void;
  onSelectLesson: (lesson: StructuredLessonBlueprint) => void;
  onNextLesson: () => void;
  onResetProgress: () => void;
}

export const AiEnglishTeacherPanel: React.FC<AiEnglishTeacherPanelProps> = ({
  progress,
  activeLesson,
  focusArea,
  isCallActive,
  onSelectFocusArea,
  onSelectLesson,
  onNextLesson,
  onResetProgress,
}) => {
  const [showRoadmap, setShowRoadmap] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const levelMeta =
    TEACHER_LEVEL_METADATA[progress?.evaluatedLevel || 'A1'] || TEACHER_LEVEL_METADATA.A1;
  const completedCount = progress?.completedLessonIds.length || 0;

  return (
    <div className="space-y-3 pt-1">
      {/* Level, Progress & Memory Strip */}
      <div className="rounded-2xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/50 dark:bg-indigo-950/30 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-lg bg-indigo-600 text-white text-[10px] font-black">
              {levelMeta.label}
            </span>
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
              Mastery {progress?.levelScore ?? 20}% · {completedCount}/
              {STRUCTURED_ENGLISH_CURRICULUM.length} lessons
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowRoadmap((prev) => !prev)}
            className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>{showRoadmap ? 'Hide Curriculum' : 'All Lessons'}</span>
          </button>
        </div>

        {/* Remembered Teacher Memory Summary */}
        {progress?.memorySummary && (
          <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
            <strong className="text-indigo-700 dark:text-indigo-300">Teacher Memory:</strong>{' '}
            {progress.memorySummary}
          </p>
        )}

        {/* Focus Track Filter */}
        <div className="flex flex-wrap gap-1.5">
          {FOCUS_OPTIONS.map((opt) => {
            const active = focusArea === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectFocusArea(opt.id)}
                className={`px-2.5 py-1 rounded-xl border text-[11px] font-bold transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : 'bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Active Structured Lesson Card */}
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                Step {activeLesson.stepNumber} · {activeLesson.level} ·{' '}
                {activeLesson.category.replace('_', ' ')}
              </p>
              <h4 className="text-xs font-black text-slate-900 dark:text-white">
                {activeLesson.title}
              </h4>
              <p className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                {activeLesson.titleBn}
              </p>
            </div>
            <button
              type="button"
              onClick={onNextLesson}
              className="px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
              title={
                isCallActive
                  ? 'Advance to the next lesson with your live Gemini voice teacher'
                  : 'Prepare the next lesson'
              }
            >
              <span>Next Lesson</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 px-2.5 py-2 space-y-1">
            <p className="text-[11px] font-black text-slate-900 dark:text-white">
              {activeLesson.formulaOrRule}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {activeLesson.ruleExplanationBn}
            </p>
          </div>

          {activeLesson.keyVocabulary.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {activeLesson.keyVocabulary.map((vocab) => (
                <span
                  key={vocab.word}
                  className="px-2 py-1 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-800/60 text-[11px] text-slate-800 dark:text-slate-200"
                >
                  <strong>{vocab.word}</strong> — {vocab.meaningBn}
                </span>
              ))}
            </div>
          )}

          <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
            Practice Question: {activeLesson.promptQuestionEn}
          </p>
        </div>

        {/* Optional Expandable Curriculum List */}
        {showRoadmap && (
          <div className="max-h-52 overflow-y-auto space-y-1.5 pt-1 pr-1">
            {STRUCTURED_ENGLISH_CURRICULUM.map((lesson) => {
              const done = progress?.completedLessonIds.includes(lesson.id);
              const selected = lesson.id === activeLesson.id;
              return (
                <button
                  key={lesson.id}
                  type="button"
                  onClick={() => {
                    onSelectLesson(lesson);
                    setShowRoadmap(false);
                  }}
                  className={`w-full px-3 py-2 rounded-xl border text-left text-xs transition-colors flex items-center justify-between gap-2 ${
                    selected
                      ? 'border-indigo-600 bg-white dark:bg-slate-900 font-bold'
                      : 'border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 hover:border-indigo-400'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-slate-900 dark:text-white font-bold">
                      {lesson.stepNumber}. {lesson.title} ({lesson.level})
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {lesson.titleBn}
                    </p>
                  </div>
                  {done && (
                    <Award className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Weak Areas + Safe Progress Reset */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {progress?.weakAreas &&
              progress.weakAreas.slice(0, 3).map((area) => (
                <span
                  key={area}
                  className="px-2 py-0.5 rounded-md bg-amber-100/80 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-semibold"
                >
                  Focus: {area}
                </span>
              ))}
          </div>

          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1 font-bold text-slate-500 hover:text-rose-600 dark:hover:text-rose-400"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Progress</span>
            </button>
          ) : (
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmReset(false);
                  onResetProgress();
                }}
                className="px-2 py-0.5 rounded bg-rose-600 text-white font-bold"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-bold"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AiEnglishTeacherPanel;
