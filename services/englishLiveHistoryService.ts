import type {
  EnglishLiveConversationMode,
  EnglishLiveVoiceId,
} from './englishLiveConfig.js';
import type { EnglishSentenceCorrection } from './englishCorrectionTypes.js';
import type { TeacherMistakeCorrection } from './englishTeacherTypes.js';
import { getLiveAiMemoryToken } from './liveAiAuthClient.js';

export interface EnglishLiveTranscriptTurn {
  id: string;
  speaker: 'user' | 'ai';
  text: string;
  bengaliTranslation?: string;
  timestamp: string;
  createdAtMs: number;
  corrections?: EnglishSentenceCorrection[];
  teacherCorrection?: TeacherMistakeCorrection;
}

export interface EnglishLivePreferences {
  showBengaliTranslation: boolean;
}

export const DEFAULT_ENGLISH_LIVE_PREFS: EnglishLivePreferences = {
  showBengaliTranslation: false,
};

export interface EnglishLiveSessionRecord {
  id: string;
  userId: string;
  userName?: string;
  language: 'en';
  mode: EnglishLiveConversationMode;
  practiceTopic: string;
  voiceName: EnglishLiveVoiceId;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  turns: EnglishLiveTranscriptTurn[];
  previewText: string;
}

const STORAGE_PREFIX = 'ea_live_friend_sessions_';
const PREFS_STORAGE_PREFIX = 'ea_live_prefs_';
const MAX_SAVED_SESSIONS = 25;

export function sanitizeUserKey(raw: string): string {
  return String(raw || 'guest')
    .trim()
    .replace(/[.#$[\]/\\?\s]+/g, '_')
    .toLowerCase();
}

export async function resolveEnglishLiveUserId(params: {
  currentUser: string | null;
  staffId?: string | null;
  explicitFirebaseUid?: string | null;
}): Promise<{ userId: string; authSource: 'firebase_uid' | 'staff_id' | 'session_user'; idToken?: string }> {
  if (params.explicitFirebaseUid && params.explicitFirebaseUid.trim()) {
    return {
      userId: sanitizeUserKey(params.explicitFirebaseUid),
      authSource: 'firebase_uid',
    };
  }

  try {
    const { getApps, getApp } = await import('firebase/app');
    if (getApps().length > 0) {
      const { getAuth } = await import('firebase/auth');
      const auth = getAuth(getApp());
      if (auth.currentUser?.uid) {
        let idToken: string | undefined;
        try {
          idToken = await auth.currentUser.getIdToken();
        } catch {}
        return {
          userId: sanitizeUserKey(auth.currentUser.uid),
          authSource: 'firebase_uid',
          idToken,
        };
      }
    }
  } catch {
    // Fallback cleanly to active session identity if Firebase Auth isn't active
  }

  const memoryToken = getLiveAiMemoryToken() || undefined;

  if (params.staffId && params.staffId.trim()) {
    return {
      userId: `staff_${sanitizeUserKey(params.staffId)}`,
      authSource: 'staff_id',
      idToken: memoryToken,
    };
  }

  return {
    userId: `user_${sanitizeUserKey(params.currentUser || 'learner')}`,
    authSource: 'session_user',
    idToken: memoryToken,
  };
}

function getLocalStorageKey(userId: string): string {
  return `${STORAGE_PREFIX}${sanitizeUserKey(userId)}`;
}

export function readLocalSessions(userId: string): EnglishLiveSessionRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getLocalStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && item.userId === userId && item.id)
      .sort((a, b) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime());
  } catch {
    return [];
  }
}

export function writeLocalSessions(userId: string, sessions: EnglishLiveSessionRecord[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const isolated = sessions
      .filter((item) => item && item.userId === userId)
      .slice(0, MAX_SAVED_SESSIONS);
    localStorage.setItem(getLocalStorageKey(userId), JSON.stringify(isolated));
  } catch {
    // Ignore storage quota issues safely
  }
}

export async function loadEnglishLiveSessions(
  userId: string,
  databaseURL?: string,
): Promise<EnglishLiveSessionRecord[]> {
  const local = readLocalSessions(userId);
  if (!databaseURL) return local;

  try {
    const { getApps, getApp } = await import('firebase/app');
    if (getApps().length === 0) return local;
    const { getDatabase, ref, get } = await import('firebase/database');
    const db = getDatabase(getApp(), databaseURL);
    const snap = await get(ref(db, `learning/users/${sanitizeUserKey(userId)}/english_live_sessions`));
    const val = snap.val();
    if (!val || typeof val !== 'object') return local;

    const remoteList: EnglishLiveSessionRecord[] = (Object.values(val) as any[])
      .filter((s) => s && typeof s === 'object' && s.id && s.userId === userId)
      .map((s) => ({
        ...s,
        turns: Array.isArray(s.turns) ? s.turns : [],
      }));

    const merged = new Map<string, EnglishLiveSessionRecord>();
    for (const s of local) merged.set(s.id, s);
    for (const s of remoteList) merged.set(s.id, s);

    const sorted = Array.from(merged.values())
      .sort((a, b) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime())
      .slice(0, MAX_SAVED_SESSIONS);

    writeLocalSessions(userId, sorted);
    return sorted;
  } catch {
    return local;
  }
}

export async function saveEnglishLiveSession(
  userId: string,
  session: EnglishLiveSessionRecord,
  databaseURL?: string,
): Promise<EnglishLiveSessionRecord[]> {
  if (session.userId !== userId) {
    throw new Error('User isolation check failed: cannot save session across different users.');
  }

  // Strictly strip any audio buffers if accidentally attached — never save raw mic recordings
  const sanitizedSession: EnglishLiveSessionRecord = {
    id: session.id,
    userId,
    userName: session.userName,
    language: 'en',
    mode: session.mode,
    practiceTopic: session.practiceTopic,
    voiceName: session.voiceName,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    durationSeconds: Math.max(0, Math.round(session.durationSeconds)),
    turns: (session.turns || []).slice(-120).map((t) => ({
      id: t.id,
      speaker: t.speaker,
      text: String(t.text || '').trim(),
      ...(t.bengaliTranslation && String(t.bengaliTranslation).trim()
        ? { bengaliTranslation: String(t.bengaliTranslation).trim().slice(0, 2000) }
        : {}),
      timestamp: t.timestamp,
      createdAtMs: t.createdAtMs,
      ...(Array.isArray(t.corrections) && t.corrections.length > 0
        ? { corrections: t.corrections.slice(0, 12) }
        : {}),
      ...(t.teacherCorrection ? { teacherCorrection: t.teacherCorrection } : {}),
    })),
    previewText: session.previewText,
  };

  const existing = readLocalSessions(userId).filter((s) => s.id !== sanitizedSession.id);
  const updated = [sanitizedSession, ...existing].slice(0, MAX_SAVED_SESSIONS);
  writeLocalSessions(userId, updated);

  if (databaseURL) {
    try {
      const { getApps, getApp } = await import('firebase/app');
      if (getApps().length > 0) {
        const { getDatabase, ref, set } = await import('firebase/database');
        const db = getDatabase(getApp(), databaseURL);
        await set(
          ref(
            db,
            `learning/users/${sanitizeUserKey(userId)}/english_live_sessions/${sanitizeUserKey(sanitizedSession.id)}`,
          ),
          sanitizedSession,
        );
      }
    } catch {
      // Local persistence already preserved cleanly
    }
  }

  return updated;
}

export async function deleteEnglishLiveSession(
  userId: string,
  sessionId: string,
  databaseURL?: string,
): Promise<EnglishLiveSessionRecord[]> {
  const updated = readLocalSessions(userId).filter((s) => s.id !== sessionId);
  writeLocalSessions(userId, updated);

  if (databaseURL) {
    try {
      const { getApps, getApp } = await import('firebase/app');
      if (getApps().length > 0) {
        const { getDatabase, ref, remove } = await import('firebase/database');
        const db = getDatabase(getApp(), databaseURL);
        await remove(
          ref(
            db,
            `learning/users/${sanitizeUserKey(userId)}/english_live_sessions/${sanitizeUserKey(sessionId)}`,
          ),
        );
      }
    } catch {}
  }

  return updated;
}

export async function clearEnglishLiveHistory(
  userId: string,
  databaseURL?: string,
): Promise<void> {
  writeLocalSessions(userId, []);
  if (databaseURL) {
    try {
      const { getApps, getApp } = await import('firebase/app');
      if (getApps().length > 0) {
        const { getDatabase, ref, remove } = await import('firebase/database');
        const db = getDatabase(getApp(), databaseURL);
        await remove(ref(db, `learning/users/${sanitizeUserKey(userId)}/english_live_sessions`));
      }
    } catch {}
  }
}

export function buildResumeSummary(session: EnglishLiveSessionRecord): string {
  const recent = (session.turns || []).slice(-6);
  if (recent.length === 0) {
    return `Previous ${session.mode} conversation on "${session.practiceTopic}".`;
  }
  const lines = recent.map((t) => `${t.speaker === 'user' ? 'User' : 'Alex'}: ${t.text}`);
  return `Topic: ${session.practiceTopic}. Recent turns -> ${lines.join(' | ')}`.slice(0, 880);
}

function getPrefsStorageKey(userId: string): string {
  return `${PREFS_STORAGE_PREFIX}${sanitizeUserKey(userId)}`;
}

export function readLocalEnglishLivePreferences(userId: string): EnglishLivePreferences {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_ENGLISH_LIVE_PREFS };
  }
  try {
    const raw = localStorage.getItem(getPrefsStorageKey(userId));
    if (!raw) return { ...DEFAULT_ENGLISH_LIVE_PREFS };
    const parsed = JSON.parse(raw);
    return {
      showBengaliTranslation: Boolean(parsed?.showBengaliTranslation),
    };
  } catch {
    return { ...DEFAULT_ENGLISH_LIVE_PREFS };
  }
}

export function writeLocalEnglishLivePreferences(
  userId: string,
  prefs: EnglishLivePreferences,
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const normalized: EnglishLivePreferences = {
      showBengaliTranslation: Boolean(prefs.showBengaliTranslation),
    };
    localStorage.setItem(getPrefsStorageKey(userId), JSON.stringify(normalized));
  } catch {
    // Ignore storage quota issues safely
  }
}

export async function loadEnglishLivePreferences(
  userId: string,
  databaseURL?: string,
): Promise<EnglishLivePreferences> {
  const local = readLocalEnglishLivePreferences(userId);
  if (!databaseURL) return local;

  try {
    const { getApps, getApp } = await import('firebase/app');
    if (getApps().length === 0) return local;
    const { getDatabase, ref, get } = await import('firebase/database');
    const db = getDatabase(getApp(), databaseURL);
    const snap = await get(ref(db, `learning/users/${sanitizeUserKey(userId)}/english_live_prefs`));
    const val = snap.val();
    if (!val || typeof val !== 'object') return local;

    const merged: EnglishLivePreferences = {
      showBengaliTranslation: Boolean(val.showBengaliTranslation),
    };
    writeLocalEnglishLivePreferences(userId, merged);
    return merged;
  } catch {
    return local;
  }
}

export async function saveEnglishLivePreferences(
  userId: string,
  prefs: EnglishLivePreferences,
  databaseURL?: string,
): Promise<EnglishLivePreferences> {
  const normalized: EnglishLivePreferences = {
    showBengaliTranslation: Boolean(prefs.showBengaliTranslation),
  };
  writeLocalEnglishLivePreferences(userId, normalized);

  if (databaseURL) {
    try {
      const { getApps, getApp } = await import('firebase/app');
      if (getApps().length > 0) {
        const { getDatabase, ref, set } = await import('firebase/database');
        const db = getDatabase(getApp(), databaseURL);
        await set(
          ref(db, `learning/users/${sanitizeUserKey(userId)}/english_live_prefs`),
          {
            ...normalized,
            updatedAt: new Date().toISOString(),
          },
        );
      }
    } catch {
      // Local preference persistence remains intact
    }
  }

  return normalized;
}

