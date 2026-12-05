import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ENGLISH_LIVE_MODEL,
  ENGLISH_LIVE_VOICES,
  buildEnglishFriendSystemInstruction,
  isValidEnglishLiveVoice,
  normalizeEnglishLiveLanguage,
  normalizeEnglishLiveMode,
} from '../services/englishLiveConfig.js';
import {
  attachEnglishLiveWebSocketServer,
  getEnglishLiveCapabilities,
  mintEnglishLiveEphemeralToken,
  validateLiveSessionParams,
} from '../services/englishLiveServerService.js';
import {
  classifyGeminiError,
  sanitizeGeminiDiagnosticText,
} from '../services/englishLiveTokenService.js';
import { handleEnglishLiveToken as tokenHandler } from '../api/english-live/[action].js';
import { issueSignedSessionToken, verifyBearerToken } from '../services/liveAiAuthService.js';
import { UserRole } from '../types.js';
import {
  EnglishLiveSessionClient,
  base64ToPcm16Float32,
  bytesToBase64,
  computeRms,
  downsampleFloat32,
  float32ToPcm16Bytes,
} from '../services/englishLiveClient.js';
import {
  buildResumeSummary,
  clearEnglishLiveHistory,
  deleteEnglishLiveSession,
  loadEnglishLiveSessions,
  resolveEnglishLiveUserId,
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

// Isolated in-memory localStorage mock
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
  console.log('\n=== English AI Live Friend Test Suite ===\n');

  // 1. Config & English-only policy
  console.log('1. Config, English-Only Enforcement & Persona Instructions');
  assert(ENGLISH_LIVE_MODEL === 'gemini-3.8-live', 'Uses official gemini-3.8-live model');
  assert(normalizeEnglishLiveLanguage(undefined) === 'en', 'Defaults missing language to English');
  assert(normalizeEnglishLiveLanguage('en') === 'en', 'Accepts "en" language code');
  assert(normalizeEnglishLiveLanguage('english') === 'en', 'Normalizes "english" to "en"');
  assert(normalizeEnglishLiveLanguage('bn') === null, 'Rejects Bengali ("bn") in v1');
  assert(normalizeEnglishLiveLanguage('es') === null, 'Rejects Spanish ("es") in v1');
  assert(normalizeEnglishLiveLanguage('zh') === null, 'Rejects Chinese ("zh") in v1');
  assert(normalizeEnglishLiveLanguage('sr') === null, 'Rejects Serbian ("sr") in v1');
  assert(isValidEnglishLiveVoice('Zephyr'), 'Accepts Zephyr voice');
  assert(isValidEnglishLiveVoice('Fenrir'), 'Accepts Fenrir voice');
  assert(!isValidEnglishLiveVoice('UnknownVoice'), 'Rejects invalid voice');
  assert(ENGLISH_LIVE_VOICES.length === 5, 'Exposes 5 valid Gemini Live voices');
  assert(normalizeEnglishLiveMode('practice') === 'practice', 'Normalizes practice mode');
  assert(normalizeEnglishLiveMode('other') === 'free', 'Defaults unknown mode to free');

  const freePrompt = buildEnglishFriendSystemInstruction({ mode: 'free', userName: 'Mehedi' });
  assert(
    freePrompt.includes('Speak and respond ONLY in natural, clear English') &&
      freePrompt.includes('MODE: Free Conversation') &&
      freePrompt.includes('CONVERSATION FLOW & NATURAL SUPPORT') &&
      freePrompt.includes('NEVER verbally correct') &&
      freePrompt.includes('Mehedi'),
    'Builds friendly English-only free conversation instruction keeping corrections strictly visual',
  );

  const practicePrompt = buildEnglishFriendSystemInstruction({
    mode: 'practice',
    practiceTopic: 'Business & Office',
    resumeSummary: 'Topic: Business & Office. Recent turns -> User: Good morning',
  });
  assert(
    practicePrompt.includes('MODE: English Practice (Focus topic: Business & Office)') &&
      practicePrompt.includes('PREVIOUS CONVERSATION CONTEXT'),
    'Builds focused English Practice instruction with resume summary',
  );

  // 2. Server Validation & Capabilities
  console.log('\n2. Server Validation, Security & Vercel Token Endpoint');
  const caps = getEnglishLiveCapabilities();
  assert(caps.model === 'gemini-3.8-live', 'Capabilities expose gemini-3.8-live');
  assert(
    caps.supportedLanguages.length === 1 && caps.supportedLanguages[0] === 'en',
    'Capabilities restrict supportedLanguages strictly to ["en"]',
  );
  assert(caps.speedSupported === false, 'Does not fake speech speed support');

  const badLang = validateLiveSessionParams({ language: 'bn', voiceName: 'Zephyr' });
  assert(badLang.ok === false && badLang.errorCode === 'UNSUPPORTED_LANGUAGE', 'Rejects non-English request');

  const badVoice = validateLiveSessionParams({ language: 'en', voiceName: 'FakeRobot' });
  assert(badVoice.ok === false && badVoice.errorCode === 'INVALID_VOICE', 'Rejects unknown voice name');

  // Test token API handler
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  // OPTIONS allowed origin
  {
    const { res, result } = createMockRes();
    await tokenHandler(
      { method: 'OPTIONS', headers: { origin: 'https://depend-sourcing-ltd.vercel.app' } },
      res,
    );
    assert(result.statusCode === 200 && result.ended, 'OPTIONS returns 200 for allowed origin');
    assert(
      result.headers['access-control-allow-origin'] === 'https://depend-sourcing-ltd.vercel.app',
      'Sets exact origin CORS header without wildcard',
    );
  }

  // OPTIONS disallowed origin
  {
    const { res, result } = createMockRes();
    await tokenHandler({ method: 'OPTIONS', headers: { origin: 'https://untrusted.example.com' } }, res);
    assert(!result.headers['access-control-allow-origin'], 'Omits CORS ACAO header for untrusted origin');
  }

  // GET capabilities
  {
    const { res, result } = createMockRes();
    await tokenHandler({ method: 'GET', headers: {} }, res);
    assert(result.statusCode === 200 && result.body?.ok === true && result.body?.configured === false, 'GET reports configured=false when API key missing');
  }

  // PUT method not allowed
  {
    const { res, result } = createMockRes();
    await tokenHandler({ method: 'PUT', headers: {} }, res);
    assert(result.statusCode === 405, 'Rejects unsupported HTTP method with 405');
  }

  // POST missing user auth
  {
    const { res, result } = createMockRes();
    await tokenHandler({ method: 'POST', headers: {}, body: { language: 'en' } }, res);
    assert(result.statusCode === 401 && result.body?.errorCode === 'AUTH_ERROR', 'Rejects unauthenticated POST with 401');
  }

  // POST invalid bearer format
  {
    const { res, result } = createMockRes();
    await tokenHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer invalid-token' },
        body: { language: 'en', userId: 'staff_1' },
      },
      res,
    );
    assert(result.statusCode === 401 && result.body?.errorCode === 'AUTH_ERROR', 'Rejects malformed bearer token with 401');
  }

  const adminToken = issueSignedSessionToken({
    userId: 'user_mehedi',
    userName: 'Mehedi',
    role: UserRole.ADMIN,
  }).token;

  // POST spoofed x-user-id without signed Bearer token -> 401 AUTH_ERROR
  {
    const { res, result } = createMockRes();
    await tokenHandler(
      {
        method: 'POST',
        headers: { 'x-user-id': 'staff_mehedi' },
        body: { language: 'en', mode: 'free', voiceName: 'Zephyr', userId: 'staff_mehedi' },
      },
      res,
    );
    assert(result.statusCode === 401 && result.body?.errorCode === 'AUTH_ERROR', 'Rejects spoofed x-user-id without cryptographic Bearer token');
  }

  // POST authenticated Admin missing server GEMINI_API_KEY
  {
    const { res, result } = createMockRes();
    await tokenHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { language: 'en', mode: 'free', voiceName: 'Zephyr' },
      },
      res,
    );
    assert(result.statusCode === 503 && result.body?.errorCode === 'API_KEY_MISSING', 'Returns 503 API_KEY_MISSING cleanly when server secret missing for authorized Admin');
  }

  const directMissing = await mintEnglishLiveEphemeralToken({ userId: 'staff_1', language: 'en' });
  assert(directMissing.ok === false && directMissing.httpStatus === 503, 'mintEnglishLiveEphemeralToken reports 503 cleanly');

  // 3. WebSocket Bridge Server Handshake & Error Handling
  console.log('\n3. Express HTTP + WebSocket Bridge (/api/english-live/ws)');
  const testServer = http.createServer((_req, res) => {
    res.statusCode = 200;
    res.end('ok');
  });
  const wss = attachEnglishLiveWebSocketServer(testServer);

  await new Promise<void>((resolve) => testServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = testServer.address() as any;
  const baseWsUrl = `ws://127.0.0.1:${addr.port}/api/english-live/ws`;

  // Authorized Admin + Missing API key -> structured error event
  const wsMissingKeyMsg: any = await new Promise((resolve) => {
    const client = new WebSocket(`${baseWsUrl}?token=${encodeURIComponent(adminToken)}&language=en&voice=Zephyr`);
    client.on('message', (data) => {
      try {
        resolve(JSON.parse(data.toString()));
      } catch {
        resolve(null);
      }
    });
    client.on('error', () => resolve(null));
  });
  assert(
    wsMissingKeyMsg?.type === 'error' && wsMissingKeyMsg?.errorCode === 'API_KEY_MISSING',
    'WS bridge returns structured API_KEY_MISSING frame when GEMINI_API_KEY is unset for authorized caller',
  );

  // Missing token / spoofed uid -> 1008 AUTH_ERROR
  process.env.GEMINI_API_KEY = 'AIzaTestPlaceholderKeyForAuthCheckOnly12345';
  const wsNoAuthMsg: any = await new Promise((resolve) => {
    const client = new WebSocket(`${baseWsUrl}?uid=staff_1&language=en`);
    client.on('message', (data) => {
      try {
        resolve(JSON.parse(data.toString()));
      } catch {
        resolve(null);
      }
    });
    client.on('error', () => resolve(null));
  });
  assert(
    wsNoAuthMsg?.type === 'error' && wsNoAuthMsg?.errorCode === 'AUTH_ERROR',
    'WS bridge rejects unauthenticated or spoofed uid with AUTH_ERROR',
  );

  if (prevKey === undefined) {
    delete process.env.GEMINI_API_KEY;
  } else {
    process.env.GEMINI_API_KEY = prevKey;
  }
  await new Promise<void>((resolve) => wss.close(() => testServer.close(() => resolve())));

  // 4. Client Bundle Security & Audio DSP / Barge-in Interruption
  console.log('\n4. Client Audio DSP, PCM Conversion, Interruption & Bundle Isolation');
  const clientCode = fs.readFileSync(path.resolve('services/englishLiveClient.ts'), 'utf8');
  const viewCode = fs.readFileSync(
    path.resolve('views/EnglishAcademy/EnglishLiveFriendView.tsx'),
    'utf8',
  );
  assert(!clientCode.includes('@google/genai'), 'Client audio transport does not import @google/genai');
  assert(!clientCode.includes('GEMINI_API_KEY'), 'Client audio transport never references GEMINI_API_KEY');
  assert(!viewCode.includes('@google/genai'), 'UI component does not import @google/genai');
  assert(!viewCode.includes('GEMINI_API_KEY'), 'UI component never references or renders GEMINI_API_KEY');

  const input48k = new Float32Array(480);
  for (let i = 0; i < input48k.length; i++) {
    input48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
  }
  const downsampled16k = downsampleFloat32(input48k, 48000, 16000);
  assert(downsampled16k.length === 160, 'Downsamples 48kHz (480 samples) to exact 16kHz (160 samples)');

  const downsampledFrom441 = downsampleFloat32(new Float32Array(441), 44100, 16000);
  assert(downsampledFrom441.length === 160, 'Downsamples 44.1kHz (441 samples) to 16kHz (160 samples)');

  const pcmBytes = float32ToPcm16Bytes(downsampled16k);
  assert(pcmBytes.byteLength === 320, 'Converts 160 Float32 samples into 320 Int16 LE bytes');
  const b64 = bytesToBase64(pcmBytes);
  const decoded = base64ToPcm16Float32(b64);
  let maxErr = 0;
  for (let i = 0; i < decoded.length; i++) {
    maxErr = Math.max(maxErr, Math.abs(decoded[i] - downsampled16k[i]));
  }
  assert(decoded.length === 160 && maxErr < 0.001, 'PCM16 base64 roundtrip preserves audio samples cleanly');

  const silentRms = computeRms(new Float32Array(64));
  const waveRms = computeRms(downsampled16k);
  assert(silentRms === 0 && waveRms > 0.25 && waveRms < 0.45, 'computeRms distinguishes silence from voice signal');

  // Test instant barge-in audio interruption
  let stoppedSources = 0;
  let aiSpeakingReported: boolean = true;
  const client = new EnglishLiveSessionClient({
    onStateChange: () => {},
    onUserSpeakingChange: () => {},
    onAiSpeakingChange: (speaking) => {
      aiSpeakingReported = speaking;
    },
    onInputTranscript: () => {},
    onOutputTranscript: () => {},
    onInterrupted: () => {},
    onError: () => {},
  });
  const mockSrc = {
    onended: () => {},
    stop: () => {
      stoppedSources++;
    },
    disconnect: () => {},
  };
  (client as any).activeSources.add(mockSrc);
  (client as any).nextStartTime = 42.5;
  client.interruptPlayback();
  assert(
    stoppedSources === 1 &&
      (client as any).activeSources.size === 0 &&
      (client as any).nextStartTime === 0 &&
      !aiSpeakingReported,
    'interruptPlayback stops active AI audio sources immediately and resets queue time',
  );

  // 5. History & Per-User Isolation
  console.log('\n5. Transcript History Persistence & Per-User Isolation');
  const idAlice = await resolveEnglishLiveUserId({ currentUser: 'Alice', staffId: 'S-101' });
  const idBob = await resolveEnglishLiveUserId({ currentUser: 'Bob', staffId: 'S-202' });
  assert(idAlice.userId !== idBob.userId, 'Assigns distinct isolated storage IDs per user');

  const aliceSession: EnglishLiveSessionRecord & { rawAudioBuffer?: string } = {
    id: 'sess_alice_1',
    userId: idAlice.userId,
    userName: 'Alice',
    language: 'en',
    mode: 'practice',
    practiceTopic: 'Business & Office',
    voiceName: 'Zephyr',
    startedAt: '2026-11-23T10:00:00.000Z',
    endedAt: '2026-11-23T10:02:15.000Z',
    durationSeconds: 135,
    turns: [
      { id: 't1', speaker: 'ai', text: 'Hi Alice! Ready to practice office English?', timestamp: '10:00', createdAtMs: 1 },
      { id: 't2', speaker: 'user', text: 'Yes, let us talk about buyer meetings.', timestamp: '10:01', createdAtMs: 2 },
    ],
    previewText: 'Yes, let us talk about buyer meetings.',
    rawAudioBuffer: 'SHOULD_BE_STRIPPED',
  };

  await saveEnglishLiveSession(idAlice.userId, aliceSession);
  const aliceLoaded = await loadEnglishLiveSessions(idAlice.userId);
  const bobLoaded = await loadEnglishLiveSessions(idBob.userId);
  assert(aliceLoaded.length === 1 && aliceLoaded[0].id === 'sess_alice_1', 'Alice reads her own saved transcript');
  assert(!('rawAudioBuffer' in aliceLoaded[0]), 'Strips any raw audio fields before persisting history');
  assert(bobLoaded.length === 0, 'Bob cannot read Alice saved transcripts');

  let crossSaveBlocked = false;
  try {
    await saveEnglishLiveSession(idBob.userId, aliceSession);
  } catch {
    crossSaveBlocked = true;
  }
  assert(crossSaveBlocked, 'Blocks cross-user save mutation');

  const summary = buildResumeSummary(aliceLoaded[0]);
  assert(
    summary.includes('Business & Office') && summary.includes('buyer meetings') && summary.length <= 880,
    'Generates concise resume context summary from previous turns',
  );

  await deleteEnglishLiveSession(idAlice.userId, 'sess_alice_1');
  assert((await loadEnglishLiveSessions(idAlice.userId)).length === 0, 'Deletes individual saved session');

  await saveEnglishLiveSession(idAlice.userId, aliceSession);
  await clearEnglishLiveHistory(idAlice.userId);
  assert((await loadEnglishLiveSessions(idAlice.userId)).length === 0, 'Clears all user history cleanly');

  // 6. Vercel Ephemeral Token Diagnostics, Fallback, Secret Redaction & E2E Transport
  console.log('\n6. Ephemeral Token Diagnostics, Model Fallback, Redaction & Client WS Flow');
  const redacted = sanitizeGeminiDiagnosticText(
    'Failed for AIzaSyDummySecretKey1234567890abcd on auth_tokens/tok_secret_999?access_token=tok_secret_999',
  );
  assert(
    !redacted.includes('AIzaSyDummySecretKey') &&
      !redacted.includes('tok_secret_999') &&
      redacted.includes('[REDACTED_API_KEY]') &&
      redacted.includes('auth_tokens/[REDACTED]') &&
      redacted.includes('access_token=[REDACTED]'),
    'Redacts API keys and ephemeral tokens from diagnostic strings',
  );

  const c403 = classifyGeminiError(
    { status: 403, message: 'API_KEY_INVALID AIzaSyDummySecretKey1234567890abcd' },
    'gemini-3.8-live',
  );
  assert(
    c403.httpStatus === 403 && c403.errorCode === 'AUTH_ERROR' && !c403.diagnosticDetail.includes('AIzaSy'),
    'Classifies 403 API_KEY_INVALID safely without leaking key',
  );

  const c429 = classifyGeminiError({ status: 429, message: 'RESOURCE_EXHAUSTED quota' }, 'gemini-3.8-live');
  assert(c429.httpStatus === 429 && c429.errorCode === 'QUOTA_EXHAUSTED', 'Classifies 429 RESOURCE_EXHAUSTED cleanly');

  const c404 = classifyGeminiError({ status: 404, message: 'Model is not found' }, 'gemini-3.8-live');
  assert(c404.httpStatus === 404 && c404.errorCode === 'MODEL_NOT_FOUND', 'Classifies 404 MODEL_NOT_FOUND cleanly');

  // Cross-lambda HMAC consistency when derived from server secret (without shared globalThis buffer)
  const prevSecret = process.env.LIVE_AI_SESSION_SECRET;
  delete process.env.LIVE_AI_SESSION_SECRET;
  process.env.GEMINI_API_KEY = 'AIzaTestCrossLambdaSeedKey1234567890';
  const gSecret = globalThis as unknown as { __dependLiveAiSessionSecret?: Buffer };
  delete gSecret.__dependLiveAiSessionSecret;
  const issuedCrossLambda = issueSignedSessionToken({
    userId: 'user_mehedi',
    userName: 'Mehedi',
    role: UserRole.ADMIN,
  }).token;
  delete gSecret.__dependLiveAiSessionSecret; // simulate fresh Vercel lambda instance
  const verifiedCrossLambda = await verifyBearerToken(issuedCrossLambda);
  assert(
    verifiedCrossLambda.ok === true &&
      verifiedCrossLambda.userId === 'user_mehedi' &&
      verifiedCrossLambda.role === UserRole.ADMIN,
    'Verifies signed session tokens deterministically across separate Vercel lambdas',
  );

  // Mock upstream Gemini auth_tokens endpoint to test all 5 voices, 3 modes, string body, and fallbacks
  const origFetch = globalThis.fetch;
  const upstreamCalls: Array<{ url: string; body: any }> = [];
  let upstreamBehavior: 'ok' | 'fallback-model' | 'fallback-extended' | 'auth-error' = 'ok';

  globalThis.fetch = (async (input: any, init?: any) => {
    const urlStr = typeof input === 'string' ? input : input?.url || '';
    if (urlStr.includes('/auth_tokens')) {
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      upstreamCalls.push({ url: urlStr, body: parsedBody });
      const requestedModel = String(parsedBody?.bidiGenerateContentSetup?.model || '');

      if (upstreamBehavior === 'auth-error') {
        return new Response(
          JSON.stringify({
            error: {
              code: 403,
              status: 'PERMISSION_DENIED',
              message: 'API key not valid. Key: AIzaSyLeakedTestKeyValue1234567890',
            },
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (upstreamBehavior === 'fallback-model' && requestedModel.includes('gemini-3.8-live')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 404,
              status: 'NOT_FOUND',
              message: `models/${ENGLISH_LIVE_MODEL} is not found for api version v1alpha`,
            },
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (
        upstreamBehavior === 'fallback-extended' &&
        parsedBody?.bidiGenerateContentSetup?.realtimeInputConfig
      ) {
        return new Response(
          JSON.stringify({
            error: {
              code: 400,
              status: 'INVALID_ARGUMENT',
              message: 'Unknown name "realtimeInputConfig" at bidiGenerateContentSetup',
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({ name: 'auth_tokens/ephemeral_test_tok_123' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (urlStr.includes('firebaseio.com')) {
      return new Response('null', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected fetch URL in test: ${urlStr}`);
  }) as typeof fetch;

  // Test all 5 voices and all 3 modes through Vercel tokenHandler with raw JSON string body
  const modesToTest = ['free', 'practice', 'teacher'] as const;
  for (let i = 0; i < ENGLISH_LIVE_VOICES.length; i++) {
    const voice = ENGLISH_LIVE_VOICES[i];
    const mode = modesToTest[i % modesToTest.length];
    const { res, result } = createMockRes();
    await tokenHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${issuedCrossLambda}` },
        body: JSON.stringify({
          language: 'en',
          mode,
          practiceTopic: 'Business & Office',
          voiceName: voice.id,
        }),
      },
      res,
    );
    assert(
      result.statusCode === 200 &&
        result.body?.ok === true &&
        result.body?.voiceName === voice.id &&
        result.body?.mode === mode &&
        typeof result.body?.wsUrl === 'string' &&
        result.body.wsUrl.includes('BidiGenerateContentConstrained?access_token=') &&
        result.body?.setupPayload?.setup?.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName === voice.id,
      `Mints valid ephemeral token & setupPayload for voice=${voice.id}, mode=${mode}`,
    );
  }

  // Test primary model 404 -> fallback model
  upstreamCalls.length = 0;
  upstreamBehavior = 'fallback-model';
  {
    const { res, result } = createMockRes();
    await tokenHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${issuedCrossLambda}` },
        body: { language: 'en', mode: 'teacher', voiceName: 'Kore' },
      },
      res,
    );
    assert(
      result.statusCode === 200 &&
        result.body?.ok === true &&
        result.body?.model === 'gemini-2.5-flash-native-audio-preview-12-2025' &&
        upstreamCalls.length === 2,
      'Automatically falls back from gemini-3.8-live to gemini-2.5-flash-native-audio-preview-12-2025 on 404',
    );
  }

  // Test 400 unsupported constraint field -> retries without extended live config
  upstreamCalls.length = 0;
  upstreamBehavior = 'fallback-extended';
  {
    const { res, result } = createMockRes();
    await tokenHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${issuedCrossLambda}` },
        body: { language: 'en', mode: 'free', voiceName: 'Puck' },
      },
      res,
    );
    assert(
      result.statusCode === 200 &&
        result.body?.ok === true &&
        !result.body?.setupPayload?.setup?.realtimeInputConfig &&
        upstreamCalls.length === 2,
      'Retries cleanly without optional realtimeInputConfig if upstream rejects constraint field with 400',
    );
  }

  // Test upstream 403 -> exposes safe diagnosticDetail without API key leak
  upstreamCalls.length = 0;
  upstreamBehavior = 'auth-error';
  {
    const { res, result } = createMockRes();
    await tokenHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${issuedCrossLambda}` },
        body: { language: 'en', mode: 'free', voiceName: 'Zephyr' },
      },
      res,
    );
    assert(
      result.statusCode === 403 &&
        result.body?.errorCode === 'AUTH_ERROR' &&
        typeof result.body?.diagnosticDetail === 'string' &&
        result.body.diagnosticDetail.includes('[REDACTED_API_KEY]') &&
        !result.body.diagnosticDetail.includes('AIzaSyLeakedTestKeyValue'),
      'Surfaces classified AUTH_ERROR and redacted diagnosticDetail on upstream 403',
    );
  }

  // E2E Ephemeral Token -> Client Constrained WS flow (mock BidiGenerateContentConstrained server)
  upstreamBehavior = 'ok';
  const mockLiveServer = http.createServer((_req, res) => {
    res.statusCode = 200;
    res.end('ok');
  });
  const mockLiveWss = new WebSocketServer({ server: mockLiveServer });
  let receivedSetupVoice = '';
  let receivedGreetingText = '';
  let receivedPcmFrameMime = '';

  mockLiveWss.on('connection', (socket) => {
    socket.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString());
      if (parsed.setup) {
        receivedSetupVoice =
          parsed.setup?.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName || '';
        socket.send(JSON.stringify({ setupComplete: {} }));
      } else if (parsed.clientContent?.turns?.[0]?.parts?.[0]?.text) {
        receivedGreetingText = parsed.clientContent.turns[0].parts[0].text;
        socket.send(
          JSON.stringify({
            serverContent: {
              outputTranscription: { text: 'Hello! Welcome to your English lesson.', finished: true },
              turnComplete: true,
            },
          }),
        );
      } else if (parsed.realtimeInput?.audio?.mimeType) {
        receivedPcmFrameMime = parsed.realtimeInput.audio.mimeType;
      }
    });
  });

  await new Promise<void>((resolve) => mockLiveServer.listen(0, '127.0.0.1', () => resolve()));
  const mockWsPort = (mockLiveServer.address() as any).port;

  // Point fetch(/api/english-live/token) to real handler with rewritten local wsUrl, and provide WebSocket global
  const prevGlobalWs = (globalThis as any).WebSocket;
  (globalThis as any).WebSocket = WebSocket;
  globalThis.fetch = (async (input: any, init?: any) => {
    const urlStr = typeof input === 'string' ? input : input?.url || '';
    if (urlStr === '/api/english-live/token') {
      const { res, result } = createMockRes();
      await tokenHandler(
        {
          method: 'POST',
          headers: init?.headers || {},
          body: init?.body || '{}',
        },
        res,
      );
      if (result.body?.ok && result.body?.wsUrl) {
        // Redirect constrained WS connect to local mock WS while preserving token & setupPayload
        result.body.wsUrl = `ws://127.0.0.1:${mockWsPort}/BidiGenerateContentConstrained?access_token=tok`;
      }
      return new Response(JSON.stringify(result.body), {
        status: result.statusCode,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.includes('/auth_tokens')) {
      return new Response(JSON.stringify({ name: 'auth_tokens/e2e_test_tok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.includes('firebaseio.com')) {
      return new Response('null', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected URL: ${urlStr}`);
  }) as typeof fetch;

  let clientConnected = false;
  let receivedAiTranscript = '';
  const e2eClient = new EnglishLiveSessionClient({
    onStateChange: (state) => {
      if (state === 'CONNECTED') clientConnected = true;
    },
    onUserSpeakingChange: () => {},
    onAiSpeakingChange: () => {},
    onInputTranscript: () => {},
    onOutputTranscript: (text) => {
      receivedAiTranscript = text;
    },
    onInterrupted: () => {},
    onError: () => {},
  });

  await (e2eClient as any).openSocketWithFallback({
    userId: 'user_mehedi',
    userName: 'Mehedi',
    idToken: issuedCrossLambda,
    mode: 'teacher',
    practiceTopic: 'Grammar',
    voiceName: 'Kore',
    preferredTransport: 'ephemeral-token',
  });
  (e2eClient as any).sendAudioFrame(bytesToBase64(new Uint8Array(64)));
  await new Promise((r) => setTimeout(r, 80));
  await e2eClient.disconnect();

  assert(
    clientConnected &&
      receivedSetupVoice === 'Kore' &&
      receivedGreetingText.length > 0 &&
      receivedAiTranscript.includes('English lesson') &&
      receivedPcmFrameMime === 'audio/pcm;rate=16000',
    'Completes full ephemeral token -> Constrained Live WS -> greeting -> 16kHz PCM -> transcript flow',
  );

  // Test non-JSON HTTP 500 error propagation in connectViaEphemeralToken (no generic fallback hiding crash text)
  globalThis.fetch = (async () =>
    new Response('FUNCTION_INVOCATION_FAILED: Cannot find module constants.js', {
      status: 500,
      headers: { 'Content-Type': 'text/plain' },
    })) as typeof fetch;
  let captured500Code = '';
  let captured500Msg = '';
  const errClient = new EnglishLiveSessionClient({
    onStateChange: () => {},
    onUserSpeakingChange: () => {},
    onAiSpeakingChange: () => {},
    onInputTranscript: () => {},
    onOutputTranscript: () => {},
    onInterrupted: () => {},
    onError: (code, msg) => {
      captured500Code = code;
      captured500Msg = msg;
    },
  });
  let rejected500 = false;
  try {
    await (errClient as any).openSocketWithFallback({
      userId: 'user_mehedi',
      idToken: issuedCrossLambda,
      mode: 'free',
      practiceTopic: 'Daily English',
      voiceName: 'Zephyr',
      preferredTransport: 'ephemeral-token',
    });
  } catch {
    rejected500 = true;
  }
  assert(
    rejected500 &&
      captured500Code === 'TOKEN_MINT_FAILED' &&
      captured500Msg.includes('FUNCTION_INVOCATION_FAILED'),
    'Preserves non-JSON HTTP 500 diagnostic snippet cleanly in client error handler',
  );

  // Restore globals & env
  globalThis.fetch = origFetch;
  if (prevGlobalWs === undefined) {
    delete (globalThis as any).WebSocket;
  } else {
    (globalThis as any).WebSocket = prevGlobalWs;
  }
  if (prevSecret === undefined) delete process.env.LIVE_AI_SESSION_SECRET;
  else process.env.LIVE_AI_SESSION_SECRET = prevSecret;
  if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = prevKey;
  await new Promise<void>((resolve) => mockLiveWss.close(() => mockLiveServer.close(() => resolve())));

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Test runner fatal error:', err);
  process.exit(1);
});
