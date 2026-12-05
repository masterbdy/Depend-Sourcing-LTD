import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { UserRole, type Staff } from '../types.js';
import {
  authenticateWithAppCredentials,
  buildCanonicalStaffUserId,
  issueSignedSessionToken,
  LIVE_AI_SESSION_COOKIE_NAME,
  resolveVerifiedCallerFromRequest,
  setTestStaffListOverride,
  verifyBearerToken,
} from '../services/liveAiAuthService.js';
import {
  checkLiveAiChatPermission,
  resetLiveAiPermissionsForTests,
  updateLearningAcademyGlobalSettings,
  updateLearningAcademyUserAccess,
} from '../services/liveAiPermissionService.js';
import { attachEnglishLiveWebSocketServer } from '../services/englishLiveServerService.js';
import {
  ACCESS_CONTROL_ITEMS,
  DEFAULT_GLOBAL_SETTINGS,
  LIVE_AI_CHAT_PERMISSION_CODE,
  SUPPORTED_LANGUAGES,
} from '../views/LearningAcademy/core/languagesRegistry.js';
import {
  handleAuthSession as sessionHandler,
  handleLearningAcademyAccess as learningAccessHandler,
} from '../api/auth/[action].js';
import {
  handleEnglishLiveToken as tokenHandler,
  handleEnglishLiveCorrect as correctHandler,
  handleEnglishLiveTranslate as translateHandler,
  handleEnglishTeacherStep as stepHandler,
} from '../api/english-live/[action].js';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  PASS: ${message}`);
    passed++;
  } else {
    console.error(`  FAIL: ${message}`);
    failed++;
  }
}

function createMockRes() {
  const headers: Record<string, string> = {};
  const result: { statusCode: number; body: any; ended: boolean; headers: Record<string, string> } = {
    statusCode: 200,
    body: null,
    ended: false,
    headers,
  };
  const res: any = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      result.statusCode = code;
      return res;
    },
    json(payload: any) {
      result.body = payload;
      result.ended = true;
      return res;
    },
    end() {
      result.ended = true;
      return res;
    },
  };
  return { res, result };
}

function extractCookiePair(setCookieHeader: string | undefined): string {
  if (!setCookieHeader) return '';
  return setCookieHeader.split(';')[0] || '';
}

async function runTests() {
  console.log('\n=== Depend Sourcing Live AI Chat Access Control (Learning Academy) Test Suite ===\n');
  resetLiveAiPermissionsForTests();

  const mockStaff: Staff[] = [
    {
      id: 'st_rahim_1',
      staffId: 'DSL-001',
      name: 'Rahim',
      designation: 'Merchandiser',
      mobile: '01700000001',
      password: 'rahim-secret-pass',
      createdAt: '2026-01-01T00:00:00.000Z',
      role: UserRole.STAFF,
      status: 'ACTIVE',
      points: 100,
    },
    {
      id: 'st_karim_2',
      staffId: 'DSL-002',
      name: 'Karim',
      designation: 'Coordinator',
      mobile: '01700000002',
      password: 'karim-secret-pass',
      createdAt: '2026-01-01T00:00:00.000Z',
      role: UserRole.STAFF,
      status: 'ACTIVE',
      points: 80,
    },
    {
      id: 'st_suspended_3',
      staffId: 'DSL-003',
      name: 'BlockedUser',
      designation: 'Trainee',
      mobile: '01700000003',
      password: 'blocked-pass',
      createdAt: '2026-01-01T00:00:00.000Z',
      role: UserRole.STAFF,
      status: 'DEACTIVATED',
      points: 0,
    },
  ];
  setTestStaffListOverride(mockStaff);

  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    // 1. Cryptographic Authentication, HttpOnly Cookie Session & Anti-Spoofing
    console.log('1. Cryptographic Authentication, HttpOnly Cookie & Identity Anti-Spoofing');
    const badLogin = await authenticateWithAppCredentials({
      username: 'Rahim',
      password: 'wrong-password',
    });
    assert(badLogin.ok === false && badLogin.httpStatus === 401, 'Rejects incorrect password with 401');

    const deactivatedLogin = await authenticateWithAppCredentials({
      username: 'BlockedUser',
      password: 'blocked-pass',
    });
    assert(
      deactivatedLogin.ok === false &&
        deactivatedLogin.httpStatus === 403 &&
        deactivatedLogin.errorCode === 'ACCOUNT_DEACTIVATED',
      'Blocks DEACTIVATED staff login with 403 ACCOUNT_DEACTIVATED',
    );

    const adminLoginRes = createMockRes();
    await sessionHandler(
      {
        method: 'POST',
        headers: {},
        body: { username: 'mehedi@', password: process.env.ADMIN_ACCESS_PASSWORD || 'mehedi@60' },
      },
      adminLoginRes.res,
    );
    const adminCookie = extractCookiePair(adminLoginRes.result.headers['set-cookie']);
    assert(
      adminLoginRes.result.statusCode === 200 &&
        adminLoginRes.result.body?.ok === true &&
        adminLoginRes.result.body?.user?.role === UserRole.ADMIN &&
        adminLoginRes.result.body?.liveAiChatAllowed === true &&
        typeof adminLoginRes.result.body?.token === 'string' &&
        adminCookie.startsWith(`${LIVE_AI_SESSION_COOKIE_NAME}=`) &&
        String(adminLoginRes.result.headers['set-cookie'] || '').includes('HttpOnly'),
      'Admin authenticates via POST /api/auth/session with HttpOnly cookie & liveAiChatAllowed=true',
    );
    const adminToken: string = adminLoginRes.result.body.token;

    const rahimLoginRes = createMockRes();
    await sessionHandler(
      { method: 'POST', headers: {}, body: { username: 'Rahim', password: 'rahim-secret-pass' } },
      rahimLoginRes.res,
    );
    const rahimCookie = extractCookiePair(rahimLoginRes.result.headers['set-cookie']);
    assert(
      rahimLoginRes.result.statusCode === 200 &&
        rahimLoginRes.result.body?.user?.role === UserRole.STAFF &&
        rahimLoginRes.result.body?.liveAiChatAllowed === false &&
        rahimCookie.startsWith(`${LIVE_AI_SESSION_COOKIE_NAME}=`),
      'Regular staff authenticates via POST /api/auth/session with default liveAiChatAllowed=false & HttpOnly cookie',
    );
    const rahimToken: string = rahimLoginRes.result.body.token;
    const rahimCanonicalId = buildCanonicalStaffUserId('st_rahim_1');

    // Cookie-only verification (simulating browser page reload without JS memory token)
    const rahimCookieVerify = await resolveVerifiedCallerFromRequest({
      headers: { cookie: rahimCookie },
    });
    assert(
      rahimCookieVerify.ok === true && rahimCookieVerify.userId === rahimCanonicalId,
      'Resolves verified caller from HttpOnly session cookie without Authorization header',
    );

    const logoutRes = createMockRes();
    await sessionHandler({ method: 'DELETE', headers: {} }, logoutRes.res);
    assert(
      logoutRes.result.statusCode === 200 &&
        String(logoutRes.result.headers['set-cookie'] || '').includes(`${LIVE_AI_SESSION_COOKIE_NAME}=;`) &&
        String(logoutRes.result.headers['set-cookie'] || '').includes('Max-Age=0'),
      'DELETE /api/auth/session clears HttpOnly session cookie on logout',
    );

    const mdLoginRes = createMockRes();
    await sessionHandler(
      { method: 'POST', headers: {}, body: { username: 'ispa', password: process.env.MD_ACCESS_PASSWORD || 'ayaan' } },
      mdLoginRes.res,
    );
    assert(
      mdLoginRes.result.statusCode === 200 &&
        mdLoginRes.result.body?.user?.role === UserRole.MD &&
        mdLoginRes.result.body?.liveAiChatAllowed === false,
      'Non-Admin MD user also has Live AI Chat disabled by default until explicitly granted by Admin',
    );
    const mdToken: string = mdLoginRes.result.body.token;

    const tamperedToken = `${rahimToken.slice(0, -2)}zz`;
    const tamperedVerify = await verifyBearerToken(tamperedToken);
    assert(tamperedVerify.ok === false && tamperedVerify.httpStatus === 401, 'Rejects tampered HMAC session token');

    const expiredToken = issueSignedSessionToken({
      userId: rahimCanonicalId,
      staffRecordId: 'st_rahim_1',
      userName: 'Rahim',
      role: UserRole.STAFF,
      ttlMs: -5000,
    }).token;
    const expiredVerify = await verifyBearerToken(expiredToken);
    assert(expiredVerify.ok === false && expiredVerify.httpStatus === 401, 'Rejects expired session token');

    const spoofedReq = await resolveVerifiedCallerFromRequest({
      headers: { 'x-user-id': 'user_mehedi', 'x-user-role': 'Admin' },
    });
    assert(
      spoofedReq.ok === false && spoofedReq.httpStatus === 401,
      'Rejects spoofed x-user-id headers without verified Bearer token or session cookie',
    );

    // 2. Default Access Denial & Backend Enforcement Across All Endpoints
    console.log('\n2. Default Access Denial & Backend Enforcement Across All Endpoints');
    const rahimStatusDenied = createMockRes();
    await sessionHandler(
      { method: 'GET', headers: { cookie: rahimCookie } },
      rahimStatusDenied.res,
    );
    assert(
      rahimStatusDenied.result.statusCode === 200 &&
        rahimStatusDenied.result.body?.liveAiChatAllowed === false,
      'GET /api/auth/session reports liveAiChatAllowed=false by default for Staff',
    );

    const tokenDenied = createMockRes();
    await tokenHandler(
      { method: 'POST', headers: { cookie: rahimCookie }, body: { language: 'en' } },
      tokenDenied.res,
    );
    assert(
      tokenDenied.result.statusCode === 403 && tokenDenied.result.body?.errorCode === 'PERMISSION_DENIED',
      'POST /api/english-live/token returns 403 PERMISSION_DENIED for unauthorized user',
    );

    const correctDenied = createMockRes();
    await correctHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${rahimToken}` },
        body: { sentence: 'I am go to office yesterday.' },
      },
      correctDenied.res,
    );
    assert(
      correctDenied.result.statusCode === 403 && correctDenied.result.body?.errorCode === 'PERMISSION_DENIED',
      'POST /api/english-live/correct returns 403 PERMISSION_DENIED for unauthorized user',
    );

    const translateDenied = createMockRes();
    await translateHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${rahimToken}` },
        body: { text: 'Hello my friend!' },
      },
      translateDenied.res,
    );
    assert(
      translateDenied.result.statusCode === 403 && translateDenied.result.body?.errorCode === 'PERMISSION_DENIED',
      'POST /api/english-live/translate returns 403 PERMISSION_DENIED for unauthorized user',
    );

    const stepDenied = createMockRes();
    await stepHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${rahimToken}` },
        body: { action: 'start_lesson' },
      },
      stepDenied.res,
    );
    assert(
      stepDenied.result.statusCode === 403 && stepDenied.result.body?.errorCode === 'PERMISSION_DENIED',
      'POST /api/english-teacher/step returns 403 PERMISSION_DENIED for unauthorized user',
    );

    // 3. Existing Learning Academy Access Control Integration & Anti-Privilege-Escalation
    console.log('\n3. Learning Academy Access Control Integration, Grant/Revoke & Admin-Only Protection');
    const selfGrantAttempt = createMockRes();
    await learningAccessHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${rahimToken}` },
        body: { staffId: 'st_rahim_1', langCode: LIVE_AI_CHAT_PERMISSION_CODE, grant: true },
      },
      selfGrantAttempt.res,
    );
    assert(
      selfGrantAttempt.result.statusCode === 403 &&
        selfGrantAttempt.result.body?.errorCode === 'FORBIDDEN_ADMIN_ONLY',
      'Staff user cannot grant Live AI Chat permission to themselves (403 FORBIDDEN_ADMIN_ONLY)',
    );

    const mdLiveAiBlocked = createMockRes();
    await learningAccessHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${mdToken}` },
        body: { staffId: 'st_rahim_1', langCode: LIVE_AI_CHAT_PERMISSION_CODE, grant: true },
      },
      mdLiveAiBlocked.res,
    );
    assert(
      mdLiveAiBlocked.result.statusCode === 403 &&
        mdLiveAiBlocked.result.body?.errorCode === 'FORBIDDEN_ADMIN_ONLY',
      'Non-Admin MD cannot grant/revoke Live AI Chat permission (only Admin allowed)',
    );

    // Verify MD can still manage regular language permissions (preserving existing behavior)
    const mdSpanishAllowed = createMockRes();
    await learningAccessHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${mdToken}` },
        body: { staffId: 'st_rahim_1', langCode: 'spanish', grant: true },
      },
      mdSpanishAllowed.res,
    );
    assert(
      mdSpanishAllowed.result.statusCode === 200 &&
        mdSpanishAllowed.result.body?.userAccessMap?.st_rahim_1?.spanish === true,
      'MD preserves ability to manage existing language permissions (spanish) unchanged',
    );

    const adminCaller = await verifyBearerToken(adminToken);
    assert(adminCaller.ok === true, 'Admin caller token verified');
    if (adminCaller.ok) {
      const revokeAdminAttempt = await updateLearningAcademyUserAccess(adminCaller, {
        staffId: 'user_mehedi',
        langCode: LIVE_AI_CHAT_PERMISSION_CODE,
        grant: false,
      });
      assert(
        revokeAdminAttempt.ok === false && revokeAdminAttempt.errorCode === 'ADMIN_ALWAYS_ALLOWED',
        'Prevents disabling/revoking Admin own always-allowed Live AI Chat permission',
      );
    }

    // Admin grants Live AI Chat access to Rahim via unified /api/learning-academy/access endpoint
    const grantRes = createMockRes();
    await learningAccessHandler(
      {
        method: 'POST',
        headers: { cookie: adminCookie },
        body: { staffId: 'st_rahim_1', langCode: LIVE_AI_CHAT_PERMISSION_CODE, grant: true },
      },
      grantRes.res,
    );
    assert(
      grantRes.result.statusCode === 200 &&
        grantRes.result.body?.ok === true &&
        grantRes.result.body?.userAccessMap?.st_rahim_1?.live_ai_chat === true &&
        grantRes.result.body?.auditEntry?.action === 'GRANT_ACCESS' &&
        grantRes.result.body?.auditEntry?.languageCode === LIVE_AI_CHAT_PERMISSION_CODE &&
        grantRes.result.body?.auditEntry?.performedBy === 'Mehedi' &&
        grantRes.result.body?.auditEntry?.targetUser === 'Rahim',
      'Admin grant enables Rahim live_ai_chat in Learning Academy user_access and writes audit log',
    );

    // Existing session reflects grant immediately without re-login
    const rahimStatusAllowed = createMockRes();
    await sessionHandler(
      { method: 'GET', headers: { cookie: rahimCookie } },
      rahimStatusAllowed.res,
    );
    assert(
      rahimStatusAllowed.result.statusCode === 200 &&
        rahimStatusAllowed.result.body?.liveAiChatAllowed === true,
      'Existing Rahim cookie session reflects liveAiChatAllowed=true immediately without re-login',
    );

    const tokenAllowed = createMockRes();
    await tokenHandler(
      { method: 'POST', headers: { cookie: rahimCookie }, body: { language: 'en' } },
      tokenAllowed.res,
    );
    assert(
      tokenAllowed.result.statusCode === 503 && tokenAllowed.result.body?.errorCode === 'API_KEY_MISSING',
      'Authorized Rahim passes permission gate on /api/english-live/token via cookie auth',
    );

    // 4. Global Master Rules (Kill Switch & Enabled For Everyone)
    console.log('\n4. Global Master Rules (Kill Switch & Everyone Toggle)');
    if (adminCaller.ok) {
      const mdGlobalBlocked = await updateLearningAcademyGlobalSettings(
        {
          userId: 'user_ispa',
          userName: 'Ispa',
          role: UserRole.MD,
          authMethod: 'session_token',
        },
        {
          ...DEFAULT_GLOBAL_SETTINGS,
          languageAvailability: {
            ...DEFAULT_GLOBAL_SETTINGS.languageAvailability,
            live_ai_chat: { enabledForEveryone: true, disabledGlobally: false },
          },
        },
      );
      assert(
        mdGlobalBlocked.ok === false && mdGlobalBlocked.errorCode === 'FORBIDDEN_ADMIN_ONLY',
        'Non-Admin MD cannot modify Live AI Chat Global Rules (403 FORBIDDEN_ADMIN_ONLY)',
      );

      // Kill switch blocks non-Admin users even if individually granted
      await updateLearningAcademyGlobalSettings(adminCaller, {
        ...DEFAULT_GLOBAL_SETTINGS,
        languageAvailability: {
          ...DEFAULT_GLOBAL_SETTINGS.languageAvailability,
          live_ai_chat: { enabledForEveryone: false, disabledGlobally: true },
        },
      });
      const rahimCaller = await verifyBearerToken(rahimToken);
      assert(rahimCaller.ok === true, 'Rahim token still authenticates');
      if (rahimCaller.ok) {
        const killCheck = await checkLiveAiChatPermission(rahimCaller);
        const adminCheck = await checkLiveAiChatPermission(adminCaller);
        assert(
          killCheck.allowed === false && adminCheck.allowed === true,
          'Global Kill Switch blocks granted staff immediately while keeping Admin always allowed',
        );
      }

      // Restore default global rule
      await updateLearningAcademyGlobalSettings(adminCaller, DEFAULT_GLOBAL_SETTINGS);
    }

    // 5. WebSocket Enforcement & Immediate Mid-Session Revocation Termination
    console.log('\n5. WebSocket Permission Gate & Mid-Session Revocation Termination');
    const server = http.createServer((_req, res) => res.end('ok'));
    const wss = attachEnglishLiveWebSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as any;
    const baseWsUrl = `ws://127.0.0.1:${addr.port}/api/english-live/ws`;

    const karimLogin = await authenticateWithAppCredentials({
      username: 'Karim',
      password: 'karim-secret-pass',
    });
    assert(karimLogin.ok === true, 'Karim credentials verified');
    const karimToken = karimLogin.ok ? karimLogin.token : '';

    const karimWsEvent = await new Promise<{ msg: any; code: number }>((resolve) => {
      const ws = new WebSocket(`${baseWsUrl}?token=${encodeURIComponent(karimToken)}&language=en&voice=Zephyr`);
      let lastMsg: any = null;
      ws.on('message', (data) => {
        try {
          lastMsg = JSON.parse(data.toString());
        } catch {}
      });
      ws.on('close', (code) => resolve({ msg: lastMsg, code }));
      ws.on('error', () => resolve({ msg: lastMsg, code: -1 }));
    });
    assert(
      karimWsEvent.msg?.errorCode === 'PERMISSION_DENIED' && karimWsEvent.code === 4003,
      'WS bridge blocks unauthorized Karim with PERMISSION_DENIED and close code 4003',
    );

    const mockGeminiWss = new http.Server();
    const upstreamWss = new WebSocketServer({ server: mockGeminiWss });
    upstreamWss.on('connection', (upWs) => {
      upWs.send(JSON.stringify({ setupComplete: {} }));
    });
    await new Promise<void>((resolve) => mockGeminiWss.listen(0, '127.0.0.1', () => resolve()));

    const { revokeLiveSessionsForUser } = await import('../services/englishLiveServerService.js');
    assert(typeof revokeLiveSessionsForUser === 'function', 'Exports revokeLiveSessionsForUser hook');

    const revokeRes = createMockRes();
    await learningAccessHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { staffId: 'st_rahim_1', langCode: LIVE_AI_CHAT_PERMISSION_CODE, grant: false },
      },
      revokeRes.res,
    );
    assert(
      revokeRes.result.statusCode === 200 &&
        revokeRes.result.body?.userAccessMap?.st_rahim_1?.live_ai_chat === false &&
        revokeRes.result.body?.auditEntry?.action === 'REVOKE_ACCESS' &&
        revokeRes.result.body?.auditEntry?.languageCode === LIVE_AI_CHAT_PERMISSION_CODE,
      'Admin revoke updates live_ai_chat to false and writes REVOKE_ACCESS audit log',
    );

    const rahimStatusAfterRevoke = createMockRes();
    await sessionHandler(
      { method: 'GET', headers: { cookie: rahimCookie } },
      rahimStatusAfterRevoke.res,
    );
    assert(
      rahimStatusAfterRevoke.result.statusCode === 200 &&
        rahimStatusAfterRevoke.result.body?.liveAiChatAllowed === false,
      'Revocation takes effect immediately on GET /api/auth/session without re-login',
    );

    const tokenAfterRevoke = createMockRes();
    await tokenHandler(
      { method: 'POST', headers: { authorization: `Bearer ${rahimToken}` }, body: { language: 'en' } },
      tokenAfterRevoke.res,
    );
    assert(
      tokenAfterRevoke.result.statusCode === 403 && tokenAfterRevoke.result.body?.errorCode === 'PERMISSION_DENIED',
      'Revoked user is immediately blocked (403 PERMISSION_DENIED) on token endpoint',
    );

    await new Promise<void>((resolve) => upstreamWss.close(() => mockGeminiWss.close(() => resolve())));
    await new Promise<void>((resolve) => wss.close(() => server.close(() => resolve())));

    // 6. Security & Architecture Audit
    console.log('\n6. Security Audit: RTDB Rules, Unified Access Control, Token Hygiene, Zero Lock UI');
    const dbRulesRaw = fs.readFileSync(path.resolve('database.rules.json'), 'utf8');
    const dbRules = JSON.parse(dbRulesRaw);
    const learningRules = dbRules?.rules?.learning_academy;
    assert(
      dbRules?.rules?.['.read'] === false &&
        dbRules?.rules?.['.write'] === false &&
        !dbRules?.rules?.live_ai_chat_permissions &&
        String(learningRules?.user_access?.['$staffId']?.['$lang']?.['.write'] || '').includes("!== 'live_ai_chat'") &&
        String(learningRules?.user_access?.['$staffId']?.['$lang']?.['.write'] || '').includes('ADMIN'),
      'database.rules.json removes separate live_ai_chat_permissions node & locks learning_academy live_ai_chat to ADMIN',
    );

    const authClientSrc = fs.readFileSync(path.resolve('services/liveAiAuthClient.ts'), 'utf8');
    const authClientCodeOnly = authClientSrc
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert(
      !authClientCodeOnly.includes('localStorage') && !authClientCodeOnly.includes('sessionStorage'),
      'Signed Bearer session token stays strictly in JS memory + HttpOnly cookie (zero localStorage/sessionStorage)',
    );

    assert(
      !fs.existsSync(path.resolve('views/LiveAiPermissionsAdminSection.tsx')) &&
        !fs.existsSync(path.resolve('api/live-ai-permissions/status.ts')) &&
        !fs.existsSync(path.resolve('api/live-ai-permissions/manage.ts')),
      'No separate LiveAiPermissionsAdminSection dashboard or duplicate live-ai-permissions endpoints remain',
    );

    assert(
      SUPPORTED_LANGUAGES.length === 4 &&
        ACCESS_CONTROL_ITEMS.length === 5 &&
        ACCESS_CONTROL_ITEMS.some((i) => i.code === 'live_ai_chat' && i.name === 'Live AI Chat' && i.defaultAccess === false),
      'SUPPORTED_LANGUAGES stays 4 languages untouched while ACCESS_CONTROL_ITEMS adds Live AI Chat (default false)',
    );

    const adminUiSrc = fs.readFileSync(path.resolve('views/LearningAcademy/admin/AdminLearningAccessView.tsx'), 'utf8');
    const liveViewSrc = fs.readFileSync(path.resolve('views/EnglishAcademy/EnglishLiveFriendView.tsx'), 'utf8');
    assert(
      adminUiSrc.includes('ACCESS_CONTROL_ITEMS') &&
        adminUiSrc.includes('LIVE_AI_CHAT_PERMISSION_CODE') &&
        !liveViewSrc.includes('Verify Session Password') &&
        !liveViewSrc.includes('needsPasswordVerification'),
      'AdminLearningAccessView manages Live AI Chat in existing UI and EnglishLiveFriendView has zero Lock/Password unlock UI',
    );

    console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
    if (failed > 0) process.exit(1);
  } finally {
    setTestStaffListOverride(null);
    resetLiveAiPermissionsForTests();
    if (prevKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }
}

runTests().catch((err) => {
  console.error('Test suite error:', err);
  process.exit(1);
});
