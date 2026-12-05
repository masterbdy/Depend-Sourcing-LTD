import crypto from 'node:crypto';
import {
  buildCanonicalStaffUserId,
  fetchAuthoritativeStaffList,
  sanitizePermissionKey,
  type VerifiedCaller,
} from './liveAiAuthService.js';
import {
  getFirebaseServerConfigStatus,
  rtdbRead,
  rtdbWrite,
} from './firebaseServerClient.js';
import { UserRole } from '../types.js';
import {
  DEFAULT_GLOBAL_SETTINGS,
  LIVE_AI_CHAT_PERMISSION_CODE,
} from '../views/LearningAcademy/core/languagesRegistry.js';
import type {
  GlobalLearningSettings,
  LanguageAccessMap,
  LearningAuditLog,
} from '../views/LearningAcademy/core/types.js';

export type PermissionStatusLabel = 'ALLOWED' | 'DISABLED';

export interface PermissionCheckResult {
  allowed: boolean;
  reason:
    | 'ADMIN_ALWAYS_ALLOWED'
    | 'EXPLICITLY_GRANTED'
    | 'DEFAULT_DISABLED'
    | 'EXPLICITLY_REVOKED'
    | 'ACCOUNT_DEACTIVATED';
  updatedAt?: string;
  updatedBy?: string;
}

export interface PermissionServiceError {
  ok: false;
  httpStatus: number;
  errorCode: string;
  error: string;
}

export interface LearningAcademyAccessSnapshot {
  userAccessMap: Record<string, LanguageAccessMap>;
  globalSettings: GlobalLearningSettings;
  auditLogs: LearningAuditLog[];
  storageMode: 'firebase_rtdb' | 'server_memory';
}

interface MemoryLearningAccessStore {
  userAccessMap: Record<string, LanguageAccessMap>;
  globalSettings: GlobalLearningSettings;
  auditLogs: LearningAuditLog[];
}

type RevocationListener = (userId: string, staffRecordId?: string) => void;

const RTDB_SETTINGS_PATH = 'learning_academy/settings_v2';
const RTDB_USER_ACCESS_PATH = 'learning_academy/user_access';
const RTDB_AUDIT_LOGS_PATH = 'learning_academy/audit_logs';
const MAX_AUDIT_LOGS = 250;

function cloneDefaultGlobalSettings(): GlobalLearningSettings {
  return {
    ...DEFAULT_GLOBAL_SETTINGS,
    languageAvailability: {
      ...DEFAULT_GLOBAL_SETTINGS.languageAvailability,
      english: { ...DEFAULT_GLOBAL_SETTINGS.languageAvailability.english },
      chinese: { ...DEFAULT_GLOBAL_SETTINGS.languageAvailability.chinese },
      spanish: { ...DEFAULT_GLOBAL_SETTINGS.languageAvailability.spanish },
      serbian: { ...DEFAULT_GLOBAL_SETTINGS.languageAvailability.serbian },
      live_ai_chat: { ...DEFAULT_GLOBAL_SETTINGS.languageAvailability.live_ai_chat },
    },
  };
}

function mergeGlobalSettings(raw: unknown): GlobalLearningSettings {
  const defaults = cloneDefaultGlobalSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Partial<GlobalLearningSettings>;
  const mergedAvailability: GlobalLearningSettings['languageAvailability'] = {
    ...defaults.languageAvailability,
  };
  if (obj.languageAvailability && typeof obj.languageAvailability === 'object') {
    for (const [code, rule] of Object.entries(obj.languageAvailability)) {
      if (rule && typeof rule === 'object') {
        mergedAvailability[code] = {
          enabledForEveryone: Boolean((rule as any).enabledForEveryone),
          disabledGlobally: Boolean((rule as any).disabledGlobally),
        };
      }
    }
  }
  return {
    ...defaults,
    ...obj,
    languageAvailability: mergedAvailability,
  };
}

function getMemoryStore(): MemoryLearningAccessStore {
  const g = globalThis as unknown as {
    __dependLearningAccessStore?: MemoryLearningAccessStore;
  };
  if (!g.__dependLearningAccessStore) {
    g.__dependLearningAccessStore = {
      userAccessMap: {},
      globalSettings: cloneDefaultGlobalSettings(),
      auditLogs: [],
    };
  }
  return g.__dependLearningAccessStore;
}

function getRevocationListeners(): Set<RevocationListener> {
  const g = globalThis as unknown as {
    __dependLiveAiRevocationListeners?: Set<RevocationListener>;
  };
  if (!g.__dependLiveAiRevocationListeners) {
    g.__dependLiveAiRevocationListeners = new Set<RevocationListener>();
  }
  return g.__dependLiveAiRevocationListeners;
}

export function registerLiveSessionRevocationHook(listener: RevocationListener): () => void {
  const set = getRevocationListeners();
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

function notifySessionRevocation(userId: string, staffRecordId?: string): void {
  for (const listener of getRevocationListeners()) {
    try {
      listener(userId, staffRecordId);
    } catch {}
  }
}

export function resetLiveAiPermissionsForTests(): void {
  const store = getMemoryStore();
  store.userAccessMap = {};
  store.globalSettings = cloneDefaultGlobalSettings();
  store.auditLogs = [];
}

function shouldUseRtdb(): { useRtdb: boolean; isStatelessMisconfigured: boolean } {
  if (process.env.LIVE_AI_PERMISSIONS_MEMORY_ONLY === '1') {
    return { useRtdb: false, isStatelessMisconfigured: false };
  }
  const cfg = getFirebaseServerConfigStatus();
  if (cfg.hasServiceAccount) {
    return { useRtdb: true, isStatelessMisconfigured: false };
  }
  const isVercel = Boolean(process.env.VERCEL);
  return {
    useRtdb: false,
    isStatelessMisconfigured: isVercel,
  };
}

async function readLearningAccessSnapshot(options?: {
  includeAuditLogs?: boolean;
}): Promise<LearningAcademyAccessSnapshot> {
  const mode = shouldUseRtdb();
  if (mode.useRtdb) {
    const [settingsRes, accessRes, auditRes] = await Promise.all([
      rtdbRead<GlobalLearningSettings>(RTDB_SETTINGS_PATH),
      rtdbRead<Record<string, LanguageAccessMap>>(RTDB_USER_ACCESS_PATH),
      options?.includeAuditLogs
        ? rtdbRead<Record<string, LearningAuditLog>>(RTDB_AUDIT_LOGS_PATH)
        : Promise.resolve({ ok: true, data: null, status: 200 }),
    ]);

    const userAccessMap: Record<string, LanguageAccessMap> = {};
    if (accessRes.ok && accessRes.data && typeof accessRes.data === 'object') {
      for (const [k, v] of Object.entries(accessRes.data)) {
        if (v && typeof v === 'object') {
          userAccessMap[k] = { ...v };
        }
      }
    }

    const auditLogs: LearningAuditLog[] = [];
    if (auditRes.ok && auditRes.data && typeof auditRes.data === 'object') {
      for (const item of Object.values(auditRes.data as Record<string, LearningAuditLog>)) {
        if (item && typeof item === 'object' && typeof item.id === 'string' && item.id) {
          auditLogs.push(item);
        }
      }
      auditLogs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    }

    return {
      userAccessMap,
      globalSettings: mergeGlobalSettings(settingsRes.ok ? settingsRes.data : null),
      auditLogs: auditLogs.slice(0, MAX_AUDIT_LOGS),
      storageMode: 'firebase_rtdb',
    };
  }

  const mem = getMemoryStore();
  return {
    userAccessMap: JSON.parse(JSON.stringify(mem.userAccessMap)),
    globalSettings: mergeGlobalSettings(mem.globalSettings),
    auditLogs: options?.includeAuditLogs
      ? [...mem.auditLogs].sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        )
      : [],
    storageMode: 'server_memory',
  };
}

function lookupCallerLiveAiGrant(
  userAccessMap: Record<string, LanguageAccessMap>,
  caller: VerifiedCaller,
): boolean | undefined {
  const candidateKeys = [
    caller.staffRecordId,
    caller.userId,
    sanitizePermissionKey(caller.userId),
    caller.staffRecordId ? buildCanonicalStaffUserId(caller.staffRecordId) : undefined,
    caller.staffRecordId ? sanitizePermissionKey(caller.staffRecordId) : undefined,
  ].filter((k): k is string => Boolean(k));

  for (const key of candidateKeys) {
    const entry = userAccessMap[key];
    if (entry && typeof entry[LIVE_AI_CHAT_PERMISSION_CODE] === 'boolean') {
      return entry[LIVE_AI_CHAT_PERMISSION_CODE];
    }
  }
  return undefined;
}

export async function checkLiveAiChatPermission(
  caller: VerifiedCaller,
): Promise<PermissionCheckResult> {
  if (caller.role === UserRole.ADMIN) {
    return {
      allowed: true,
      reason: 'ADMIN_ALWAYS_ALLOWED',
    };
  }

  const snapshot = await readLearningAccessSnapshot({ includeAuditLogs: false });
  const rule = snapshot.globalSettings.languageAvailability?.[LIVE_AI_CHAT_PERMISSION_CODE];

  if (rule?.disabledGlobally === true) {
    return {
      allowed: false,
      reason: 'EXPLICITLY_REVOKED',
    };
  }

  const explicit = lookupCallerLiveAiGrant(snapshot.userAccessMap, caller);
  if (typeof explicit === 'boolean') {
    return {
      allowed: explicit,
      reason: explicit ? 'EXPLICITLY_GRANTED' : 'EXPLICITLY_REVOKED',
    };
  }

  if (rule?.enabledForEveryone === true) {
    return {
      allowed: true,
      reason: 'EXPLICITLY_GRANTED',
    };
  }

  return {
    allowed: false,
    reason: 'DEFAULT_DISABLED',
  };
}

export async function verifyLiveAiAccessForCaller(caller: VerifiedCaller): Promise<
  | { ok: true; permission: PermissionCheckResult }
  | PermissionServiceError
> {
  const permission = await checkLiveAiChatPermission(caller);
  if (!permission.allowed) {
    return {
      ok: false,
      httpStatus: 403,
      errorCode: 'PERMISSION_DENIED',
      error:
        'Live AI Chat access is not enabled for your account. Please ask an Admin to grant access in Learning Access Control.',
    };
  }
  return { ok: true, permission };
}

export async function getLearningAcademyAccessForCaller(caller: VerifiedCaller): Promise<
  | {
      ok: true;
      userAccessMap: Record<string, LanguageAccessMap>;
      globalSettings: GlobalLearningSettings;
      auditLogs: LearningAuditLog[];
      liveAiChatAllowed: boolean;
      storageMode: 'firebase_rtdb' | 'server_memory';
    }
  | PermissionServiceError
> {
  const isManager = caller.role === UserRole.ADMIN || caller.role === UserRole.MD;
  const snapshot = await readLearningAccessSnapshot({ includeAuditLogs: isManager });
  const perm = await checkLiveAiChatPermission(caller);

  if (isManager) {
    return {
      ok: true,
      userAccessMap: snapshot.userAccessMap,
      globalSettings: snapshot.globalSettings,
      auditLogs: snapshot.auditLogs,
      liveAiChatAllowed: perm.allowed,
      storageMode: snapshot.storageMode,
    };
  }

  // Non-admin/non-MD staff only receive their own permission slice and global settings
  const ownAccess: Record<string, LanguageAccessMap> = {};
  if (caller.staffRecordId && snapshot.userAccessMap[caller.staffRecordId]) {
    ownAccess[caller.staffRecordId] = snapshot.userAccessMap[caller.staffRecordId];
  } else if (snapshot.userAccessMap[caller.userId]) {
    ownAccess[caller.userId] = snapshot.userAccessMap[caller.userId];
  }

  return {
    ok: true,
    userAccessMap: ownAccess,
    globalSettings: snapshot.globalSettings,
    auditLogs: [],
    liveAiChatAllowed: perm.allowed,
    storageMode: snapshot.storageMode,
  };
}

export async function updateLearningAcademyUserAccess(
  caller: VerifiedCaller,
  input: {
    staffId: string;
    langCode: string;
    grant: boolean;
  },
): Promise<
  | {
      ok: true;
      userAccessMap: Record<string, LanguageAccessMap>;
      globalSettings: GlobalLearningSettings;
      auditLogs: LearningAuditLog[];
      auditEntry: LearningAuditLog;
    }
  | PermissionServiceError
> {
  const cleanStaffId = String(input.staffId || '').trim();
  const cleanLangCode = String(input.langCode || '').trim();
  if (!cleanStaffId || !cleanLangCode || typeof input.grant !== 'boolean') {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_INPUT',
      error: 'staffId, langCode, and boolean grant are required.',
    };
  }

  const isLiveAi = cleanLangCode === LIVE_AI_CHAT_PERMISSION_CODE;
  if (isLiveAi && caller.role !== UserRole.ADMIN) {
    return {
      ok: false,
      httpStatus: 403,
      errorCode: 'FORBIDDEN_ADMIN_ONLY',
      error: 'Only Admin can grant or revoke Live AI Chat access.',
    };
  }
  if (!isLiveAi && caller.role !== UserRole.ADMIN && caller.role !== UserRole.MD) {
    return {
      ok: false,
      httpStatus: 403,
      errorCode: 'FORBIDDEN_ADMIN_ONLY',
      error: 'Only Admin or MD can modify language access permissions.',
    };
  }

  const staffList = await fetchAuthoritativeStaffList(true);
  const targetStaff = staffList.find(
    (s) =>
      s &&
      !s.deletedAt &&
      !s.isHardDeleted &&
      (s.id === cleanStaffId || buildCanonicalStaffUserId(s.id) === sanitizePermissionKey(cleanStaffId)),
  );

  if (isLiveAi) {
    if (
      targetStaff?.role === UserRole.ADMIN ||
      sanitizePermissionKey(cleanStaffId) === sanitizePermissionKey(caller.userId)
    ) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: 'ADMIN_ALWAYS_ALLOWED',
        error: 'Admin access to Live AI Chat is always enabled and cannot be revoked.',
      };
    }
  }

  const storageStaffKey = targetStaff?.id || cleanStaffId;
  const nowIso = new Date().toISOString();
  const auditEntry: LearningAuditLog = {
    id: `audit_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: nowIso,
    performedBy: caller.userName,
    targetUser: targetStaff?.name || storageStaffKey,
    targetUserId: storageStaffKey,
    action: input.grant ? 'GRANT_ACCESS' : 'REVOKE_ACCESS',
    languageCode: cleanLangCode,
    languageName: isLiveAi ? 'Live AI Chat' : cleanLangCode,
    detailsBn: `${caller.userName} ${targetStaff?.name || storageStaffKey}-এর জন্য ${
      isLiveAi ? 'Live AI Chat' : cleanLangCode
    } অ্যাক্সেস ${input.grant ? 'অনুমোদন করেছেন' : 'বাতিল করেছেন'}।`,
  };

  const mode = shouldUseRtdb();
  if (mode.isStatelessMisconfigured) {
    return {
      ok: false,
      httpStatus: 503,
      errorCode: 'FIREBASE_ADMIN_NOT_CONFIGURED',
      error: 'Firebase Service Account credentials are required on serverless deployments.',
    };
  }

  const snapshot = await readLearningAccessSnapshot({ includeAuditLogs: true });
  const existingStaffAccess = snapshot.userAccessMap[storageStaffKey] || {};
  const nextStaffAccess: LanguageAccessMap = {
    ...existingStaffAccess,
    [cleanLangCode]: input.grant,
  };

  if (mode.useRtdb) {
    const [accessWrite, auditWrite] = await Promise.all([
      rtdbWrite(`${RTDB_USER_ACCESS_PATH}/${storageStaffKey}`, nextStaffAccess),
      rtdbWrite(`${RTDB_AUDIT_LOGS_PATH}/${auditEntry.id}`, auditEntry),
    ]);
    if (!accessWrite.ok || !auditWrite.ok) {
      return {
        ok: false,
        httpStatus: 502,
        errorCode: 'PERMISSION_WRITE_FAILED',
        error: accessWrite.error || auditWrite.error || 'Failed to update access control in Firebase.',
      };
    }
  } else {
    const mem = getMemoryStore();
    mem.userAccessMap[storageStaffKey] = nextStaffAccess;
    mem.auditLogs.unshift(auditEntry);
    if (mem.auditLogs.length > MAX_AUDIT_LOGS) {
      mem.auditLogs = mem.auditLogs.slice(0, MAX_AUDIT_LOGS);
    }
  }

  // Immediately terminate any open live sessions if Live AI Chat was revoked
  if (isLiveAi && !input.grant) {
    notifySessionRevocation(buildCanonicalStaffUserId(storageStaffKey), storageStaffKey);
    notifySessionRevocation(storageStaffKey, storageStaffKey);
  }

  const refreshed = await readLearningAccessSnapshot({ includeAuditLogs: true });
  return {
    ok: true,
    userAccessMap: refreshed.userAccessMap,
    globalSettings: refreshed.globalSettings,
    auditLogs: refreshed.auditLogs,
    auditEntry,
  };
}

export async function updateLearningAcademyGlobalSettings(
  caller: VerifiedCaller,
  newSettings: GlobalLearningSettings,
): Promise<
  | {
      ok: true;
      userAccessMap: Record<string, LanguageAccessMap>;
      globalSettings: GlobalLearningSettings;
      auditLogs: LearningAuditLog[];
    }
  | PermissionServiceError
> {
  const snapshot = await readLearningAccessSnapshot({ includeAuditLogs: true });
  const prevLiveRule = snapshot.globalSettings.languageAvailability?.[LIVE_AI_CHAT_PERMISSION_CODE];
  const nextMerged = mergeGlobalSettings(newSettings);
  const nextLiveRule = nextMerged.languageAvailability?.[LIVE_AI_CHAT_PERMISSION_CODE];

  const liveRuleChanged =
    Boolean(prevLiveRule?.enabledForEveryone) !== Boolean(nextLiveRule?.enabledForEveryone) ||
    Boolean(prevLiveRule?.disabledGlobally) !== Boolean(nextLiveRule?.disabledGlobally);

  if (liveRuleChanged && caller.role !== UserRole.ADMIN) {
    return {
      ok: false,
      httpStatus: 403,
      errorCode: 'FORBIDDEN_ADMIN_ONLY',
      error: 'Only Admin can modify Live AI Chat global rules.',
    };
  }

  if (caller.role !== UserRole.ADMIN && caller.role !== UserRole.MD) {
    return {
      ok: false,
      httpStatus: 403,
      errorCode: 'FORBIDDEN_ADMIN_ONLY',
      error: 'Only Admin or MD can modify global learning rules.',
    };
  }

  const auditEntry: LearningAuditLog = {
    id: `audit_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: new Date().toISOString(),
    performedBy: caller.userName,
    action: 'UPDATE_SETTINGS',
    languageCode: liveRuleChanged ? LIVE_AI_CHAT_PERMISSION_CODE : undefined,
    languageName: liveRuleChanged ? 'Live AI Chat' : undefined,
    detailsBn: liveRuleChanged
      ? `${caller.userName} Live AI Chat গ্লোবাল রুলস আপডেট করেছেন।`
      : `${caller.userName} লার্নিং গ্লোবাল সেটিংস আপডেট করেছেন।`,
  };

  const mode = shouldUseRtdb();
  if (mode.isStatelessMisconfigured) {
    return {
      ok: false,
      httpStatus: 503,
      errorCode: 'FIREBASE_ADMIN_NOT_CONFIGURED',
      error: 'Firebase Service Account credentials are required on serverless deployments.',
    };
  }

  if (mode.useRtdb) {
    const [settingsWrite, auditWrite] = await Promise.all([
      rtdbWrite(RTDB_SETTINGS_PATH, nextMerged),
      rtdbWrite(`${RTDB_AUDIT_LOGS_PATH}/${auditEntry.id}`, auditEntry),
    ]);
    if (!settingsWrite.ok || !auditWrite.ok) {
      return {
        ok: false,
        httpStatus: 502,
        errorCode: 'SETTINGS_WRITE_FAILED',
        error: settingsWrite.error || auditWrite.error || 'Failed to save global settings.',
      };
    }
  } else {
    const mem = getMemoryStore();
    mem.globalSettings = nextMerged;
    mem.auditLogs.unshift(auditEntry);
    if (mem.auditLogs.length > MAX_AUDIT_LOGS) {
      mem.auditLogs = mem.auditLogs.slice(0, MAX_AUDIT_LOGS);
    }
  }

  if (nextLiveRule?.disabledGlobally && !prevLiveRule?.disabledGlobally) {
    // Terminate any non-Admin active sessions when kill-switched
    const staffList = await fetchAuthoritativeStaffList(false);
    for (const s of staffList) {
      if (s && s.role !== UserRole.ADMIN) {
        notifySessionRevocation(buildCanonicalStaffUserId(s.id), s.id);
      }
    }
    notifySessionRevocation('user_ispa');
  }

  const refreshed = await readLearningAccessSnapshot({ includeAuditLogs: true });
  return {
    ok: true,
    userAccessMap: refreshed.userAccessMap,
    globalSettings: refreshed.globalSettings,
    auditLogs: refreshed.auditLogs,
  };
}
