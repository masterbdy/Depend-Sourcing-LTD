import { resolveVerifiedCallerFromRequest } from '../../services/liveAiAuthService.js';
import {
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

export default async function handler(req: any, res: any) {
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
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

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
