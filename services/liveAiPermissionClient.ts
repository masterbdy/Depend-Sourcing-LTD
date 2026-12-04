import { useCallback, useEffect, useState } from 'react';
import { UserRole } from '../types';
import {
  clearLiveAiAuthSession,
  resolveActiveBearerToken,
  subscribeLiveAiAuthChanges,
} from './liveAiAuthClient';
import type {
  GlobalLearningSettings,
  LanguageAccessMap,
  LearningAuditLog,
} from '../views/LearningAcademy/core/types';

export interface LiveAiPermissionStatusResponse {
  ok: boolean;
  userId?: string;
  userName?: string;
  role?: UserRole;
  allowed: boolean;
  reason?: string;
  errorCode?: string;
  error?: string;
}

export interface LearningAcademyAccessResponse {
  ok: boolean;
  userAccessMap?: Record<string, LanguageAccessMap>;
  globalSettings?: GlobalLearningSettings;
  auditLogs?: LearningAuditLog[];
  liveAiChatAllowed?: boolean;
  errorCode?: string;
  error?: string;
}

async function buildAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const token = await resolveActiveBearerToken();
  const headers: Record<string, string> = { ...(extra || {}) };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchLiveAiPermissionStatus(): Promise<LiveAiPermissionStatusResponse> {
  try {
    const headers = await buildAuthHeaders();
    const resp = await fetch('/api/auth/session', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers,
    });
    const data: any = await resp.json().catch(() => null);
    if (resp.status === 401) {
      clearLiveAiAuthSession();
    }
    if (!resp.ok || !data?.ok) {
      return {
        ok: false,
        allowed: false,
        errorCode: data?.errorCode || 'STATUS_FETCH_FAILED',
        error: data?.error || `Failed to verify session permission status (HTTP ${resp.status}).`,
      };
    }
    return {
      ok: true,
      userId: data.user?.userId,
      userName: data.user?.userName,
      role: data.user?.role,
      allowed: Boolean(data.liveAiChatAllowed),
      reason: data.reason,
    };
  } catch (err: any) {
    return {
      ok: false,
      allowed: false,
      errorCode: 'NETWORK_ERROR',
      error: err?.message || 'Unable to reach permission server.',
    };
  }
}

export async function fetchLearningAcademyAccessFromServer(): Promise<LearningAcademyAccessResponse> {
  try {
    const headers = await buildAuthHeaders();
    const resp = await fetch('/api/learning-academy/access', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers,
    });
    const data: any = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      return {
        ok: false,
        errorCode: data?.errorCode || 'ACCESS_FETCH_FAILED',
        error: data?.error || `Failed to fetch access control state (HTTP ${resp.status}).`,
      };
    }
    return {
      ok: true,
      userAccessMap: data.userAccessMap,
      globalSettings: data.globalSettings,
      auditLogs: Array.isArray(data.auditLogs) ? data.auditLogs : [],
      liveAiChatAllowed: Boolean(data.liveAiChatAllowed),
    };
  } catch (err: any) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      error: err?.message || 'Unable to reach Learning Academy access server.',
    };
  }
}

export async function syncLearningAcademyUserAccessToServer(params: {
  staffId: string;
  langCode: string;
  grant: boolean;
}): Promise<LearningAcademyAccessResponse> {
  try {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const resp = await fetch('/api/learning-academy/access', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers,
      body: JSON.stringify({
        staffId: params.staffId,
        langCode: params.langCode,
        grant: params.grant,
      }),
    });
    const data: any = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      return {
        ok: false,
        errorCode: data?.errorCode || 'ACCESS_UPDATE_FAILED',
        error: data?.error || `Failed to update access permission (HTTP ${resp.status}).`,
      };
    }
    return {
      ok: true,
      userAccessMap: data.userAccessMap,
      globalSettings: data.globalSettings,
      auditLogs: Array.isArray(data.auditLogs) ? data.auditLogs : [],
    };
  } catch (err: any) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      error: err?.message || 'Unable to update access permission on server.',
    };
  }
}

export async function syncLearningAcademyGlobalSettingsToServer(
  globalSettings: GlobalLearningSettings,
): Promise<LearningAcademyAccessResponse> {
  try {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const resp = await fetch('/api/learning-academy/access', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers,
      body: JSON.stringify({
        action: 'update_global_settings',
        globalSettings,
      }),
    });
    const data: any = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      return {
        ok: false,
        errorCode: data?.errorCode || 'GLOBAL_SETTINGS_UPDATE_FAILED',
        error: data?.error || `Failed to update global settings (HTTP ${resp.status}).`,
      };
    }
    return {
      ok: true,
      userAccessMap: data.userAccessMap,
      globalSettings: data.globalSettings,
      auditLogs: Array.isArray(data.auditLogs) ? data.auditLogs : [],
    };
  } catch (err: any) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      error: err?.message || 'Unable to update global settings on server.',
    };
  }
}

export interface LiveAiAccessHookState {
  allowed: boolean;
  checking: boolean;
  verified: boolean;
  reason?: string;
  errorCode?: string;
  refreshNow: () => Promise<LiveAiPermissionStatusResponse>;
}

export function useLiveAiAccessState(params: {
  currentUser: string | null;
  role: UserRole | null;
  staffId?: string | null;
  pollIntervalMs?: number;
}): LiveAiAccessHookState {
  const isAdmin = params.role === UserRole.ADMIN;
  const pollMs = params.pollIntervalMs ?? 10_000;

  const [state, setState] = useState<{
    allowed: boolean;
    checking: boolean;
    verified: boolean;
    reason?: string;
    errorCode?: string;
  }>({
    // Default fail-closed for non-Admin users until explicitly authorized
    allowed: isAdmin,
    checking: Boolean(params.currentUser),
    verified: false,
  });

  const refreshNow = useCallback(async () => {
    if (!params.currentUser) {
      const unauth: LiveAiPermissionStatusResponse = {
        ok: false,
        allowed: false,
        errorCode: 'NO_USER',
      };
      setState({
        allowed: false,
        checking: false,
        verified: true,
        errorCode: 'NO_USER',
      });
      return unauth;
    }

    const res = await fetchLiveAiPermissionStatus();
    if (res.ok) {
      setState({
        allowed: isAdmin ? true : Boolean(res.allowed),
        checking: false,
        verified: true,
        reason: res.reason,
        errorCode: undefined,
      });
      return res;
    }

    setState({
      allowed: isAdmin,
      checking: false,
      verified: false,
      errorCode: res.errorCode,
      reason: res.error,
    });
    return res;
  }, [isAdmin, params.currentUser]);

  useEffect(() => {
    let active = true;
    setState((prev) => ({
      ...prev,
      allowed: isAdmin ? true : prev.allowed,
      checking: true,
    }));

    void refreshNow();

    const unsubAuth = subscribeLiveAiAuthChanges(() => {
      if (active) {
        void refreshNow();
      }
    });

    const handleVisibilityOrFocus = () => {
      if (active && (typeof document === 'undefined' || !document.hidden)) {
        void refreshNow();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleVisibilityOrFocus);
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    }

    const timer =
      pollMs > 0
        ? setInterval(() => {
            if (active && (typeof document === 'undefined' || !document.hidden)) {
              void refreshNow();
            }
          }, pollMs)
        : null;

    return () => {
      active = false;
      unsubAuth();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleVisibilityOrFocus);
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      }
      if (timer) clearInterval(timer);
    };
  }, [isAdmin, params.currentUser, params.staffId, pollMs, refreshNow]);

  return {
    ...state,
    refreshNow,
  };
}
