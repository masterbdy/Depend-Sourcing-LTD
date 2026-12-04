import type {
  StructuredLessonBlueprint,
  TeacherProgressState,
  TeacherStepRequest,
  TeacherStepResponse,
} from './englishTeacherTypes.js';

export async function requestTeacherStep(
  payload: TeacherStepRequest,
  options?: { idToken?: string; signal?: AbortSignal },
): Promise<TeacherStepResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-User-ID': payload.userId,
  };
  if (payload.userName) {
    headers['X-User-Name'] = payload.userName;
  }
  if (options?.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }

  const resp = await fetch('/api/english-teacher/step', {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    signal: options?.signal,
    body: JSON.stringify(payload),
  });

  const data: any = await resp.json().catch(() => null);
  if (!resp.ok || !data?.ok) {
    return {
      ok: false,
      httpStatus: resp.status,
      errorCode: data?.errorCode || 'TEACHER_STEP_FAILED',
      error: data?.error || `AI English Teacher evaluation failed (HTTP ${resp.status}).`,
    };
  }

  return data as TeacherStepResponse;
}

export function buildTeacherLiveContextSummary(
  progress: TeacherProgressState | null,
  activeLesson: StructuredLessonBlueprint,
): string {
  const level = progress?.evaluatedLevel || 'A1';
  const score = progress?.levelScore ?? 20;
  const completedCount = progress?.completedLessonIds?.length || 0;
  const weakAreas =
    progress?.weakAreas && progress.weakAreas.length > 0
      ? progress.weakAreas.join(', ')
      : 'still assessing';
  const memory = progress?.memorySummary || 'Starting interactive AI English Teacher.';

  return [
    `Student CEFR Level: ${level} (${score}/100, evaluated=${Boolean(progress?.levelEvaluated)})`,
    `Completed Lessons: ${completedCount}`,
    `Remembered Weak Areas: ${weakAreas}`,
    `Previous Learning Memory: ${memory}`,
    `Active Structured Lesson: ${activeLesson.title} (${activeLesson.level}, ${activeLesson.category})`,
    `Rule/Formula: ${activeLesson.formulaOrRule}`,
    `Key Vocabulary: ${activeLesson.keyVocabulary.map((v) => v.word).join(', ')}`,
    `Practice Prompt: ${activeLesson.promptQuestionEn}`,
  ].join(' | ');
}

export function buildTeacherInitialGreetingPrompt(
  progress: TeacherProgressState | null,
  activeLesson: StructuredLessonBlueprint,
): string {
  const hasPrevious = (progress?.completedLessonIds?.length || 0) > 0 || Boolean(progress?.levelEvaluated);
  if (hasPrevious) {
    return `Welcome me back as my personal AI English Teacher, briefly mention my current level (${progress?.evaluatedLevel || 'A1'}) or previous progress, introduce today's lesson "${activeLesson.title}", give one short example, and ask me the opening question: "${activeLesson.promptQuestionEn}" Wait for my spoken answer.`;
  }
  return `Start our interactive English Teacher session right away! Welcome me warmly, briefly explain you will check my English level and teach step by step (${activeLesson.title}), give one quick example, and ask me the opening question: "${activeLesson.promptQuestionEn}" Wait for my spoken answer.`;
}
