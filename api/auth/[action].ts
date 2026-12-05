import {
  authenticateWithAppCredentials,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  resolveVerifiedCallerFromRequest,
  verifyBearerToken,
} from '../../services/liveAiAuthService.js';
import {
  checkLiveAiChatPermission,
  getLearningAcademyAccessForCaller,
  updateLearningAcademyGlobalSettings,
  updateLearningAcademyUserAccess,
} from '../../services/liveAiPermissionService.js';

function isAllowedOrigin(origin: string, hostHeader?: string): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const hostname = parsed.hostname.toLowerCase();
    if (hostHeader && parsed.host.toLowerCase() === hostHeader.toLowerCase()) {
      return true;
    }
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === 'depend-sourcing-ltd.vercel.app' ||
      hostname.endsWith('.vercel.app') ||
      hostname.endsWith('.run.app')
    );
  } catch {
    return false;
  }
}

function isSecureRequest(req: any): boolean {
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  return proto === 'https' || Boolean(req?.socket?.encrypted);
}

function applyAuthCorsHeaders(req: any, res: any, methods: string) {
  const origin = typeof req.headers?.origin === 'string' ? req.headers.origin : '';
  const hostHeader =
    typeof req.headers?.['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host']
      : typeof req.headers?.host === 'string'
        ? req.headers.host
        : '';

  if (isAllowedOrigin(origin, hostHeader)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
}

export async function handleAuthSession(req: any, res: any) {
  applyAuthCorsHeaders(req, res, 'GET, POST, DELETE, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', buildClearSessionCookieHeader({ isSecure: isSecureRequest(req) }));
    return res.status(200).json({ ok: true });
  }

  if (req.method === 'GET') {
    const auth = await resolveVerifiedCallerFromRequest(req, { forceFreshStaffLookup: true });
    if (auth.ok === false) {
      return res.status(auth.httpStatus).json({
        ok: false,
        errorCode: auth.errorCode,
        error: auth.error,
      });
    }
    const perm = await checkLiveAiChatPermission(auth);
    return res.status(200).json({
      ok: true,
      user: {
        userId: auth.userId,
        staffRecordId: auth.staffRecordId,
        userName: auth.userName,
        role: auth.role,
        authMethod: auth.authMethod,
      },
      liveAiChatAllowed: perm.allowed,
      reason: perm.reason,
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const rawBody = req?.body;
    const body =
      rawBody && typeof rawBody === 'object' && !Buffer.isBuffer(rawBody)
        ? rawBody
        : (() => {
            try {
              const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
              const parsed = JSON.parse(text);
              return parsed && typeof parsed === 'object' ? parsed : {};
            } catch {
              return {};
            }
          })();

    if (typeof body.firebaseIdToken === 'string' && body.firebaseIdToken.trim()) {
      const fbAuth = await verifyBearerToken(body.firebaseIdToken.trim(), {
        forceFreshStaffLookup: true,
      });
      if (fbAuth.ok === false) {
        return res.status(fbAuth.httpStatus).json({
          ok: false,
          errorCode: fbAuth.errorCode,
          error: fbAuth.error,
        });
      }
      const perm = await checkLiveAiChatPermission(fbAuth);
      return res.status(200).json({
        ok: true,
        token: body.firebaseIdToken.trim(),
        user: {
          userId: fbAuth.userId,
          staffRecordId: fbAuth.staffRecordId,
          userName: fbAuth.userName,
          role: fbAuth.role,
        },
        liveAiChatAllowed: perm.allowed,
        reason: perm.reason,
      });
    }

    const result = await authenticateWithAppCredentials({
      username: typeof body.username === 'string' ? body.username : '',
      password: typeof body.password === 'string' ? body.password : '',
    });

    if (result.ok === false) {
      return res.status(result.httpStatus).json({
        ok: false,
        errorCode: result.errorCode,
        error: result.error,
      });
    }

    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(result.token, { isSecure: isSecureRequest(req) }),
    );

    const perm = await checkLiveAiChatPermission(result.user);
    return res.status(200).json({
      ok: true,
      token: result.token,
      expiresAt: result.expiresAt,
      user: {
        userId: result.user.userId,
        staffRecordId: result.user.staffRecordId,
        userName: result.user.userName,
        role: result.user.role,
      },
      liveAiChatAllowed: perm.allowed,
      reason: perm.reason,
    });
  } catch (err: any) {
    return res.status(500).json({
      ok: false,
      errorCode: 'AUTH_SESSION_ERROR',
      error: err?.message || 'Failed to authenticate session.',
    });
  }
}

export async function handleLearningAcademyAccess(req: any, res: any) {
  applyAuthCorsHeaders(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const caller = await resolveVerifiedCallerFromRequest(req, { forceFreshStaffLookup: true });
  if (caller.ok === false) {
    return res.status(caller.httpStatus).json({
      ok: false,
      errorCode: caller.errorCode,
      error: caller.error,
    });
  }

  if (req.method === 'GET') {
    const state = await getLearningAcademyAccessForCaller(caller);
    if (state.ok === false) {
      return res.status(state.httpStatus).json({
        ok: false,
        errorCode: state.errorCode,
        error: state.error,
      });
    }
    return res.status(200).json(state);
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (body.action === 'update_global_settings' && body.globalSettings) {
    const updated = await updateLearningAcademyGlobalSettings(caller, body.globalSettings);
    if (updated.ok === false) {
      return res.status(updated.httpStatus).json({
        ok: false,
        errorCode: updated.errorCode,
        error: updated.error,
      });
    }
    return res.status(200).json(updated);
  }

  const updated = await updateLearningAcademyUserAccess(caller, {
    staffId: typeof body.staffId === 'string' ? body.staffId : '',
    langCode: typeof body.langCode === 'string' ? body.langCode : '',
    grant: body.grant,
  });

  if (updated.ok === false) {
    return res.status(updated.httpStatus).json({
      ok: false,
      errorCode: updated.errorCode,
      error: updated.error,
    });
  }
  return res.status(200).json(updated);
}

function resolveAuthAction(req: any): 'session' | 'learning-academy-access' | 'unknown' {
  const rawAction = Array.isArray(req?.query?.action) ? req.query.action[0] : req?.query?.action;
  if (typeof rawAction === 'string' && rawAction.trim()) {
    const clean = rawAction.trim().toLowerCase();
    if (clean === 'session') return 'session';
    if (clean === 'learning-academy-access') return 'learning-academy-access';
    return 'unknown';
  }
  const pathname = (typeof req?.url === 'string' ? req.url : '').split('?')[0].toLowerCase();
  if (pathname.endsWith('/api/learning-academy/access')) return 'learning-academy-access';
  if (pathname.endsWith('/api/auth/session')) return 'session';
  return 'unknown';
}

export default async function handler(req: any, res: any) {
  const action = resolveAuthAction(req);
  if (action === 'session') {
    return handleAuthSession(req, res);
  }
  if (action === 'learning-academy-access') {
    return handleLearningAcademyAccess(req, res);
  }
  return res.status(404).json({ ok: false, errorCode: 'NOT_FOUND', error: 'Endpoint not found' });
}
