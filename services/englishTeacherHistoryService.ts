import { createInitialTeacherProgressState } from './englishTeacherCurriculum.js';
import { sanitizeUserKey } from './englishLiveHistoryService.js';
import type {
  TeacherProgressState,
  TeacherSessionSummary,
  TeacherTurnRecord,
} from './englishTeacherTypes.js';

const TEACHER_STORAGE_PREFIX = 'ea_english_teacher_state_v1_';
const MAX_ACTIVE_TURNS = 40;
const MAX_LESSONS_HISTORY = 20;

function getTeacherStorageKey(userId: string): string {
  return `${TEACHER_STORAGE_PREFIX}${sanitizeUserKey(userId)}`;
}

export function normalizeTeacherProgressState(
  userId: string,
  raw: any,
): TeacherProgressState {
  const base = createInitialTeacherProgressState(userId);
  if (!raw || typeof raw !== 'object') return base;
  if (raw.userId && sanitizeUserKey(raw.userId) !== sanitizeUserKey(userId)) {
    return base;
  }

  return {
    userId,
    evaluatedLevel:
      raw.evaluatedLevel === 'A1' ||
      raw.evaluatedLevel === 'A2' ||
      raw.evaluatedLevel === 'B1' ||
      raw.evaluatedLevel === 'B2' ||
      raw.evaluatedLevel === 'C1'
        ? raw.evaluatedLevel
        : base.evaluatedLevel,
    levelScore:
      typeof raw.levelScore === 'number' && Number.isFinite(raw.levelScore)
        ? Math.max(0, Math.min(100, Math.round(raw.levelScore)))
        : base.levelScore,
    levelEvaluated: Boolean(raw.levelEvaluated),
    currentLessonId:
      typeof raw.currentLessonId === 'string' && raw.currentLessonId.trim()
        ? raw.currentLessonId.trim()
        : base.currentLessonId,
    currentStepIndex:
      typeof raw.currentStepIndex === 'number' && raw.currentStepIndex >= 1
        ? Math.floor(raw.currentStepIndex)
        : 1,
    completedLessonIds: Array.isArray(raw.completedLessonIds)
      ? Array.from(new Set(raw.completedLessonIds.filter((x: any) => typeof x === 'string')))
      : [],
    weakAreas: Array.isArray(raw.weakAreas)
      ? raw.weakAreas.filter((x: any) => typeof x === 'string').slice(0, 8)
      : [],
    masteredTopics: Array.isArray(raw.masteredTopics)
      ? raw.masteredTopics.filter((x: any) => typeof x === 'string').slice(0, 12)
      : [],
    recentMistakes: Array.isArray(raw.recentMistakes)
      ? raw.recentMistakes.filter((x: any) => typeof x === 'string').slice(0, 8)
      : [],
    memorySummary:
      typeof raw.memorySummary === 'string' && raw.memorySummary.trim()
        ? raw.memorySummary.trim().slice(0, 800)
        : base.memorySummary,
    totalSpokenAnswers:
      typeof raw.totalSpokenAnswers === 'number' && raw.totalSpokenAnswers >= 0
        ? Math.floor(raw.totalSpokenAnswers)
        : 0,
    correctAnswersCount:
      typeof raw.correctAnswersCount === 'number' && raw.correctAnswersCount >= 0
        ? Math.floor(raw.correctAnswersCount)
        : 0,
    lessonsHistory: Array.isArray(raw.lessonsHistory)
      ? raw.lessonsHistory
          .filter((h: any) => h && typeof h === 'object' && h.id && h.lessonId)
          .slice(0, MAX_LESSONS_HISTORY)
      : [],
    activeTurns: Array.isArray(raw.activeTurns)
      ? raw.activeTurns
          .filter((t: any) => t && typeof t === 'object' && t.id && t.textEn)
          .slice(-MAX_ACTIVE_TURNS)
      : [],
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt
        ? raw.updatedAt
        : new Date().toISOString(),
  };
}

export function readLocalTeacherState(userId: string): TeacherProgressState {
  const base = createInitialTeacherProgressState(userId);
  if (typeof localStorage === 'undefined') return base;
  try {
    const raw = localStorage.getItem(getTeacherStorageKey(userId));
    if (!raw) return base;
    return normalizeTeacherProgressState(userId, JSON.parse(raw));
  } catch {
    return base;
  }
}

export function writeLocalTeacherState(
  userId: string,
  state: TeacherProgressState,
): TeacherProgressState {
  const sanitized = normalizeTeacherProgressState(userId, {
    ...state,
    userId,
    activeTurns: (state.activeTurns || []).slice(-MAX_ACTIVE_TURNS),
    lessonsHistory: (state.lessonsHistory || []).slice(0, MAX_LESSONS_HISTORY),
    updatedAt: new Date().toISOString(),
  });

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(getTeacherStorageKey(userId), JSON.stringify(sanitized));
    } catch {
      // Ignore quota exceeded cleanly
    }
  }

  return sanitized;
}

export async function loadTeacherProgressState(
  userId: string,
  databaseURL?: string,
): Promise<TeacherProgressState> {
  const local = readLocalTeacherState(userId);
  if (!databaseURL) return local;

  try {
    const { getApps, getApp } = await import('firebase/app');
    if (getApps().length === 0) return local;
    const { getDatabase, ref, get } = await import('firebase/database');
    const db = getDatabase(getApp(), databaseURL);
    const snap = await get(
      ref(db, `learning/users/${sanitizeUserKey(userId)}/english_teacher_state`),
    );
    const remoteVal = snap.val();
    if (!remoteVal || typeof remoteVal !== 'object') return local;

    const remote = normalizeTeacherProgressState(userId, remoteVal);
    const localTime = Date.parse(local.updatedAt || '') || 0;
    const remoteTime = Date.parse(remote.updatedAt || '') || 0;

    // Pick the newer/richer snapshot
    const chosen =
      remoteTime > localTime ||
      remote.totalSpokenAnswers > local.totalSpokenAnswers ||
      remote.completedLessonIds.length > local.completedLessonIds.length
        ? remote
        : local;

    writeLocalTeacherState(userId, chosen);
    return chosen;
  } catch {
    return local;
  }
}

export async function saveTeacherProgressState(
  userId: string,
  state: TeacherProgressState,
  databaseURL?: string,
): Promise<TeacherProgressState> {
  if (sanitizeUserKey(state.userId) !== sanitizeUserKey(userId)) {
    throw new Error('User isolation check failed for AI English Teacher state.');
  }

  const saved = writeLocalTeacherState(userId, state);

  if (databaseURL) {
    try {
      const { getApps, getApp } = await import('firebase/app');
      if (getApps().length > 0) {
        const { getDatabase, ref, set } = await import('firebase/database');
        const db = getDatabase(getApp(), databaseURL);
        await set(
          ref(db, `learning/users/${sanitizeUserKey(userId)}/english_teacher_state`),
          saved,
        );
      }
    } catch {
      // Local persistence already safely preserved
    }
  }

  return saved;
}

export async function resetTeacherProgressState(
  userId: string,
  databaseURL?: string,
): Promise<TeacherProgressState> {
  const fresh = createInitialTeacherProgressState(userId);
  return saveTeacherProgressState(userId, fresh, databaseURL);
}

export function appendSessionSummaryToState(
  state: TeacherProgressState,
  summary: TeacherSessionSummary,
  nextTurns: TeacherTurnRecord[],
): TeacherProgressState {
  const existing = (state.lessonsHistory || []).filter((item) => item.id !== summary.id);
  const completedSet = new Set(state.completedLessonIds || []);
  completedSet.add(summary.lessonId);

  return {
    ...state,
    completedLessonIds: Array.from(completedSet),
    lessonsHistory: [summary, ...existing].slice(0, MAX_LESSONS_HISTORY),
    activeTurns: nextTurns.slice(-MAX_ACTIVE_TURNS),
    updatedAt: new Date().toISOString(),
  };
}
