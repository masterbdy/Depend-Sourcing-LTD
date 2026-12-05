import fs from 'node:fs';
import path from 'node:path';
import {
  ENGLISH_TRANSLATION_FALLBACK_MODEL,
  ENGLISH_TRANSLATION_MODEL,
  MAX_TRANSLATION_TEXT_LENGTH,
  classifyTranslationError,
  getTranslationUsageMetrics,
  parseRetryAfterSeconds,
  resetServerTranslationStateForTests,
  translateEnglishToBengaliServer,
} from '../services/englishTranslationService.js';
import {
  SessionTranslationTracker,
  TRANSLATION_BACKOFF_SCHEDULE_MS,
  computeRetryDelayMs,
  type TurnTranslationState,
} from '../services/englishTranslationClient.js';
import { handleEnglishLiveTranslate as translateHandler } from '../api/english-live/[action].js';
import { buildEnglishFriendSystemInstruction } from '../services/englishLiveConfig.js';
import {
  DEFAULT_ENGLISH_LIVE_PREFS,
  loadEnglishLivePreferences,
  loadEnglishLiveSessions,
  saveEnglishLivePreferences,
  saveEnglishLiveSession,
  type EnglishLiveSessionRecord,
} from '../services/englishLiveHistoryService.js';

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

const memoryStore = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => (memoryStore.has(k) ? memoryStore.get(k)! : null),
    setItem: (k: string, v: string) => memoryStore.set(k, String(v)),
    removeItem: (k: string) => memoryStore.delete(k),
    clear: () => memoryStore.clear(),
    key: (idx: number) => Array.from(memoryStore.keys())[idx] || null,
    get length() {
      return memoryStore.size;
    },
  },
  configurable: true,
});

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
    },
    status(code: number) {
      result.statusCode = code;
      return res;
    },
    json(payload: any) {
      result.body = payload;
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
  console.log('\n=== Bengali Translation Quota, Queue & Reliability Test Suite ===\n');
  resetServerTranslationStateForTests();
  memoryStore.clear();

  // 1. Model configuration, max length validation & error classification
  console.log('1. Server Model, Length Validation & Error Classification');
  assert(
    ENGLISH_TRANSLATION_MODEL === 'gemini-3.1-flash-lite' &&
      ENGLISH_TRANSLATION_FALLBACK_MODEL === 'gemini-4-hydrogen',
    'Primary model is gemini-3.1-flash-lite (protecting gemini-4-hydrogen correction quota) with fallback',
  );

  const emptyResp = await translateEnglishToBengaliServer({ text: '   ', turnId: 'ai_1' });
  assert(
    emptyResp.ok === false && emptyResp.httpStatus === 400 && emptyResp.errorCode === 'INVALID_INPUT',
    'Rejects blank text cleanly with 400 INVALID_INPUT',
  );

  const tooLongText = 'a '.repeat(Math.ceil((MAX_TRANSLATION_TEXT_LENGTH + 50) / 2));
  const maxLenResp = await translateEnglishToBengaliServer({ text: tooLongText, turnId: 'ai_long' });
  assert(
    maxLenResp.ok === false && maxLenResp.httpStatus === 400 && maxLenResp.errorCode === 'INVALID_INPUT',
    `Enforces MAX_TRANSLATION_TEXT_LENGTH (${MAX_TRANSLATION_TEXT_LENGTH} chars)`,
  );

  const dailyErr = classifyTranslationError(
    new Error(
      '429 RESOURCE_EXHAUSTED: Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-4-hydrogen. Please retry in 23h13m21s. Check your plan and billing.',
    ),
  );
  assert(
    dailyErr.quotaScope === 'daily_quota' &&
      dailyErr.errorCode === 'QUOTA_EXHAUSTED_DAILY' &&
      dailyErr.retryable === false,
    'Correctly classifies free-tier 20/day exhaustion (23h reset) as permanent daily_quota (retryable=false)',
  );

  const rpmErr = classifyTranslationError({
    status: 429,
    message: '429 RESOURCE_EXHAUSTED: GenerateRequestsPerMinutePerProjectPerModel quota exceeded. Retry in 8s.',
    response: { headers: { 'retry-after': '12' } },
  });
  assert(
    rpmErr.quotaScope === 'rate_limit' &&
      rpmErr.errorCode === 'RATE_LIMITED' &&
      rpmErr.retryable === true &&
      rpmErr.retryAfterSeconds === 12,
    'Correctly classifies PerMinute 429 as temporary rate_limit respecting Retry-After=12s',
  );

  assert(
    parseRetryAfterSeconds('Please retry in 23h13m21.8s') === undefined &&
      parseRetryAfterSeconds('{"retryDelay":"14s"}') === 14,
    'Ignores multi-hour daily reset durations while parsing short RetryInfo delays cleanly',
  );

  assert(
    JSON.stringify(TRANSLATION_BACKOFF_SCHEDULE_MS) === '[2000,5000,10000,20000]' &&
      computeRetryDelayMs(0) === 2000 &&
      computeRetryDelayMs(1) === 5000 &&
      computeRetryDelayMs(2, 18) === 18000 &&
      computeRetryDelayMs(3) === 20000,
    'Exponential backoff schedule is [2s, 5s, 10s, 20s] and honors larger Retry-After values',
  );

  // 2. Serverless API Route /api/english-live/translate CORS & Auth
  console.log('\n2. API Endpoint (/api/english-live/translate) Guards');
  const optsAllowedRes = createMockRes();
  await translateHandler(
    { method: 'OPTIONS', headers: { origin: 'https://depend-sourcing-ltd.vercel.app' } },
    optsAllowedRes.res,
  );
  assert(
    optsAllowedRes.result.statusCode === 200 &&
      optsAllowedRes.result.headers['access-control-allow-origin'] ===
        'https://depend-sourcing-ltd.vercel.app',
    'OPTIONS reflects allowed Origin without wildcard *',
  );

  const optsBlockedRes = createMockRes();
  await translateHandler(
    { method: 'OPTIONS', headers: { origin: 'https://untrusted.example.com' } },
    optsBlockedRes.res,
  );
  assert(
    optsBlockedRes.result.statusCode === 200 &&
      !optsBlockedRes.result.headers['access-control-allow-origin'],
    'OPTIONS omits Access-Control-Allow-Origin for untrusted origins',
  );

  const getRes = createMockRes();
  await translateHandler({ method: 'GET', headers: {} }, getRes.res);
  assert(getRes.result.statusCode === 405, 'Rejects GET with 405 on serverless route');

  const unauthRes = createMockRes();
  await translateHandler(
    { method: 'POST', headers: {}, body: { text: 'Hello my friend!' } },
    unauthRes.res,
  );
  assert(unauthRes.result.statusCode === 401, 'Rejects missing identity with 401');

  // 3. Consecutive AI Responses, Long AI Response, Sequential Queue Order, Duplicate & Persistent Cache
  console.log('\n3. Sequential Queue, Long Reply, Duplicate Filtering & Persistent Cache');
  const origFetch = globalThis.fetch;
  let networkCalls = 0;
  let activeFetchCount = 0;
  let maxConcurrentFetch = 0;
  const observedOrder: string[] = [];

  (globalThis as any).fetch = async (_url: string, init: any) => {
    networkCalls++;
    activeFetchCount++;
    if (activeFetchCount > maxConcurrentFetch) maxConcurrentFetch = activeFetchCount;
    const payload = JSON.parse(init?.body || '{}');
    observedOrder.push(payload.turnId);
    await new Promise((r) => setTimeout(r, 15));
    activeFetchCount--;
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        ok: true,
        turnId: payload.turnId,
        originalText: payload.text,
        bengaliTranslation: `বাংলা:${payload.turnId}`,
      }),
    };
  };

  try {
    const tracker = new SessionTranslationTracker({
      backoffScheduleMs: [5, 10, 15, 20],
      interRequestDelayMs: 0,
      loadPersistentCache: false,
    });

    const longReply =
      'That sounds like an exciting project! Make sure you break down the goals into small daily steps, review your progress every Friday, and celebrate small milestones along the way.';

    const p1 = tracker.enqueueTranslation({
      turnId: 'ai_seq_1',
      text: 'First reply from Alex.',
      userId: 'u_test',
    });
    const p2 = tracker.enqueueTranslation({
      turnId: 'ai_seq_2',
      text: longReply,
      userId: 'u_test',
    });
    // Duplicate of turn 1 text under another turn
    const p3 = tracker.enqueueTranslation({
      turnId: 'ai_seq_3',
      text: '  first reply   from Alex. ',
      userId: 'u_test',
    });
    // Exact duplicate of same turnId + text
    const p4 = tracker.enqueueTranslation({
      turnId: 'ai_seq_1',
      text: 'First reply from Alex.',
      userId: 'u_test',
    });

    const [r1, r2, r3, r4] = await Promise.all([p1, p2, p3, p4]);
    const stats = tracker.getUsageCounters();
    assert(
      maxConcurrentFetch === 1 &&
        observedOrder.join(',') === 'ai_seq_1,ai_seq_2',
      'Smart queue enforces strict sequential execution (concurrency=1) in exact message order',
    );
    assert(
      r1.ok && r2.ok && r3.ok && r4.ok && networkCalls === 2 && stats.cachedCount >= 1 && stats.dedupedCount >= 1,
      'Translates consecutive + long replies while deduplicating & caching identical phrases (only 2 API calls for 4 requests)',
    );

    // Reload persistence cache test using localStorage
    const persistedTracker1 = new SessionTranslationTracker({
      backoffScheduleMs: [5, 10, 15, 20],
      interRequestDelayMs: 0,
      loadPersistentCache: true,
    });
    await persistedTracker1.enqueueTranslation({
      turnId: 'persist_1',
      text: 'Good morning friend!',
      userId: 'u_test',
    });
    const callsBeforeReload = networkCalls;
    const persistedTracker2 = new SessionTranslationTracker({
      backoffScheduleMs: [5, 10, 15, 20],
      interRequestDelayMs: 0,
      loadPersistentCache: true,
    });
    const cachedReloadRes = await persistedTracker2.enqueueTranslation({
      turnId: 'persist_2',
      text: 'good morning   friend!',
      userId: 'u_test',
    });
    assert(
      cachedReloadRes.ok === true &&
        cachedReloadRes.cached === true &&
        networkCalls === callsBeforeReload,
      'Persistent client cache resolves previously translated sentences across reloads with 0 API calls',
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  // 4. Temporary HTTP 429 + Retry-After + Network Failures + Daily Quota Circuit Break & Recovery
  console.log('\n4. HTTP 429 Backoff, Retry-After, Network Failure & Daily Quota Recovery');
  let scenarioCalls = 0;
  let mode: 'temp_429_then_ok' | 'network_err_always' | 'daily_quota_then_ok' = 'temp_429_then_ok';
  const statusesSeen: TurnTranslationState[] = [];

  (globalThis as any).fetch = async (_url: string, init: any) => {
    scenarioCalls++;
    const payload = JSON.parse(init?.body || '{}');

    if (mode === 'temp_429_then_ok') {
      if (scenarioCalls <= 2) {
        return {
          ok: false,
          status: 429,
          headers: new Headers({ 'retry-after': '1' }),
          json: async () => ({
            ok: false,
            errorCode: 'RATE_LIMITED',
            quotaScope: 'rate_limit',
            retryable: true,
            retryAfterSeconds: 1,
            error: 'Rate limited',
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          ok: true,
          turnId: payload.turnId,
          bengaliTranslation: 'সাময়িক বিরতির পর সফল অনুবাদ।',
        }),
      };
    }

    if (mode === 'network_err_always') {
      throw new TypeError('Failed to fetch');
    }

    // daily_quota_then_ok
    if (scenarioCalls === 1) {
      return {
        ok: false,
        status: 429,
        headers: new Headers(),
        json: async () => ({
          ok: false,
          errorCode: 'QUOTA_EXHAUSTED_DAILY',
          quotaScope: 'daily_quota',
          retryable: false,
          error: 'Translation quota exhausted for the configured API project.',
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        ok: true,
        turnId: payload.turnId,
        bengaliTranslation: `কোটা পুনরুদ্ধার সফল: ${payload.turnId}`,
      }),
    };
  };

  try {
    // 4a. Temporary HTTP 429 with Retry-After recovers cleanly
    const tRateLimit = new SessionTranslationTracker({
      backoffScheduleMs: [5, 10, 15, 20],
      interRequestDelayMs: 0,
      loadPersistentCache: false,
    });
    const res429 = await tRateLimit.enqueueTranslation({
      turnId: 'ai_429',
      text: 'Testing temporary rate limit recovery.',
      userId: 'u_test',
      onStatusChange: (_id, st) => statusesSeen.push(st),
    });
    assert(
      res429.ok === true &&
        scenarioCalls === 3 &&
        statusesSeen.some((s) => s.status === 'delayed') &&
        statusesSeen.some((s) => s.status === 'available'),
      'Temporary HTTP 429 emits delayed status, retries cleanly with Retry-After, and recovers on 3rd attempt',
    );

    // 4b. Temporary network failure stops after finite retries (1 initial + 4 backoff = 5 calls) & retains pending turn
    scenarioCalls = 0;
    mode = 'network_err_always';
    const tNetErr = new SessionTranslationTracker({
      backoffScheduleMs: [5, 5, 5, 5],
      interRequestDelayMs: 0,
      loadPersistentCache: false,
    });
    const resNet = await tNetErr.enqueueTranslation({
      turnId: 'ai_net_fail',
      text: 'Network interruption test sentence.',
      userId: 'u_test',
    });
    assert(
      resNet.ok === false &&
        resNet.error === 'Translation temporarily delayed' &&
        scenarioCalls === 5 &&
        tNetErr.getPendingRecoveryTurns().length === 1,
      'Network failure executes finite 4-retry backoff (never infinite) and preserves pending turn',
    );

    // 4c. Daily quota exhaustion HALTS auto-retries immediately (only 1 API call!), preserves pending queue, and recovers via retryAllPending()
    scenarioCalls = 0;
    mode = 'daily_quota_then_ok';
    const tQuota = new SessionTranslationTracker({
      backoffScheduleMs: [5, 10, 15, 20],
      interRequestDelayMs: 0,
      loadPersistentCache: false,
    });
    const qp1 = tQuota.enqueueTranslation({
      turnId: 'ai_q_1',
      text: 'First message hitting daily quota.',
      userId: 'u_test',
    });
    const qp2 = tQuota.enqueueTranslation({
      turnId: 'ai_q_2',
      text: 'Second message held in queue during exhaustion.',
      userId: 'u_test',
    });
    const [qr1, qr2] = await Promise.all([qp1, qp2]);
    assert(
      qr1.ok === false &&
        qr2.ok === false &&
        scenarioCalls === 1 &&
        tQuota.isQuotaExhausted() === true &&
        tQuota.getPendingRecoveryTurns().length === 2,
      'Daily quota exhaustion halts auto-retries after 1 call, skips calling 2nd queued turn, and preserves both pending items',
    );

    // Quota becomes available again -> manual Retry All recovers both preserved items
    await tQuota.retryAllPending({ userId: 'u_test' });
    const recoveryStats = tQuota.getUsageCounters();
    assert(
      tQuota.isQuotaExhausted() === false &&
        recoveryStats.successCount === 2 &&
        recoveryStats.pendingCount === 0 &&
        scenarioCalls === 3,
      'Recovery after quota becomes available completes all preserved pending translations sequentially',
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  // 5. Rapid In-Place Queue Update, Default OFF Preference & Strict Pipeline Isolation Audit
  console.log('\n5. Default OFF State, Preference Persistence & Strict Pipeline Separation');
  memoryStore.clear();
  assert(
    DEFAULT_ENGLISH_LIVE_PREFS.showBengaliTranslation === false,
    'Default Show Bengali Translation preference is strictly OFF (false)',
  );

  await saveEnglishLivePreferences('user_alpha', { showBengaliTranslation: true });
  const alphaReload = await loadEnglishLivePreferences('user_alpha');
  const betaReload = await loadEnglishLivePreferences('user_beta');
  assert(
    alphaReload.showBengaliTranslation === true && betaReload.showBengaliTranslation === false,
    'Reload restores per-user toggle cleanly without leaking across users',
  );

  const sessionRecord: EnglishLiveSessionRecord = {
    id: 'live_session_saved_1',
    userId: 'user_alpha',
    language: 'en',
    mode: 'free',
    practiceTopic: 'Daily Life',
    voiceName: 'Zephyr',
    startedAt: new Date(Date.now() - 40_000).toISOString(),
    endedAt: new Date().toISOString(),
    durationSeconds: 40,
    previewText: 'Hello friend',
    turns: [
      {
        id: 'ai_1',
        speaker: 'ai',
        text: 'Welcome back! How was your morning?',
        bengaliTranslation: 'আবার স্বাগতম! তোমার সকালটা কেমন কাটল?',
        timestamp: '10:00 AM',
        createdAtMs: Date.now() - 20_000,
      },
    ],
  };
  await saveEnglishLiveSession('user_alpha', sessionRecord);
  const loadedSessions = await loadEnglishLiveSessions('user_alpha');
  assert(
    loadedSessions.length === 1 && loadedSessions[0].turns[0].bengaliTranslation !== undefined,
    'History storage preserves Bengali translations on AI turns cleanly',
  );

  const metricsSnap = getTranslationUsageMetrics();
  assert(typeof metricsSnap.totalRequests === 'number' && typeof metricsSnap.cachedHits === 'number', 'Exposes server usage metrics counters');

  const livePrompt = buildEnglishFriendSystemInstruction({
    mode: 'free',
    practiceTopic: 'Daily Life',
  });
  const liveClientSrc = fs.readFileSync(path.resolve(process.cwd(), 'services/englishLiveClient.ts'), 'utf8');
  const viewSrc = fs.readFileSync(path.resolve(process.cwd(), 'views/EnglishAcademy/EnglishLiveFriendView.tsx'), 'utf8');

  assert(
    !livePrompt.toLowerCase().includes('bengali') &&
      !liveClientSrc.includes('/api/english-live/translate'),
    'Live AI voice pipeline never mentions Bengali and stays completely isolated',
  );
  assert(
    viewSrc.includes('scheduleAiTurnTranslation') &&
      viewSrc.includes('canCoalesceConsecutiveAi') &&
      viewSrc.includes('Translating...') &&
      viewSrc.includes('Translation temporarily delayed') &&
      viewSrc.includes('Translation quota exhausted') &&
      viewSrc.includes('Retry translation'),
    'UI uses debounced completed-speech coalescing and displays all required translation states',
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('Unhandled test error:', err);
  process.exit(1);
});
