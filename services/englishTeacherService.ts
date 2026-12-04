import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  getLessonById,
  mapScoreToCefrLevel,
  selectNextCurriculumLesson,
} from './englishTeacherCurriculum.js';
import type {
  StructuredLessonBlueprint,
  TeacherCefrLevel,
  TeacherMistakeCorrection,
  TeacherMistakeItem,
  TeacherProgressState,
  TeacherStepRequest,
  TeacherStepResponse,
} from './englishTeacherTypes.js';

export const TEACHER_PRIMARY_MODEL = 'gemini-4-hydrogen' as const;
export const TEACHER_FALLBACK_MODEL = 'gemini-3.1-flash-lite' as const;

const VALID_MISTAKE_TYPES = new Set<TeacherMistakeItem['type']>([
  'grammar',
  'tense',
  'article',
  'preposition',
  'word_choice',
  'sentence_structure',
  'spelling',
]);

const modelCircuitState = {
  primaryCooldownUntilMs: 0,
};

export function resetTeacherServerCircuitForTests(): void {
  modelCircuitState.primaryCooldownUntilMs = 0;
}

function getServerGeminiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

function createServerAiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isQuotaOrTransientError(err: any): boolean {
  const lower = String(err?.message || err || '').toLowerCase();
  const status = Number(err?.status || err?.statusCode || err?.code || 0);
  return (
    status === 429 ||
    status === 503 ||
    lower.includes('429') ||
    lower.includes('503') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('unavailable') ||
    lower.includes('high demand')
  );
}

function classifyTeacherError(err: any): {
  httpStatus: number;
  errorCode: string;
  message: string;
} {
  const raw = String(err?.message || err || 'AI English Teacher failed to respond.');
  const lower = raw.toLowerCase();
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      httpStatus: 429,
      errorCode: 'QUOTA_EXHAUSTED',
      message: 'AI Teacher voice/lesson service is temporarily busy. Please wait a moment and try again.',
    };
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    return {
      httpStatus: 503,
      errorCode: 'SERVICE_UNAVAILABLE',
      message: 'AI Teacher service is temporarily experiencing high demand. Please retry.',
    };
  }
  if (lower.includes('permission_denied') || lower.includes('api_key_invalid') || lower.includes('401') || lower.includes('403')) {
    return {
      httpStatus: 403,
      errorCode: 'AUTH_ERROR',
      message: 'Server Gemini credentials were rejected.',
    };
  }
  return {
    httpStatus: 500,
    errorCode: 'TEACHER_STEP_FAILED',
    message: raw.replace(/AIza[0-9A-Za-z_-]{15,}/g, '[REDACTED]'),
  };
}

function normalizeForComparison(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/['’`]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeLessonCard(
  fallbackLesson: StructuredLessonBlueprint,
  rawLesson: any,
): StructuredLessonBlueprint {
  if (!rawLesson || typeof rawLesson !== 'object') return fallbackLesson;

  const vocab = Array.isArray(rawLesson.keyVocabulary)
    ? rawLesson.keyVocabulary
        .filter((v: any) => v && typeof v.word === 'string' && typeof v.meaningBn === 'string')
        .slice(0, 4)
        .map((v: any) => ({
          word: String(v.word).trim().slice(0, 50),
          meaningBn: String(v.meaningBn).trim().slice(0, 120),
          pronunciationBn: v.pronunciationBn ? String(v.pronunciationBn).trim().slice(0, 60) : undefined,
          exampleEn: String(v.exampleEn || '').trim().slice(0, 180) || `We use "${v.word}" in daily English.`,
        }))
    : fallbackLesson.keyVocabulary;

  const samples = Array.isArray(rawLesson.sampleSentences)
    ? rawLesson.sampleSentences
        .filter((s: any) => typeof s === 'string' && s.trim().length > 4)
        .slice(0, 3)
        .map((s: string) => s.trim().slice(0, 200))
    : fallbackLesson.sampleSentences;

  return {
    id: fallbackLesson.id,
    level: fallbackLesson.level,
    stepNumber: fallbackLesson.stepNumber,
    category: fallbackLesson.category,
    title: String(rawLesson.title || fallbackLesson.title).trim().slice(0, 90),
    titleBn: String(rawLesson.titleBn || fallbackLesson.titleBn).trim().slice(0, 120),
    objectiveEn: String(rawLesson.objectiveEn || fallbackLesson.objectiveEn).trim().slice(0, 220),
    objectiveBn: String(rawLesson.objectiveBn || fallbackLesson.objectiveBn).trim().slice(0, 240),
    formulaOrRule: String(rawLesson.formulaOrRule || fallbackLesson.formulaOrRule).trim().slice(0, 220),
    ruleExplanationBn: String(rawLesson.ruleExplanationBn || fallbackLesson.ruleExplanationBn)
      .trim()
      .slice(0, 360),
    keyVocabulary: vocab.length > 0 ? vocab : fallbackLesson.keyVocabulary,
    sampleSentences: samples.length > 0 ? samples : fallbackLesson.sampleSentences,
    promptQuestionEn: String(rawLesson.promptQuestionEn || fallbackLesson.promptQuestionEn)
      .trim()
      .slice(0, 260),
  };
}

function normalizeMistakeCorrection(
  studentAnswer: string,
  rawCorr: any,
): TeacherMistakeCorrection | undefined {
  if (!studentAnswer.trim()) return undefined;
  if (!rawCorr || typeof rawCorr !== 'object') {
    return {
      hasMistake: false,
      userSaid: studentAnswer,
      correctedSentence: studentAnswer,
      ruleName: 'Good Spoken Sentence',
      explanationBn: 'আপনার বাক্যটি পরিষ্কার এবং ব্যাকরণগতভাবে সঠিক হয়েছে।',
      mistakes: [],
    };
  }

  const corrected = String(rawCorr.correctedSentence || studentAnswer).trim() || studentAnswer;
  const rawMistakes = Array.isArray(rawCorr.mistakes) ? rawCorr.mistakes : [];
  const mistakes: TeacherMistakeItem[] = rawMistakes
    .filter(
      (m: any) =>
        m &&
        typeof m.incorrectPart === 'string' &&
        typeof m.correction === 'string' &&
        m.incorrectPart.trim() !== m.correction.trim(),
    )
    .slice(0, 5)
    .map((m: any) => {
      const t = String(m.type || 'grammar') as TeacherMistakeItem['type'];
      return {
        type: VALID_MISTAKE_TYPES.has(t) ? t : 'grammar',
        label: String(m.label || 'Grammar correction').trim().slice(0, 60),
        incorrectPart: String(m.incorrectPart).trim().slice(0, 120),
        correction: String(m.correction).trim().slice(0, 120),
      };
    });

  const changed = normalizeForComparison(corrected) !== normalizeForComparison(studentAnswer);
  const hasMistake = Boolean(rawCorr.hasMistake) && (changed || mistakes.length > 0);
  const explanationBn = String(rawCorr.explanationBn || '').trim().slice(0, 480);

  return {
    hasMistake,
    userSaid: studentAnswer,
    correctedSentence: hasMistake ? corrected : studentAnswer,
    ruleName: hasMistake
      ? String(rawCorr.ruleName || 'Grammar & Sentence Structure').trim().slice(0, 80)
      : 'Accurate English',
    explanationBn: hasMistake
      ? explanationBn ||
        `এখানে "${studentAnswer}"-এর পরিবর্তে "${corrected}" বললে ব্যাকরণ ও বাক্যের গঠন সঠিক হয়।`
      : explanationBn || 'দারুণ বলেছেন! আপনার বাক্যটিতে কোনো বড় ভুল পাওয়া যায়নি।',
    naturalTipEn:
      typeof rawCorr.naturalTipEn === 'string' && rawCorr.naturalTipEn.trim()
        ? rawCorr.naturalTipEn.trim().slice(0, 220)
        : undefined,
    mistakes: hasMistake ? mistakes : [],
  };
}

function buildTeacherPrompt(
  input: TeacherStepRequest,
  targetLesson: StructuredLessonBlueprint,
): string {
  const safeName = String(input.userName || 'Student').replace(/[\r\n<>]/g, ' ').trim().slice(0, 48);
  const progress: TeacherProgressState = input.progressState;
  const historyLines = (input.conversationHistory || [])
    .slice(-8)
    .map((h) => `${h.role === 'teacher' ? 'Teacher' : 'Student'}: ${h.textEn}`)
    .join('\n');

  const priorSummary = [
    `Evaluated Level: ${progress.evaluatedLevel} (score ${progress.levelScore}/100, evaluated=${progress.levelEvaluated})`,
    `Completed Lessons (${progress.completedLessonIds.length}): ${progress.completedLessonIds.join(', ') || 'None yet'}`,
    `Weak Areas Remembered: ${progress.weakAreas.join(', ') || 'Still assessing'}`,
    `Mastered Topics: ${progress.masteredTopics.join(', ') || 'None yet'}`,
    `Previous Memory: ${progress.memorySummary}`,
  ].join('\n');

  return `You are an expert, patient, encouraging personal AI English Teacher teaching "${safeName}" (a native Bengali speaker improving spoken English).

STUDENT LEARNING MEMORY & PROGRESS:
${priorSummary}

CURRENT STRUCTURED LESSON:
- ID: ${targetLesson.id}
- CEFR Level: ${targetLesson.level}
- Category: ${targetLesson.category}
- Title: ${targetLesson.title} (${targetLesson.titleBn})
- Objective: ${targetLesson.objectiveEn}
- Formula / Rule: ${targetLesson.formulaOrRule}
- Rule Explanation (Bn): ${targetLesson.ruleExplanationBn}
- Key Vocabulary: ${targetLesson.keyVocabulary.map((v) => `${v.word} (${v.meaningBn})`).join('; ')}
- Suggested Question: ${targetLesson.promptQuestionEn}

ACTION REQUESTED: ${input.action}
${input.studentAnswer ? `STUDENT JUST SPOKE THIS ANSWER: "${input.studentAnswer}"` : 'STUDENT HAS NOT SPOKEN YET — PROACTIVELY START TEACHING NOW.'}

RECENT LESSON DIALOGUE:
${historyLines || 'Starting fresh lesson step.'}

STRICT TEACHING RULES:
1. PROACTIVE TEACHING: Never wait passively. Always lead the lesson step clearly, teach one concrete concept (grammar rule, vocabulary usage, or sentence formation), give 1-2 short examples, and ALWAYS end with a clear spoken question ("questionForStudentEn") and wait for the student's spoken answer.
2. SPOKEN ENGLISH VOICE SCRIPT ("spokenAudioScriptEn"): Write 2-4 crisp, warm, natural English sentences suitable to be spoken aloud (NO markdown, NO asterisks, NO bullet symbols, NO Bengali characters inside spokenAudioScriptEn — keep spokenAudioScriptEn 100% clear English ending with the question so Text-to-Speech sounds natural!).
3. BANGLA EXPLANATIONS ("banglaExplanation"): Write clear, friendly, practical explanation in simple Bengali (বাংলা) explaining what was taught or what the student should do next. Remember previous lessons naturally when starting or advancing!
4. LEVEL EVALUATION: Assess the student's spoken English sentence complexity, tense control, vocabulary, and grammar to update "evaluatedLevel" (A1, A2, B1, B2, C1), "levelScore" (0-100), and "levelEvaluated" (true once the student has spoken at least once or finished diagnostic).
5. MISTAKE CORRECTION WITH BANGLA EXPLANATION (when studentAnswer is provided):
   - Carefully detect grammar, verb tense, article, preposition, vocabulary, or sentence structure mistakes.
   - Ignore missing punctuation or capitalization from speech-to-text (ASR).
   - Provide correctedSentence, exact mistakes array, ruleName, AND a clear helpful "explanationBn" in simple Bengali (বাংলা) explaining WHY the correction is needed and how to remember it.
6. LESSON COMPLETION: Only set "lessonCompleted": true when the student has given a solid answer demonstrating understanding of the current lesson's rule/vocabulary (after at least 1 spoken answer in this lesson), otherwise guide them with another follow-up speaking prompt on the same lesson.`;
}

async function generateTeacherJsonWithFallback(
  ai: GoogleGenAI,
  prompt: string,
): Promise<{ parsed: any; modelUsed: string }> {
  const now = Date.now();
  const candidates: string[] =
    modelCircuitState.primaryCooldownUntilMs > now
      ? [TEACHER_FALLBACK_MODEL]
      : [TEACHER_PRIMARY_MODEL, TEACHER_FALLBACK_MODEL];

  let lastErr: any = null;

  for (const model of candidates) {
    try {
      const config: any = {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            teacherMessageEn: {
              type: Type.STRING,
              description: 'Displayable English teaching message shown in the lesson chat.',
            },
            spokenAudioScriptEn: {
              type: Type.STRING,
              description:
                'Pure spoken English script read aloud by AI Teacher voice (no markdown, no emojis, includes the practice question at the end).',
            },
            banglaExplanation: {
              type: Type.STRING,
              description: 'Helpful teaching note and guidance in simple Bengali (বাংলা).',
            },
            questionForStudentEn: {
              type: Type.STRING,
              description: 'The clear spoken English question waiting for the student answer.',
            },
            isAnswerCorrect: {
              type: Type.BOOLEAN,
              description: 'True if the student answered the lesson question meaningfully/correctly.',
            },
            lessonCompleted: {
              type: Type.BOOLEAN,
              description: 'True if student demonstrated mastery of current lesson step and is ready for next lesson.',
            },
            evaluatedLevel: {
              type: Type.STRING,
              description: 'Updated CEFR level: A1, A2, B1, B2, or C1.',
            },
            levelScore: {
              type: Type.NUMBER,
              description: 'Updated numeric English readiness score from 0 to 100.',
            },
            levelEvaluated: {
              type: Type.BOOLEAN,
              description: 'True once student level has been evaluated.',
            },
            updatedWeakAreas: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            updatedMasteredTopics: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            updatedMemorySummary: {
              type: Type.STRING,
              description:
                'Concise 1-2 sentence summary of what the teacher remembers about this student progress and mistakes.',
            },
            lessonCardPatch: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                titleBn: { type: Type.STRING },
                objectiveEn: { type: Type.STRING },
                objectiveBn: { type: Type.STRING },
                formulaOrRule: { type: Type.STRING },
                ruleExplanationBn: { type: Type.STRING },
                promptQuestionEn: { type: Type.STRING },
              },
            },
            mistakeCorrection: {
              type: Type.OBJECT,
              properties: {
                hasMistake: { type: Type.BOOLEAN },
                correctedSentence: { type: Type.STRING },
                ruleName: { type: Type.STRING },
                explanationBn: {
                  type: Type.STRING,
                  description: 'Clear explanation of the spoken mistake in simple Bengali (বাংলা).',
                },
                naturalTipEn: { type: Type.STRING },
                mistakes: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      type: { type: Type.STRING },
                      label: { type: Type.STRING },
                      incorrectPart: { type: Type.STRING },
                      correction: { type: Type.STRING },
                    },
                    required: ['type', 'label', 'incorrectPart', 'correction'],
                  },
                },
              },
              required: ['hasMistake', 'correctedSentence', 'explanationBn'],
            },
          },
          required: [
            'teacherMessageEn',
            'spokenAudioScriptEn',
            'banglaExplanation',
            'questionForStudentEn',
            'evaluatedLevel',
            'levelScore',
            'levelEvaluated',
            'updatedMemorySummary',
          ],
        },
      };

      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Teacher request timed out')), 25000),
      );

      const response: any = await Promise.race([
        ai.models.generateContent({
          model,
          contents: prompt,
          config,
        }),
        timeoutPromise,
      ]);

      const parsed = JSON.parse((response?.text ?? '{}').trim());
      return { parsed, modelUsed: model };
    } catch (err: any) {
      lastErr = err;
      if (model === TEACHER_PRIMARY_MODEL && isQuotaOrTransientError(err)) {
        modelCircuitState.primaryCooldownUntilMs = Date.now() + 10 * 60 * 1000;
        continue;
      }
      if (!isQuotaOrTransientError(err)) {
        throw err;
      }
    }
  }

  throw lastErr || new Error('All AI Teacher models failed.');
}

export async function runAiEnglishTeacherStep(
  input: TeacherStepRequest,
): Promise<TeacherStepResponse> {
  const apiKey = getServerGeminiKey();
  if (!apiKey) {
    return {
      ok: false,
      httpStatus: 503,
      errorCode: 'API_KEY_MISSING',
      error: 'Gemini API key is not configured on the server.',
    };
  }

  const progress = input.progressState;
  const studentAnswer = String(input.studentAnswer || '').replace(/\s+/g, ' ').trim().slice(0, 700);

  if (input.action === 'submit_answer' && !studentAnswer) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_INPUT',
      error: 'Please speak or enter your English answer first.',
    };
  }

  const targetLesson: StructuredLessonBlueprint = (() => {
    if (input.action === 'next_lesson') {
      const completedWithCurrent = Array.from(
        new Set([...(progress.completedLessonIds || []), progress.currentLessonId].filter(Boolean)),
      );
      return selectNextCurriculumLesson({
        evaluatedLevel: progress.evaluatedLevel,
        completedLessonIds: completedWithCurrent,
        focusArea: input.focusArea,
        requestedLessonId: input.requestedLessonId,
      });
    }
    if (input.requestedLessonId) {
      return getLessonById(input.requestedLessonId);
    }
    if (input.currentLesson?.id) {
      return input.currentLesson;
    }
    return selectNextCurriculumLesson({
      evaluatedLevel: progress.evaluatedLevel,
      completedLessonIds: progress.completedLessonIds || [],
      focusArea: input.focusArea,
      requestedLessonId: progress.currentLessonId,
    });
  })();

  try {
    const ai = createServerAiClient(apiKey);
    const prompt = buildTeacherPrompt(
      {
        ...input,
        studentAnswer,
      },
      targetLesson,
    );

    const { parsed, modelUsed } = await generateTeacherJsonWithFallback(ai, prompt);

    const safeLevelScore =
      typeof parsed.levelScore === 'number' && Number.isFinite(parsed.levelScore)
        ? Math.max(5, Math.min(100, Math.round(parsed.levelScore)))
        : progress.levelScore;

    const validLevels = new Set<TeacherCefrLevel>(['A1', 'A2', 'B1', 'B2', 'C1']);
    const evaluatedLevel: TeacherCefrLevel = validLevels.has(parsed.evaluatedLevel)
      ? parsed.evaluatedLevel
      : mapScoreToCefrLevel(safeLevelScore);

    const questionForStudentEn =
      String(parsed.questionForStudentEn || targetLesson.promptQuestionEn).trim().slice(0, 300) ||
      targetLesson.promptQuestionEn;

    const teacherMessageEn =
      String(parsed.teacherMessageEn || '').trim().slice(0, 900) ||
      `Welcome! Today we are practicing ${targetLesson.title}. ${questionForStudentEn}`;

    const rawAudioScript =
      String(parsed.spokenAudioScriptEn || teacherMessageEn)
        .replace(/[*_`#]/g, '')
        .trim()
        .slice(0, 900) || teacherMessageEn;

    const spokenAudioScriptEn = rawAudioScript.includes('?')
      ? rawAudioScript
      : `${rawAudioScript} ${questionForStudentEn}`;

    const banglaExplanation =
      String(parsed.banglaExplanation || targetLesson.ruleExplanationBn).trim().slice(0, 800) ||
      targetLesson.ruleExplanationBn;

    const activeLesson = sanitizeLessonCard(targetLesson, parsed.lessonCardPatch);

    const mistakeCorrection =
      input.action === 'submit_answer'
        ? normalizeMistakeCorrection(studentAnswer, parsed.mistakeCorrection)
        : undefined;

    const lessonCompleted = Boolean(parsed.lessonCompleted) && input.action === 'submit_answer';

    const nextRecommended = selectNextCurriculumLesson({
      evaluatedLevel,
      completedLessonIds: lessonCompleted
        ? Array.from(new Set([...(progress.completedLessonIds || []), activeLesson.id]))
        : progress.completedLessonIds || [],
      focusArea: input.focusArea,
    });

    const updatedWeakAreas = Array.isArray(parsed.updatedWeakAreas)
      ? parsed.updatedWeakAreas.filter((x: any) => typeof x === 'string' && x.trim()).slice(0, 6)
      : progress.weakAreas;

    const updatedMasteredTopics = Array.isArray(parsed.updatedMasteredTopics)
      ? parsed.updatedMasteredTopics.filter((x: any) => typeof x === 'string' && x.trim()).slice(0, 10)
      : progress.masteredTopics;

    const updatedMemorySummary =
      String(parsed.updatedMemorySummary || progress.memorySummary).trim().slice(0, 600) ||
      progress.memorySummary;

    return {
      ok: true,
      teacherMessageEn,
      spokenAudioScriptEn,
      banglaExplanation,
      questionForStudentEn,
      activeLesson,
      ...(mistakeCorrection ? { mistakeCorrection } : {}),
      isAnswerCorrect:
        typeof parsed.isAnswerCorrect === 'boolean' ? parsed.isAnswerCorrect : undefined,
      lessonCompleted,
      recommendedNextLessonId: nextRecommended.id,
      evaluatedLevel,
      levelScore: safeLevelScore,
      levelEvaluated:
        Boolean(parsed.levelEvaluated) ||
        progress.levelEvaluated ||
        input.action === 'submit_answer',
      updatedWeakAreas,
      updatedMasteredTopics,
      updatedMemorySummary,
      modelUsed,
    };
  } catch (err: any) {
    const classified = classifyTeacherError(err);
    return {
      ok: false,
      httpStatus: classified.httpStatus,
      errorCode: classified.errorCode,
      error: classified.message,
    };
  }
}
