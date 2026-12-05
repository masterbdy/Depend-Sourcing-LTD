import fs from 'node:fs';
import path from 'node:path';
import healthRouter from '../api/health.js';
import authRouter from '../api/auth/[action].js';
import englishLiveRouter from '../api/english-live/[action].js';
import pushRouter from '../api/send-push.js';
import emailRouter from '../api/send-email.js';
import cronDailyLessons from '../api/cron-daily-lessons.js';
import cronReminders from '../api/cron-reminders.js';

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

function listFilesRecursive(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_')) continue; // Vercel ignores _* files/dirs
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(fullPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      results.push(fullPath);
    }
  }
  return results;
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
      headers[name.toLowerCase()] = String(value);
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

async function runTests() {
  console.log('\n=== Vercel Hobby Plan Serverless Function Consolidation Test Suite ===\n');

  // 1. Serverless function count audit
  console.log('1. Vercel Serverless Function Count & Config Audit');
  const apiDir = path.resolve('api');
  const fnFiles = listFilesRecursive(apiDir)
    .map((f) => path.relative(apiDir, f).replace(/\\/g, '/'))
    .sort();

  assert(
    fnFiles.length <= 12,
    `Vercel serverless function count (${fnFiles.length}) is within Hobby plan limit (<= 12)`,
  );
  assert(
    fnFiles.length === 7,
    `Consolidated serverless function count is 7 (down from 14): ${fnFiles.join(', ')}`,
  );

  const vercelJson = JSON.parse(fs.readFileSync(path.resolve('vercel.json'), 'utf8'));
  const rewrites: Array<{ source: string; destination: string }> = vercelJson.rewrites || [];
  const requiredSources = [
    '/api/app-version',
    '/api/system-health/status',
    '/api/learning-academy/access',
    '/api/english-teacher/step',
    '/api/reminders/action',
  ];
  for (const src of requiredSources) {
    assert(
      rewrites.some((r) => r.source === src),
      `vercel.json preserves route ${src} via rewrite`,
    );
  }
  const spaIdx = rewrites.findIndex((r) => r.destination === '/index.html');
  assert(
    spaIdx === rewrites.length - 1,
    'SPA fallback rewrite stays last after all API rewrites',
  );

  // 2. Consolidated health/version/status router
  console.log('\n2. Consolidated /api/health Router Dispatch');
  const h1 = createMockRes();
  await healthRouter({ method: 'GET', url: '/api/health', query: {}, headers: {} }, h1.res);
  assert(h1.result.statusCode === 200 && h1.result.body?.healthy === true, '/api/health returns 200 healthy');

  const h2 = createMockRes();
  await healthRouter({ method: 'GET', url: '/api/health?route=app-version&_t=123', query: { route: 'app-version', _t: '123' }, headers: {} }, h2.res);
  assert(h2.result.statusCode === 200 && h2.result.body?.version === '1.1.0', '/api/app-version rewrite dispatches cleanly');

  const h3 = createMockRes();
  await healthRouter({ method: 'GET', url: '/api/system-health/status', query: {}, headers: {} }, h3.res);
  assert(h3.result.statusCode === 200 && h3.result.body?.status === 'OK', '/api/system-health/status dispatches cleanly');

  const h404 = createMockRes();
  await healthRouter({ method: 'GET', url: '/api/health?route=bad', query: { route: 'bad' }, headers: {} }, h404.res);
  assert(h404.result.statusCode === 404, 'Unknown health route returns 404');

  // 3. Consolidated auth/learning-academy router
  console.log('\n3. Consolidated /api/auth/[action] Router Dispatch');
  const a1 = createMockRes();
  await authRouter({ method: 'GET', query: { action: 'session' }, headers: {} }, a1.res);
  assert(a1.result.statusCode === 401 && a1.result.body?.errorCode === 'AUTH_ERROR', '/api/auth/session rejects unauthenticated GET with 401');

  const a2 = createMockRes();
  await authRouter({ method: 'GET', query: { action: 'learning-academy-access' }, headers: {} }, a2.res);
  assert(a2.result.statusCode === 401 && a2.result.body?.errorCode === 'AUTH_ERROR', '/api/learning-academy/access rewrite enforces auth (401)');

  const a404 = createMockRes();
  await authRouter({ method: 'GET', query: { action: 'unknown' }, headers: {} }, a404.res);
  assert(a404.result.statusCode === 404, 'Unknown /api/auth/[action] returns 404');

  // 4. Consolidated english-live + english-teacher router
  console.log('\n4. Consolidated /api/english-live/[action] Router Dispatch');
  const eCap = createMockRes();
  await englishLiveRouter({ method: 'GET', query: { action: 'token' }, headers: {} }, eCap.res);
  assert(eCap.result.statusCode === 200 && Array.isArray(eCap.result.body?.voices), '/api/english-live/token GET returns Live capabilities');

  const eCorrect = createMockRes();
  await englishLiveRouter({ method: 'POST', query: { action: 'correct' }, headers: {}, body: { sentence: 'I go.' } }, eCorrect.res);
  assert(eCorrect.result.statusCode === 401, '/api/english-live/correct POST enforces auth (401)');

  const eTranslate = createMockRes();
  await englishLiveRouter({ method: 'POST', query: { action: 'translate' }, headers: {}, body: { text: 'Hello' } }, eTranslate.res);
  assert(eTranslate.result.statusCode === 401, '/api/english-live/translate POST enforces auth (401)');

  const eTeacher = createMockRes();
  await englishLiveRouter({ method: 'POST', query: { action: 'teacher-step' }, headers: {}, body: { action: 'start_lesson' } }, eTeacher.res);
  assert(eTeacher.result.statusCode === 401, '/api/english-teacher/step rewrite enforces auth (401)');

  const e404 = createMockRes();
  await englishLiveRouter({ method: 'POST', query: { action: 'nope' }, headers: {} }, e404.res);
  assert(e404.result.statusCode === 404, 'Unknown /api/english-live/[action] returns 404');

  // 5. Consolidated push & reminder-action router + direct email/cron checks
  console.log('\n5. Consolidated /api/send-push Router & Email/Cron Handlers');
  const p1 = createMockRes();
  await pushRouter({ method: 'POST', query: {}, headers: {}, body: {} }, p1.res);
  assert(p1.result.statusCode === 400, '/api/send-push validates payload (400 when missing token/title)');

  const p2 = createMockRes();
  await pushRouter(
    { method: 'POST', query: { route: 'reminder-action' }, headers: {}, body: { action: 'INVALID_ACTION' } },
    p2.res,
  );
  assert(p2.result.statusCode === 400 && p2.result.body?.error === 'Invalid reminder action', '/api/reminders/action rewrite validates action (400)');

  const em1 = createMockRes();
  await emailRouter({ method: 'GET', query: {}, headers: {} }, em1.res);
  assert(em1.result.statusCode === 200 && em1.result.body?.ok === true, '/api/send-email GET summary responds 200');

  const cr1 = createMockRes();
  await cronDailyLessons({ method: 'GET', query: { day: '5' }, headers: {} }, cr1.res);
  assert(cr1.result.statusCode === 200 && cr1.result.body?.success === true, '/api/cron-daily-lessons responds 200');
  assert(typeof cronReminders === 'function', '/api/cron-reminders handler is valid');

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('Test error:', err);
  process.exit(1);
});
