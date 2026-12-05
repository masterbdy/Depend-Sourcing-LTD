import { analyzeSpokenEnglishSentenceServer } from '../../services/englishCorrectionService.js';
import {
  getEnglishLiveCapabilities,
  mintEnglishLiveEphemeralToken,
  sanitizeGeminiDiagnosticText,
} from '../../services/englishLiveTokenService.js';
import { runAiEnglishTeacherStep } from '../../services/englishTeacherService.js';
import { translateEnglishToBengaliServer } from '../../services/englishTranslationService.js';
import { resolveVerifiedCallerFromRequest } from '../../services/liveAiAuthService.js';
import { verifyLiveAiAccessForCaller } from '../../services/liveAiPermissionService.js';

function parseJsonBody(req: any): Record<string, any> {
  const raw = req?.body;
  if (!raw) return {};
  if (typeof raw === 'object' && !Buffer.isBuffer(raw)) return raw;
  try {
    const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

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

function applyEnglishLiveCorsHeaders(req: any, res: any, methods: string, allowRoleHeader = false) {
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
  res.setHeader(
    'Access-Control-Allow-Headers',
    allowRoleHeader
      ? 'Content-Type, Authorization, X-Requested-With, X-User-ID, X-User-Name, X-User-Role'
      : 'Content-Type, Authorization, X-Requested-With, X-User-ID, X-User-Name',
  );
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
}

export async function handleEnglishLiveToken(req: any, res: any) {
  applyEnglishLiveCorsHeaders(req, res, 'GET, POST, OPTIONS', true);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    return res.status(200).json(getEnglishLiveCapabilities());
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
        error: caller.error,
      });
    }

    const perm = await verifyLiveAiAccessForCaller(caller);
    if (perm.ok === false) {
      return res.status(perm.httpStatus).json({
        ok: false,
        errorCode: perm.errorCode,
        error: perm.error,
      });
    }

    const body = parseJsonBody(req);
    const result = await mintEnglishLiveEphemeralToken({
      language: body.language,
      mode: body.mode,
      practiceTopic: body.practiceTopic,
      voiceName: body.voiceName,
      userId: caller.userId,
      userName: caller.userName,
      resumeSummary: typeof body.resumeSummary === 'string' ? body.resumeSummary : undefined,
      teacherContext: typeof body.teacherContext === 'string' ? body.teacherContext : undefined,
    });

    if (result.ok === false) {
      console.error(
        '[/api/english-live/token] Mint failed:',
        JSON.stringify({
          httpStatus: result.httpStatus,
          errorCode: result.errorCode,
          upstreamStatus: result.upstreamStatus,
          detail: result.diagnosticDetail || result.error,
        }),
      );
      return res.status(result.httpStatus).json({
        ok: false,
        errorCode: result.errorCode,
        error: result.error,
        ...(result.diagnosticDetail ? { diagnosticDetail: result.diagnosticDetail } : {}),
        ...(result.upstreamStatus ? { upstreamStatus: result.upstreamStatus } : {}),
      });
    }

    return res.status(200).json(result);
  } catch (err: any) {
    const safeMsg = sanitizeGeminiDiagnosticText(err?.message || err || 'Failed to mint ephemeral session token.');
    console.error('[/api/english-live/token] Unhandled exception:', safeMsg);
    return res.status(500).json({
      ok: false,
      errorCode: 'TOKEN_MINT_FAILED',
      error: safeMsg || 'Failed to mint ephemeral session token.',
      diagnosticDetail: safeMsg,
    });
  }
}

export async function handleEnglishLiveCorrect(req: any, res: any) {
  applyEnglishLiveCorsHeaders(req, res, 'POST, OPTIONS');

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
        error: caller.error,
      });
    }

    const perm = await verifyLiveAiAccessForCaller(caller);
    if (perm.ok === false) {
      return res.status(perm.httpStatus).json({
        ok: false,
        errorCode: perm.errorCode,
        error: perm.error,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await analyzeSpokenEnglishSentenceServer({
      sentence: typeof body.sentence === 'string' ? body.sentence : '',
      sentenceId: typeof body.sentenceId === 'string' ? body.sentenceId : undefined,
      context: typeof body.context === 'string' ? body.context : undefined,
    });

    if (result.ok === false) {
      return res.status(result.httpStatus).json({
        ok: false,
        errorCode: result.errorCode,
        error: result.error,
      });
    }

    return res.status(200).json(result);
  } catch (err: any) {
    return res.status(500).json({
      ok: false,
      errorCode: 'CORRECTION_FAILED',
      error: err?.message || 'Failed to analyze spoken English sentence.',
    });
  }
}

export async function handleEnglishLiveTranslate(req: any, res: any) {
  applyEnglishLiveCorsHeaders(req, res, 'POST, OPTIONS');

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

export async function handleEnglishTeacherStep(req: any, res: any) {
  applyEnglishLiveCorsHeaders(req, res, 'POST, OPTIONS');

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
        error: caller.error,
      });
    }

    const perm = await verifyLiveAiAccessForCaller(caller);
    if (perm.ok === false) {
      return res.status(perm.httpStatus).json({
        ok: false,
        errorCode: perm.errorCode,
        error: perm.error,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await runAiEnglishTeacherStep({
      action: body.action || 'start_lesson',
      userId: caller.userId,
      userName: caller.userName,
      focusArea: body.focusArea,
      requestedLessonId: body.requestedLessonId,
      studentAnswer: typeof body.studentAnswer === 'string' ? body.studentAnswer : undefined,
      progressState: body.progressState,
      currentLesson: body.currentLesson,
      conversationHistory: Array.isArray(body.conversationHistory) ? body.conversationHistory : [],
    });

    if (result.ok === false) {
      return res.status(result.httpStatus).json({
        ok: false,
        errorCode: result.errorCode,
        error: result.error,
      });
    }

    return res.status(200).json(result);
  } catch (err: any) {
    return res.status(500).json({
      ok: false,
      errorCode: 'TEACHER_STEP_FAILED',
      error: err?.message || 'AI English Teacher step failed.',
    });
  }
}

function resolveEnglishLiveAction(
  req: any,
): 'token' | 'correct' | 'translate' | 'teacher-step' | 'unknown' {
  const rawAction = Array.isArray(req?.query?.action) ? req.query.action[0] : req?.query?.action;
  if (typeof rawAction === 'string' && rawAction.trim()) {
    const clean = rawAction.trim().toLowerCase();
    if (clean === 'token') return 'token';
    if (clean === 'correct') return 'correct';
    if (clean === 'translate') return 'translate';
    if (clean === 'teacher-step') return 'teacher-step';
    return 'unknown';
  }
  const pathname = (typeof req?.url === 'string' ? req.url : '').split('?')[0].toLowerCase();
  if (pathname.endsWith('/api/english-live/token')) return 'token';
  if (pathname.endsWith('/api/english-live/correct')) return 'correct';
  if (pathname.endsWith('/api/english-live/translate')) return 'translate';
  if (pathname.endsWith('/api/english-teacher/step')) return 'teacher-step';
  return 'unknown';
}

export default async function handler(req: any, res: any) {
  const action = resolveEnglishLiveAction(req);
  if (action === 'token') return handleEnglishLiveToken(req, res);
  if (action === 'correct') return handleEnglishLiveCorrect(req, res);
  if (action === 'translate') return handleEnglishLiveTranslate(req, res);
  if (action === 'teacher-step') return handleEnglishTeacherStep(req, res);
  return res.status(404).json({ ok: false, errorCode: 'NOT_FOUND', error: 'Endpoint not found' });
}
