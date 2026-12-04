import type { UserRole } from '../types.js';

export interface LiveAiClientSession {
  token: string;
  userId: string;
  staffRecordId?: string;
  userName: string;
  role: UserRole;
  expiresAtMs?: number;
  liveAiChatAllowed?: boolean;
}

// Strict security policy: keep signed Bearer session tokens ONLY in JS memory.
// Never persist tokens in localStorage or sessionStorage.
let inMemorySession: LiveAiClientSession | null = null;
const authListeners = new Set<() => void>();

function notifyAuthListeners() {
  for (const listener of authListeners) {
    try {
      listener();
    } catch {
      // Ignore listener exceptions
    }
  }
}

export function subscribeLiveAiAuthChanges(listener: () => void): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export function getLiveAiMemorySession(): LiveAiClientSession | null {
  if (!inMemorySession) return null;
  if (inMemorySession.expiresAtMs && inMemorySession.expiresAtMs <= Date.now() + 5000) {
    inMemorySession = null;
    return null;
  }
  return inMemorySession;
}

export function getLiveAiMemoryToken(): string | null {
  return getLiveAiMemorySession()?.token || null;
}

export function setLiveAiMemorySession(session: LiveAiClientSession | null): void {
  inMemorySession = session;
  notifyAuthListeners();
}

export function clearLiveAiAuthSession(clearServerCookie = false): void {
  if (clearServerCookie && typeof fetch === 'function') {
    void fetch('/api/auth/session', {
      method: 'DELETE',
      credentials: 'same-origin',
    }).catch(() => {});
  }
  if (inMemorySession === null) return;
  inMemorySession = null;
  notifyAuthListeners();
}

export async function resolveActiveBearerToken(): Promise<string | null> {
  const memToken = getLiveAiMemoryToken();
  if (memToken) return memToken;

  try {
    const { getApps, getApp } = await import('firebase/app');
    if (getApps().length > 0) {
      const { getAuth } = await import('firebase/auth');
      const auth = getAuth(getApp());
      if (auth.currentUser) {
        const fbToken = await auth.currentUser.getIdToken();
        if (fbToken) return fbToken;
      }
    }
  } catch {
    // Firebase Auth not initialized or unavailable in current context
  }

  return null;
}

export interface AuthenticateSessionResult {
  ok: boolean;
  token?: string;
  expiresAt?: string;
  user?: {
    userId: string;
    staffRecordId?: string;
    userName: string;
    role: UserRole;
  };
  liveAiChatAllowed?: boolean;
  reason?: string;
  error?: string;
  errorCode?: string;
}

export async function authenticateLiveAiCredentials(
  username: string,
  password: string,
): Promise<AuthenticateSessionResult> {
  const cleanUsername = String(username || '').trim();
  const cleanPassword = String(password || '');
  if (!cleanUsername || !cleanPassword) {
    return {
      ok: false,
      errorCode: 'AUTH_ERROR',
      error: 'Username and password are required.',
    };
  }

  try {
    const resp = await fetch('/api/auth/session', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: cleanUsername,
        password: cleanPassword,
      }),
    });

    const data: any = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok || !data?.token || !data?.user) {
      return {
        ok: false,
        errorCode: data?.errorCode || 'AUTH_ERROR',
        error: data?.error || `Authentication failed (HTTP ${resp.status}).`,
      };
    }

    const expiresAtMs = data.expiresAt ? Date.parse(data.expiresAt) : undefined;
    setLiveAiMemorySession({
      token: String(data.token),
      userId: String(data.user.userId),
      staffRecordId: data.user.staffRecordId ? String(data.user.staffRecordId) : undefined,
      userName: String(data.user.userName),
      role: data.user.role as UserRole,
      expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : undefined,
      liveAiChatAllowed: Boolean(data.liveAiChatAllowed),
    });

    return {
      ok: true,
      token: String(data.token),
      expiresAt: data.expiresAt,
      user: data.user,
      liveAiChatAllowed: Boolean(data.liveAiChatAllowed),
      reason: data.reason,
    };
  } catch (err: any) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      error: err?.message || 'Unable to verify credentials with authentication server.',
    };
  }
}
