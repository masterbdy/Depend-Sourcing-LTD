import fs from 'node:fs';
import path from 'node:path';
import {
  isAnalyzableSentence,
  normalizeForComparison,
  splitTranscriptIntoSentences,
} from '../services/englishCorrectionTypes.js';
import {
  ENGLISH_CORRECTION_MODEL,
  analyzeSpokenEnglishSentenceServer,
  normalizeCorrectionPayload,
} from '../services/englishCorrectionService.js';
import { SessionCorrectionTracker } from '../services/englishCorrectionClient.js';
import { handleEnglishLiveCorrect as correctHandler } from '../api/english-live/[action].js';
import { issueSignedSessionToken } from '../services/liveAiAuthService.js';
import { UserRole } from '../types.js';
import { buildEnglishFriendSystemInstruction } from '../services/englishLiveConfig.js';
import {
  loadEnglishLiveSessions,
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
  console.log('\n=== Real-Time Spoken English Correction Test Suite ===\n');

  // 1. Sentence segmentation & fragment filtering
  console.log('1. Sentence Segmentation & Fragment Filtering');
  assert(!isAnalyzableSentence('um'), 'Skips filler word "um"');
  assert(!isAnalyzableSentence('okay'), 'Skips short acknowledgment "okay"');
  assert(!isAnalyzableSentence('go to'), 'Skips 2-word fragment "go to"');
  assert(!isAnalyzableSentence('yesterday I went to'), 'Skips incomplete trailing preposition fragment');
  assert(
    isAnalyzableSentence('I am go to office yesterday.'),
    'Accepts full spoken sentence with grammar mistake',
  );
  assert(
    isAnalyzableSentence('I went to the office yesterday.'),
    'Accepts full correct English sentence',
  );

  const sentences = splitTranscriptIntoSentences(
    'I am go to office yesterday. How are you doing today?',
  );
  assert(
    sentences.length === 2 &&
      sentences[0] === 'I am go to office yesterday.' &&
      sentences[1] === 'How are you doing today?',
    'Splits multi-sentence turns into individual sentences',
  );

  // 2. Accuracy & ASR Normalization Guards
  console.log('\n2. Accuracy Guards, Mistake Highlighting & ASR Confidence Handling');
  assert(ENGLISH_CORRECTION_MODEL === 'gemini-4-hydrogen', 'Uses official gemini-4-hydrogen text model');
  assert(
    normalizeForComparison('yesterday i went to the office') ===
      normalizeForComparison('Yesterday, I went to the office.'),
    'Normalizes capitalization and punctuation differences accurately',
  );

  const falsePunctuation = normalizeCorrectionPayload(
    'yesterday i went to the office',
    's1',
    {
      hasMistake: true,
      isLowConfidenceAsr: false,
      correctedSentence: 'Yesterday, I went to the office.',
      mistakes: [{ type: 'grammar', label: 'Capitalization', incorrectPart: 'i', correction: 'I' }],
      explanation: 'Capitalize I.',
    },
  );
  assert(
    falsePunctuation.hasMistake === false && falsePunctuation.mistakes.length === 0,
    'Rejects punctuation/casing-only ASR differences so correct speech is never falsely flagged',
  );

  const genuineMistake = normalizeCorrectionPayload(
    'I am go to office yesterday.',
    's2',
    {
      hasMistake: true,
      isLowConfidenceAsr: false,
      correctedSentence: 'I went to the office yesterday.',
      mistakes: [
        { type: 'tense', label: 'Incorrect verb tense', incorrectPart: 'am go', correction: 'went' },
        { type: 'article', label: 'Missing article', incorrectPart: 'office', correction: 'the office' },
      ],
      explanation: '"Yesterday" indicates past time, so use "went."',
      naturalExpression: 'I went to work yesterday.',
    },
  );
  assert(
    genuineMistake.hasMistake === true &&
      genuineMistake.originalSentence === 'I am go to office yesterday.' &&
      genuineMistake.correctedSentence === 'I went to the office yesterday.' &&
      genuineMistake.mistakes.length === 2 &&
      genuineMistake.explanation.includes('Yesterday') &&
      genuineMistake.naturalExpression === 'I went to work yesterday.',
    'Formats genuine grammar correction with original, corrected, mistakes, explanation & natural expression',
  );

  const lowConfidenceAsr = normalizeCorrectionPayload(
    'purple elephant Tuesday desk market',
    's3',
    {
      hasMistake: true,
      isLowConfidenceAsr: true,
      asrNote: 'Possibly misheard by speech recognition.',
      correctedSentence: 'I went to the office market on Tuesday.',
      mistakes: [{ type: 'grammar', label: 'Structure', incorrectPart: 'purple elephant', correction: 'I went' }],
      explanation: 'Unclear.',
    },
  );
  assert(
    lowConfidenceAsr.isLowConfidenceAsr === true &&
      lowConfidenceAsr.hasMistake === false &&
      Boolean(lowConfidenceAsr.asrNote),
    'Labels low-confidence ASR transcripts as possibly misheard instead of definite grammar mistakes',
  );

  // 3. API Route Security, Validation & Skip Handling
  console.log('\n3. /api/english-live/correct Route Security & Error Handling');
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  {
    const { res, result } = createMockRes();
    await correctHandler(
      { method: 'OPTIONS', headers: { origin: 'https://depend-sourcing-ltd.vercel.app' } },
      res,
    );
    assert(
      result.statusCode === 200 &&
        result.headers['access-control-allow-origin'] === 'https://depend-sourcing-ltd.vercel.app',
      'OPTIONS sets exact origin CORS header without wildcard',
    );
  }

  {
    const { res, result } = createMockRes();
    await correctHandler({ method: 'GET', headers: {} }, res);
    assert(result.statusCode === 405, 'Rejects non-POST method with 405');
  }

  {
    const { res, result } = createMockRes();
    await correctHandler({ method: 'POST', headers: {}, body: { sentence: 'I am go home.' } }, res);
    assert(result.statusCode === 401 && result.body?.errorCode === 'AUTH_ERROR', 'Rejects missing user identity with 401');
  }

  {
    const { res, result } = createMockRes();
    await correctHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer invalid-tok' },
        body: { userId: 'staff_1', sentence: 'I am go home.' },
      },
      res,
    );
    assert(result.statusCode === 401 && result.body?.errorCode === 'AUTH_ERROR', 'Rejects invalid bearer token with 401');
  }

  const adminToken = issueSignedSessionToken({
    userId: 'user_mehedi',
    userName: 'Mehedi',
    role: UserRole.ADMIN,
  }).token;

  {
    const { res, result } = createMockRes();
    await correctHandler(
      {
        method: 'POST',
        headers: { 'x-user-id': 'staff_1' },
        body: { userId: 'staff_1', sentence: 'uh okay' },
      },
      res,
    );
    assert(
      result.statusCode === 401 && result.body?.errorCode === 'AUTH_ERROR',
      'Rejects unverified x-user-id header without Bearer token with 401 AUTH_ERROR',
    );
  }

  {
    const { res, result } = createMockRes();
    await correctHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { sentence: 'uh okay' },
      },
      res,
    );
    assert(
      result.statusCode === 200 && result.body?.skipped === true && result.body?.result?.hasMistake === false,
      'Skips incomplete/filler speech fragments cleanly without error for authorized Admin caller',
    );
  }

  {
    const missingKey = await analyzeSpokenEnglishSentenceServer({
      sentence: 'I am go to office yesterday.',
      sentenceId: 's_test',
    });
    assert(
      missingKey.ok === false && missingKey.httpStatus === 503 && missingKey.errorCode === 'API_KEY_MISSING',
      'Returns 503 API_KEY_MISSING cleanly when server GEMINI_API_KEY is unset',
    );
  }

  if (prevKey !== undefined) {
    process.env.GEMINI_API_KEY = prevKey;
  }

  // 4. Absolute Separation Between Pipeline A (Live AI) and Pipeline B (Correction)
  console.log('\n4. Absolute Pipeline A / Pipeline B Separation & Security');
  const livePrompt = buildEnglishFriendSystemInstruction({ mode: 'free', userName: 'Mehedi' });
  assert(
    livePrompt.includes('NEVER verbally correct the user\'s grammar'),
    'Live AI system instruction forbids verbal grammar correction responses',
  );

  const liveClientSrc = fs.readFileSync(path.resolve('services/englishLiveClient.ts'), 'utf8');
  const corrClientSrc = fs.readFileSync(path.resolve('services/englishCorrectionClient.ts'), 'utf8');
  const corrCardSrc = fs.readFileSync(path.resolve('views/EnglishAcademy/EnglishCorrectionCard.tsx'), 'utf8');

  assert(
    !liveClientSrc.includes('englishCorrection') && !liveClientSrc.includes('/api/english-live/correct'),
    'Pipeline A (englishLiveClient) has zero coupling to Pipeline B correction service',
  );
  assert(
    !corrClientSrc.includes('@google/genai') &&
      !corrClientSrc.includes('GEMINI_API_KEY') &&
      !corrClientSrc.includes('WebSocket'),
    'Pipeline B client neither touches @google/genai, GEMINI_API_KEY, nor Live WebSockets',
  );
  assert(
    !corrCardSrc.includes('@google/genai') && !corrCardSrc.includes('GEMINI_API_KEY'),
    'EnglishCorrectionCard UI component contains zero SDK or secret references',
  );

  // Verify async tracker deduplication + abort behavior
  let fetchCount = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: any, init: any) => {
    fetchCount++;
    const body = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({
        ok: true,
        result: {
          sentenceId: body.sentenceId,
          originalSentence: body.sentence,
          hasMistake: true,
          isLowConfidenceAsr: false,
          correctedSentence: 'I went to the office yesterday.',
          mistakes: [{ type: 'tense', label: 'Incorrect verb tense', incorrectPart: 'am go', correction: 'went' }],
          explanation: 'Use past tense "went".',
        },
      }),
    } as any;
  }) as any;

  const tracker = new SessionCorrectionTracker();
  const collected: any[] = [];
  await tracker.analyzeTurnSentences('turn_1', 'I am go to office yesterday.', {
    userId: 'staff_1',
    onSentenceAnalyzed: (c) => collected.push(c),
  });
  await tracker.analyzeTurnSentences('turn_1', 'I am go to office yesterday.', {
    userId: 'staff_1',
    onSentenceAnalyzed: (c) => collected.push(c),
  });
  assert(
    fetchCount === 1 && collected.length === 1 && collected[0].correctedSentence === 'I went to the office yesterday.',
    'SessionCorrectionTracker analyzes asynchronously and deduplicates identical sentence runs',
  );

  const ac = new AbortController();
  ac.abort();
  const abortedCollected: any[] = [];
  await tracker.analyzeTurnSentences('turn_2', 'She go to school everyday.', {
    userId: 'staff_1',
    signal: ac.signal,
    onSentenceAnalyzed: (c) => abortedCollected.push(c),
  });
  assert(abortedCollected.length === 0, 'SessionCorrectionTracker respects AbortSignal cleanly on session end');

  globalThis.fetch = origFetch;

  // 5. History persistence with corrections
  console.log('\n5. Correction Persistence in Isolated User History');
  const record: EnglishLiveSessionRecord = {
    id: 'sess_corr_1',
    userId: 'staff_mehedi',
    language: 'en',
    mode: 'free',
    practiceTopic: 'Free Conversation',
    voiceName: 'Zephyr',
    startedAt: '2026-11-23T12:00:00.000Z',
    endedAt: '2026-11-23T12:02:00.000Z',
    durationSeconds: 120,
    turns: [
      {
        id: 'u1',
        speaker: 'user',
        text: 'I am go to office yesterday.',
        timestamp: '12:00',
        createdAtMs: 1000,
        corrections: [genuineMistake],
      },
      {
        id: 'a1',
        speaker: 'ai',
        text: 'Oh, you went to the office yesterday! What did you do there?',
        timestamp: '12:00',
        createdAtMs: 2000,
      },
    ],
    previewText: 'I am go to office yesterday.',
  };
  await saveEnglishLiveSession('staff_mehedi', record);
  const loaded = await loadEnglishLiveSessions('staff_mehedi');
  assert(
    loaded.length === 1 &&
      loaded[0].turns[0].corrections?.length === 1 &&
      loaded[0].turns[0].corrections[0].correctedSentence === 'I went to the office yesterday.',
    'Preserves attached corrections in user-isolated transcript history',
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Test runner error:', err);
  process.exit(1);
});
