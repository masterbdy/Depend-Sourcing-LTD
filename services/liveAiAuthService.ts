import crypto from 'node:crypto';
import { DEFAULT_FIREBASE_CONFIG } from './firebaseDefaults.js';
import { rtdbRead } from './firebaseServerClient.js';
import { UserRole, type Staff } from '../types.js';

export interface VerifiedCaller {
  userId: string;
  staffRecordId?: string;
  userName: string;
  role: UserRole;
  authMethod: 'session_token' | 'firebase_id_token';
  expiresAtMs?: number;
}

export interface AuthVerificationError {
  ok: false;
  httpStatus: 401 | 403;
  errorCode: 'AUTH_ERROR' | 'ACCOUNT_DEACTIVATED' | 'TOKEN_EXPIRED';
  error: string;
}

export type AuthVerificationResult =
  | ({ ok: true } & VerifiedCaller)
  | AuthVerificationError;

interface SessionTokenPayload {
  sub: string;
  sid?: string;
  name: string;
  role: UserRole;
  iat: number;
  exp: number;
  jti: string;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const STAFF_CACHE_TTL_MS = 15_000;

let cachedStaffList: { fetchedAt: number; list: Staff[] } | null = null;
let testStaffOverride: Staff[] | null = null;

export function sanitizePermissionKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[.#$[\]/\\?\s]+/g, '_')
    .toLowerCase();
}

export function buildCanonicalStaffUserId(staffIdOrRecordId: string): string {
  const clean = sanitizePermissionKey(staffIdOrRecordId);
  return clean.startsWith('staff_') ? clean : `staff_${clean}`;
}

function getSessionSigningSecret(): Buffer {
  const envSecret = (
    process.env.LIVE_AI_SESSION_SECRET ||
    process.env.SESSION_SECRET ||
    ''
  ).trim();
  if (envSecret) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }

  // Derive a deterministic server-wide secret across separate Vercel serverless functions
  // (e.g. /api/auth/session and /api/english-live/token) from existing server-side credentials.
  const serverSecretParts = [
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() || '',
    process.env.FIREBASE_PRIVATE_KEY?.trim() || '',
    process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || '',
    process.env.ADMIN_ACCESS_PASSWORD?.trim() || '',
    process.env.MD_ACCESS_PASSWORD?.trim() || '',
    process.env.CRON_SECRET?.trim() || '',
  ].filter(Boolean);

  if (serverSecretParts.length > 0) {
    const scopeId = process.env.VERCEL_PROJECT_ID?.trim() || DEFAULT_FIREBASE_CONFIG.projectId;
    return crypto
      .createHash('sha256')
      .update(`depend_live_ai_session_v1:${scopeId}:${serverSecretParts.join('|')}`)
      .digest();
  }

  const g = globalThis as unknown as { __dependLiveAiSessionSecret?: Buffer };
  if (!g.__dependLiveAiSessionSecret) {
    g.__dependLiveAiSessionSecret = crypto.randomBytes(32);
  }
  return g.__dependLiveAiSessionSecret;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  const normalized = mod === 0 ? padded : padded + '='.repeat(4 - mod);
  return Buffer.from(normalized, 'base64').toString('utf8');
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeStaffCollection(raw: unknown): Staff[] {
  if (!raw) return [];
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'object'
      ? Object.values(raw as Record<string, unknown>)
      : [];
  return arr.filter((item): item is Staff => Boolean(item && typeof item === 'object' && (item as any).name));
}

export function setTestStaffListOverride(list: Staff[] | null): void {
  testStaffOverride = list;
  cachedStaffList = null;
}

export async function fetchAuthoritativeStaffList(forceFresh = false): Promise<Staff[]> {
  if (testStaffOverride !== null) {
    return testStaffOverride;
  }
  const now = Date.now();
  if (!forceFresh && cachedStaffList && now - cachedStaffList.fetchedAt < STAFF_CACHE_TTL_MS) {
    return cachedStaffList.list;
  }

  try {
    const res = await rtdbRead<unknown>('staffList');
    if (res.ok && res.data) {
      const list = normalizeStaffCollection(res.data);
      cachedStaffList = { fetchedAt: now, list };
      return list;
    }
  } catch (err) {
    console.warn('[liveAiAuthService] Failed to read staffList from RTDB:', err);
  }

  return cachedStaffList?.list || [];
}

export function issueSignedSessionToken(params: {
  userId: string;
  staffRecordId?: string;
  userName: string;
  role: UserRole;
  ttlMs?: number;
}): { token: string; expiresAt: string; expiresAtMs: number } {
  const now = Date.now();
  const ttl = params.ttlMs ?? SESSION_TTL_MS;
  const expiresAtMs = now + ttl;
  const payload: SessionTokenPayload = {
    sub: sanitizePermissionKey(params.userId),
    ...(params.staffRecordId ? { sid: String(params.staffRecordId) } : {}),
    name: String(params.userName || 'User').slice(0, 120),
    role: params.role,
    iat: now,
    exp: expiresAtMs,
    jti: crypto.randomBytes(12).toString('hex'),
  };

  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', getSessionSigningSecret()).update(encodedPayload).digest(),
  );

  return {
    token: `${encodedPayload}.${signature}`,
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresAtMs,
  };
}

export function verifySignedSessionTokenSignature(token: string): {
  ok: true;
  payload: SessionTokenPayload;
} | AuthVerificationError {
  const trimmed = String(token || '').trim();
  const parts = trimmed.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'AUTH_ERROR',
      error: 'Invalid or malformed session token.',
    };
  }

  const [encodedPayload, providedSig] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', getSessionSigningSecret()).update(encodedPayload).digest(),
  );

  if (!safeTimingEqual(providedSig, expectedSig)) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'AUTH_ERROR',
      error: 'Session token signature verification failed.',
    };
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(encodedPayload)) as SessionTokenPayload;
    if (!parsed?.sub || !parsed?.role || typeof parsed?.exp !== 'number') {
      return {
        ok: false,
        httpStatus: 401,
        errorCode: 'AUTH_ERROR',
        error: 'Session token payload is incomplete.',
      };
    }
    if (Date.now() > parsed.exp) {
      return {
        ok: false,
        httpStatus: 401,
        errorCode: 'TOKEN_EXPIRED',
        error: 'Session token has expired. Please sign in again.',
      };
    }
    return { ok: true, payload: parsed };
  } catch {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'AUTH_ERROR',
      error: 'Corrupted session token payload.',
    };
  }
}

export async function authenticateWithAppCredentials(params: {
  username: string;
  password: string;
}): Promise<
  | {
      ok: true;
      token: string;
      expiresAt: string;
      user: VerifiedCaller;
    }
  | AuthVerificationError
> {
  const username = String(params.username || '').trim();
  const password = String(params.password || '');

  if (!username || !password) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'AUTH_ERROR',
      error: 'Username and password are required.',
    };
  }

  const staffList = await fetchAuthoritativeStaffList(true);
  const lowerUsername = username.toLowerCase();

  const staffMember = staffList.find(
    (s) =>
      s &&
      !s.deletedAt &&
      !s.isHardDeleted &&
      (s.name.toLowerCase() === lowerUsername ||
        (typeof s.email === 'string' && s.email.trim().toLowerCase() === lowerUsername)),
  );

  if (staffMember) {
    if (staffMember.status === 'DEACTIVATED') {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: 'ACCOUNT_DEACTIVATED',
        error: 'Your account has been deactivated. Please contact Admin.',
      };
    }

    const expectedPassword = String(staffMember.password || `${staffMember.name}@`);
    if (!safeTimingEqual(password, expectedPassword)) {
      return {
        ok: false,
        httpStatus: 401,
        errorCode: 'AUTH_ERROR',
        error: 'Invalid username or password.',
      };
    }

    const userId = buildCanonicalStaffUserId(staffMember.id);
    const role = staffMember.role || UserRole.STAFF;
    const issued = issueSignedSessionToken({
      userId,
      staffRecordId: staffMember.id,
      userName: staffMember.name,
      role,
    });

    return {
      ok: true,
      token: issued.token,
      expiresAt: issued.expiresAt,
      user: {
        userId,
        staffRecordId: staffMember.id,
        userName: staffMember.name,
        role,
        authMethod: 'session_token',
        expiresAtMs: issued.expiresAtMs,
      },
    };
  }

  // Fallback management accounts matching App.tsx authentication rules
  const expectedAdminPass = (process.env.ADMIN_ACCESS_PASSWORD || 'mehedi@60').trim();
  const expectedMdPass = (process.env.MD_ACCESS_PASSWORD || 'ayaan').trim();

  if ((lowerUsername === 'mehedi@' || lowerUsername === 'mehedi') && safeTimingEqual(password, expectedAdminPass)) {
    const issued = issueSignedSessionToken({
      userId: 'user_mehedi',
      userName: 'Mehedi',
      role: UserRole.ADMIN,
    });
    return {
      ok: true,
      token: issued.token,
      expiresAt: issued.expiresAt,
      user: {
        userId: 'user_mehedi',
        userName: 'Mehedi',
        role: UserRole.ADMIN,
        authMethod: 'session_token',
        expiresAtMs: issued.expiresAtMs,
      },
    };
  }

  if (lowerUsername === 'ispa' && safeTimingEqual(password, expectedMdPass)) {
    const issued = issueSignedSessionToken({
      userId: 'user_ispa',
      userName: 'ISPA',
      role: UserRole.MD,
    });
    return {
      ok: true,
      token: issued.token,
      expiresAt: issued.expiresAt,
      user: {
        userId: 'user_ispa',
        userName: 'ISPA',
        role: UserRole.MD,
        authMethod: 'session_token',
        expiresAtMs: issued.expiresAtMs,
      },
    };
  }

  return {
    ok: false,
    httpStatus: 401,
    errorCode: 'AUTH_ERROR',
    error: 'Invalid username or password.',
  };
}

async function verifyFirebaseIdTokenRemote(idToken: string): Promise<{
  uid: string;
  email?: string;
  displayName?: string;
} | null> {
  const apiKey = (
    process.env.FIREBASE_WEB_API_KEY ||
    process.env.VITE_FIREBASE_API_KEY ||
    DEFAULT_FIREBASE_CONFIG.apiKey ||
    ''
  ).trim();
  if (!apiKey) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!resp.ok) return null;
    const json: any = await resp.json().catch(() => null);
    const user = Array.isArray(json?.users) ? json.users[0] : null;
    if (!user?.localId) return null;
    return {
      uid: String(user.localId),
      email: typeof user.email === 'string' ? user.email : undefined,
      displayName: typeof user.displayName === 'string' ? user.displayName : undefined,
    };
  } catch {
    return null;
  }
}

export async function verifyBearerToken(
  token: string,
  options?: { forceFreshStaffLookup?: boolean },
): Promise<AuthVerificationResult> {
  const clean = String(token || '').trim();
  if (!clean) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'AUTH_ERROR',
      error: 'Authentication token is required.',
    };
  }

  // 1. Verify HMAC-signed session token issued by /api/auth/session
  if (clean.split('.').length === 2) {
    const sigCheck = verifySignedSessionTokenSignature(clean);
    if (sigCheck.ok === false) {
      return sigCheck;
    }

    const { payload } = sigCheck;
    const staffList = await fetchAuthoritativeStaffList(Boolean(options?.forceFreshStaffLookup));
    const matchedStaff = staffList.find(
      (s) =>
        (payload.sid && s.id === payload.sid) ||
        buildCanonicalStaffUserId(s.id) === payload.sub,
    );

    if (matchedStaff) {
      if (matchedStaff.status === 'DEACTIVATED' || matchedStaff.deletedAt || matchedStaff.isHardDeleted) {
        return {
          ok: false,
          httpStatus: 403,
          errorCode: 'ACCOUNT_DEACTIVATED',
          error: 'User account is deactivated or removed.',
        };
      }
      return {
        ok: true,
        userId: buildCanonicalStaffUserId(matchedStaff.id),
        staffRecordId: matchedStaff.id,
        userName: matchedStaff.name,
        role: matchedStaff.role || UserRole.STAFF,
        authMethod: 'session_token',
        expiresAtMs: payload.exp,
      };
    }

    // Allow verified fallback Admin / MD identities when staffList isn't overriding them
    if (payload.sub === 'user_mehedi' && payload.role === UserRole.ADMIN) {
      return {
        ok: true,
        userId: 'user_mehedi',
        userName: payload.name || 'Mehedi',
        role: UserRole.ADMIN,
        authMethod: 'session_token',
        expiresAtMs: payload.exp,
      };
    }
    if (payload.sub === 'user_ispa' && payload.role === UserRole.MD) {
      return {
        ok: true,
        userId: 'user_ispa',
        userName: payload.name || 'ISPA',
        role: UserRole.MD,
        authMethod: 'session_token',
        expiresAtMs: payload.exp,
      };
    }

    // Wait: if staffList was empty (e.g., offline unit test or RTDB temporarily unreachable),
    // only accept if staffList had records? Wait: if RTDB failed & returned [], trust valid signed HMAC payload
    // because signature proves server issued it cleanly! If staffList IS populated and user isn't in it, reject unless fallback.
    if (staffList.length === 0) {
      return {
        ok: true,
        userId: payload.sub,
        staffRecordId: payload.sid,
        userName: payload.name,
        role: payload.role,
        authMethod: 'session_token',
        expiresAtMs: payload.exp,
      };
    }

    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'AUTH_ERROR',
      error: 'User record no longer exists in active directory.',
    };
  }

  // 2. Verify Firebase Auth ID token (3-segment JWT) via Google Identity Toolkit
  if (clean.split('.').length === 3) {
    const fbUser = await verifyFirebaseIdTokenRemote(clean);
    if (!fbUser) {
      return {
        ok: false,
        httpStatus: 401,
        errorCode: 'AUTH_ERROR',
        error: 'Invalid or expired Firebase authentication token.',
      };
    }

    const staffList = await fetchAuthoritativeStaffList(Boolean(options?.forceFreshStaffLookup));
    const matchedStaff = staffList.find(
      (s) =>
        !s.deletedAt &&
        !s.isHardDeleted &&
        (s.id === fbUser.uid ||
          (fbUser.email && s.email && s.email.toLowerCase() === fbUser.email.toLowerCase())),
    );

    if (matchedStaff) {
      if (matchedStaff.status === 'DEACTIVATED') {
        return {
          ok: false,
          httpStatus: 403,
          errorCode: 'ACCOUNT_DEACTIVATED',
          error: 'User account has been deactivated.',
        };
      }
      return {
        ok: true,
        userId: buildCanonicalStaffUserId(matchedStaff.id),
        staffRecordId: matchedStaff.id,
        userName: matchedStaff.name,
        role: matchedStaff.role || UserRole.STAFF,
        authMethod: 'firebase_id_token',
      };
    }

    return {
      ok: true,
      userId: sanitizePermissionKey(fbUser.uid),
      userName: fbUser.displayName || fbUser.email || fbUser.uid,
      role: UserRole.STAFF,
      authMethod: 'firebase_id_token',
    };
  }

  return {
    ok: false,
    httpStatus: 401,
    errorCode: 'AUTH_ERROR',
    error: 'Unrecognized authentication token format.',
  };
}

export const LIVE_AI_SESSION_COOKIE_NAME = 'depend_live_session';

export function buildSessionCookieHeader(
  token: string,
  options?: { isSecure?: boolean; maxAgeSeconds?: number },
): string {
  const maxAge = options?.maxAgeSeconds ?? Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${LIVE_AI_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
  ];
  if (options?.isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearSessionCookieHeader(options?: { isSecure?: boolean }): string {
  const parts = [
    `${LIVE_AI_SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (options?.isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function parseCookieHeader(cookieHeader: string | string[] | undefined): Record<string, string> {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader || '';
  const result: Record<string, string> = {};
  if (!raw || typeof raw !== 'string') return result;

  for (const segment of raw.split(';')) {
    const eqIdx = segment.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = segment.slice(0, eqIdx).trim();
    const val = segment.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function extractBearerTokenFromRequest(req: {
  headers?: Record<string, string | string[] | undefined>;
  url?: string;
}): string {
  const authRaw = req.headers?.authorization ?? (req.headers as any)?.Authorization;
  const authHeader = Array.isArray(authRaw) ? authRaw[0] : authRaw || '';
  if (typeof authHeader === 'string' && authHeader.trim()) {
    const trimmed = authHeader.trim();
    if (trimmed.startsWith('Bearer ')) {
      return trimmed.slice(7).trim();
    }
    return '__MALFORMED_AUTH_HEADER__';
  }

  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const qpToken = parsed.searchParams.get('token') || '';
      if (qpToken.trim()) {
        return qpToken.trim();
      }
    } catch {}
  }

  const cookies = parseCookieHeader(req.headers?.cookie ?? (req.headers as any)?.Cookie);
  const cookieToken = cookies[LIVE_AI_SESSION_COOKIE_NAME];
  if (cookieToken && cookieToken.trim()) {
    return cookieToken.trim();
  }

  return '';
}

export async function resolveVerifiedCallerFromRequest(
  req: {
    headers?: Record<string, string | string[] | undefined>;
    url?: string;
  },
  options?: { forceFreshStaffLookup?: boolean },
): Promise<AuthVerificationResult> {
  const token = extractBearerTokenFromRequest(req);
  if (!token || token === '__MALFORMED_AUTH_HEADER__') {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'AUTH_ERROR',
      error: 'Valid Bearer authentication token is required.',
    };
  }
  return verifyBearerToken(token, options);
}
