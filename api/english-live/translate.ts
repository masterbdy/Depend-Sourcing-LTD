import { translateEnglishToBengaliServer } from '../../services/englishTranslationService.js';
import { resolveVerifiedCallerFromRequest } from '../../services/liveAiAuthService.js';
import { verifyLiveAiAccessForCaller } from '../../services/liveAiPermissionService.js';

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
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, X-User-ID, X-User-Name',
  );
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const caller = await resolveVerifiedCallerFromRequest(req, { forceFreshStaffLookup: true });
    if (caller.ok === false) {
      return res.status(caller.httpStatus).json({
        ok: false,
        errorCode: caller.errorCode,
        quotaScope: 'auth',
        retryable: false,
        error: caller.error,
      });
    }

    const perm = await verifyLiveAiAccessForCaller(caller);
    if (perm.ok === false) {
      return res.status(perm.httpStatus).json({
        ok: false,
        errorCode: perm.errorCode,
        quotaScope: 'auth',
        retryable: false,
        error: perm.error,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await translateEnglishToBengaliServer({
      text: typeof body.text === 'string' ? body.text : '',
      turnId: typeof body.turnId === 'string' ? body.turnId : undefined,
    });

    if (result.ok === false) {
      if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
      }
      return res.status(result.httpStatus).json({
        ok: false,
        errorCode: result.errorCode,
        quotaScope: result.quotaScope,
        retryable: result.retryable,
        retryAfterSeconds: result.retryAfterSeconds,
        error: result.error,
        diagnosticDetail: result.diagnosticDetail,
        metrics: result.metrics,
      });
    }

    return res.status(200).json(result);
  } catch (err: any) {
    return res.status(500).json({
      ok: false,
      errorCode: 'TRANSLATION_FAILED',
      quotaScope: 'transient',
      retryable: true,
      error: err?.message || 'Failed to translate English message to Bengali.',
    });
  }
}
