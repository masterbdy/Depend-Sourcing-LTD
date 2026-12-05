import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { WebSocket } from 'ws';
import {
  STRUCTURED_ENGLISH_CURRICULUM,
  createInitialTeacherProgressState,
  getLessonById,
  mapScoreToCefrLevel,
  selectNextCurriculumLesson,
} from '../services/englishTeacherCurriculum.js';
import {
  appendSessionSummaryToState,
  loadTeacherProgressState,
  resetTeacherProgressState,
  saveTeacherProgressState,
} from '../services/englishTeacherHistoryService.js';
import {
  ENGLISH_LIVE_VOICES,
  buildEnglishFriendSystemInstruction,
  normalizeEnglishLiveMode,
} from '../services/englishLiveConfig.js';
import {
  attachEnglishLiveWebSocketServer,
  getEnglishLiveCapabilities,
  validateLiveSessionParams,
} from '../services/englishLiveServerService.js';
import {
  buildTeacherInitialGreetingPrompt,
  buildTeacherLiveContextSummary,
} from '../services/englishTeacherClient.js';
import { handleEnglishTeacherStep as stepHandler } from '../api/english-live/[action].js';
import { issueSignedSessionToken } from '../services/liveAiAuthService.js';
import { UserRole } from '../types.js';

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
  const res = {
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

async function runTests() {
  console.log('1. All 5 Gemini Live Voices + Teacher Mode Separation Tests');
  const expectedVoices = ['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir'];
  assert(
    ENGLISH_LIVE_VOICES.map((v) => v.id).join(',') === expectedVoices.join(','),
    'Reuses all 5 exact Gemini Live voices: Zephyr, Kore, Puck, Charon, Fenrir',
  );
  assert(
    getEnglishLiveCapabilities().modes.includes('teacher'),
    'Live capabilities expose teacher mode alongside free and practice',
  );

  const selectedVoicesObserved = new Set<string>();
  for (const voice of ENGLISH_LIVE_VOICES) {
    const validated = validateLiveSessionParams({
      language: 'en',
      mode: 'teacher',
      voiceName: voice.id,
      userName: 'Mehedi',
      teacherContext: 'Student CEFR Level: A2 | Active Structured Lesson: Past Simple',
    });
    assert(
      validated.ok === true &&
        validated.mode === 'teacher' &&
        validated.voiceName === voice.id &&
        validated.systemInstruction.includes('personal AI English Teacher') &&
        validated.systemInstruction.includes('Past Simple'),
      `AI English Teacher validates and configures Gemini Live voice "${voice.id}" (${voice.tone}) with isolated teacher instruction`,
    );
    if (validated.ok) {
      selectedVoicesObserved.add(validated.voiceName);
    }
  }
  assert(
    selectedVoicesObserved.size === 5,
    'Every one of the 5 selected voices produces a distinct voiceName in Gemini Live config',
  );

  // Also test WebSocket bridge validation for all 5 voices in mode=teacher
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const server = http.createServer((_req, res) => res.end('ok'));
  const wss = attachEnglishLiveWebSocketServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as any;

  const adminToken = issueSignedSessionToken({
    userId: 'user_mehedi',
    userName: 'Mehedi',
    role: UserRole.ADMIN,
  }).token;

  for (const voice of ENGLISH_LIVE_VOICES) {
    const msg: any = await new Promise((resolve) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${addr.port}/api/english-live/ws?token=${encodeURIComponent(adminToken)}&mode=teacher&voice=${voice.id}&language=en`,
      );
      ws.on('message', (data) => {
        try {
          resolve(JSON.parse(data.toString()));
        } catch {
          resolve(null);
        }
      });
      ws.on('error', () => resolve(null));
    });
    assert(
      msg?.errorCode === 'API_KEY_MISSING',
      `WS bridge handles /api/english-live/ws?mode=teacher&voice=${voice.id} cleanly for authorized Admin`,
    );
  }
  await new Promise<void>((resolve) => wss.close(() => server.close(() => resolve())));
  if (prevKey !== undefined) {
    process.env.GEMINI_API_KEY = prevKey;
  }

  console.log('\n2. Curriculum & CEFR Evaluation Tests');
  assert(STRUCTURED_ENGLISH_CURRICULUM.length >= 6, 'Curriculum includes multi-step structured lessons');
  assert(
    STRUCTURED_ENGLISH_CURRICULUM.some((l) => l.category === 'grammar') &&
      STRUCTURED_ENGLISH_CURRICULUM.some((l) => l.category === 'vocabulary') &&
      STRUCTURED_ENGLISH_CURRICULUM.some((l) => l.category === 'sentence_formation') &&
      STRUCTURED_ENGLISH_CURRICULUM.some((l) => l.category === 'diagnostic'),
    'Curriculum covers diagnostic, grammar, vocabulary, and sentence formation',
  );
  assert(mapScoreToCefrLevel(15) === 'A1', 'Score 15 maps to A1');
  assert(mapScoreToCefrLevel(35) === 'A2', 'Score 35 maps to A2');
  assert(mapScoreToCefrLevel(60) === 'B1', 'Score 60 maps to B1');
  assert(mapScoreToCefrLevel(80) === 'B2', 'Score 80 maps to B2');
  assert(mapScoreToCefrLevel(94) === 'C1', 'Score 94 maps to C1');

  const grammarNext = selectNextCurriculumLesson({
    evaluatedLevel: 'A1',
    completedLessonIds: [],
    focusArea: 'grammar',
  });
  assert(grammarNext.category === 'grammar', 'Grammar focus area selects a grammar lesson');

  console.log('\n3. Per-User Progress & Lesson Memory Persistence Tests');
  memoryStore.clear();
  const userA = 'staff_emp_teacher_a';
  const userB = 'staff_emp_teacher_b';

  const initA = createInitialTeacherProgressState(userA);
  const updatedA = appendSessionSummaryToState(
    {
      ...initA,
      evaluatedLevel: 'A2',
      levelScore: 44,
      levelEvaluated: true,
      weakAreas: ['Past Simple tense'],
      memorySummary: 'Completed A1 basics; working on Past Simple irregular verbs.',
    },
    {
      id: 'sum_1',
      lessonId: 'a1_grammar_present_simple',
      lessonTitle: 'Present Simple for Daily Habits',
      level: 'A2',
      category: 'grammar',
      scorePct: 85,
      turnsCount: 4,
      mistakesFixedCount: 1,
      summaryNote: 'Mastered regular verbs; review 3rd-person singular.',
      completedAt: new Date().toISOString(),
    },
    [],
  );

  await saveTeacherProgressState(userA, updatedA);
  const loadedA = await loadTeacherProgressState(userA);
  const loadedB = await loadTeacherProgressState(userB);

  assert(loadedA.evaluatedLevel === 'A2', 'User A evaluated level persists across reload');
  assert(loadedA.completedLessonIds.includes('a1_grammar_present_simple'), 'User A remembers completed lessons');
  assert(loadedA.memorySummary.includes('Past Simple'), 'User A remembers prior teacher memory summary');
  assert(loadedB.evaluatedLevel === 'A1' && loadedB.completedLessonIds.length === 0, 'User B state stays isolated from User A');

  const resetA = await resetTeacherProgressState(userA);
  assert(resetA.completedLessonIds.length === 0 && resetA.levelEvaluated === false, 'Reset clears user progress cleanly');

  console.log('\n4. Teacher Evaluation Step API Endpoint Guards');
  {
    const { res, result } = createMockRes();
    await stepHandler({ method: 'OPTIONS', headers: { origin: 'http://localhost:3000' } }, res);
    assert(result.statusCode === 200 && result.headers['access-control-allow-origin'] === 'http://localhost:3000', 'Step OPTIONS CORS passes');
  }
  {
    const { res, result } = createMockRes();
    await stepHandler({ method: 'GET', headers: {} }, res);
    assert(result.statusCode === 405, 'Step rejects GET with 405');
  }
  {
    const { res, result } = createMockRes();
    await stepHandler({ method: 'POST', headers: {}, body: { action: 'submit_answer' } }, res);
    assert(result.statusCode === 401 && result.body?.errorCode === 'AUTH_ERROR', 'Step rejects missing user identity with 401');
  }

  console.log('\n5. Exact UI Card Parity, Non-Regression & Zero Separate TTS Engine Checks');
  assert(normalizeEnglishLiveMode('free') === 'free', 'Free Conversation mode remains intact');
  assert(normalizeEnglishLiveMode('practice') === 'practice', 'English Practice mode remains intact');
  assert(normalizeEnglishLiveMode('teacher') === 'teacher', 'AI English Teacher mode normalizes cleanly');
  const freePrompt = buildEnglishFriendSystemInstruction({ mode: 'free', userName: 'Rahim' });
  const practicePrompt = buildEnglishFriendSystemInstruction({
    mode: 'practice',
    practiceTopic: 'Business & Office',
  });
  assert(freePrompt.includes('Free Conversation') && freePrompt.includes('NEVER verbally correct'), 'Free Conversation system instruction preserved unchanged');
  assert(practicePrompt.includes('English Practice') && practicePrompt.includes('NEVER verbally correct'), 'English Practice system instruction preserved unchanged');

  const liveFriendSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'views/EnglishAcademy/EnglishLiveFriendView.tsx'),
    'utf8',
  );
  const convStart = liveFriendSrc.indexOf('Conversation Mode');
  const convEnd = liveFriendSrc.indexOf('Practice Topic Selector');
  const setupSection = liveFriendSrc.slice(convStart, convEnd > convStart ? convEnd : undefined);

  const idxFree = setupSection.indexOf('Free Conversation');
  const idxPractice = setupSection.indexOf('English Practice');
  const idxTeacher = setupSection.indexOf('AI English Teacher');
  assert(idxFree > 0 && idxPractice > idxFree && idxTeacher > idxPractice, '3 Conversation Mode cards appear in exact order inside Conversation Mode grid');
  assert(setupSection.includes('GraduationCap'), 'AI English Teacher card uses GraduationCap icon');
  assert(
    setupSection.includes(
      'Your personal AI teacher. Learn English step by step with interactive lessons, speaking practice, and real-time corrections.',
    ),
    'AI English Teacher card has the exact requested description',
  );

  const freeStart = setupSection.indexOf("setMode('free')");
  const freeCardBlock = setupSection.slice(freeStart, setupSection.indexOf('</button>', freeStart));
  const teacherStart = setupSection.indexOf("setMode('teacher')");
  const teacherCardBlock = setupSection.slice(teacherStart, setupSection.indexOf('</button>', teacherStart));
  assert(
    Boolean(freeCardBlock) &&
      Boolean(teacherCardBlock) &&
      teacherCardBlock.includes('p-3.5 rounded-2xl border text-left transition-all disabled:opacity-60') &&
      teacherCardBlock.includes('border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 dark:border-indigo-500') &&
      teacherCardBlock.includes('border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600') &&
      teacherCardBlock.includes('text-sm font-black text-slate-900 dark:text-white') &&
      teacherCardBlock.includes('text-xs text-slate-600 dark:text-slate-400') &&
      teacherCardBlock.includes('w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0'),
    'AI English Teacher card matches Free Conversation card classes, dimensions, rounded corners, and selected state',
  );

  // Verify live greeting & context helpers plus unified voice selector binding
  const sampleLesson = STRUCTURED_ENGLISH_CURRICULUM[0];
  const sampleContext = buildTeacherLiveContextSummary(initA, sampleLesson);
  const sampleGreeting = buildTeacherInitialGreetingPrompt(initA, sampleLesson);
  assert(
    sampleContext.includes(sampleLesson.title) && sampleGreeting.includes(sampleLesson.promptQuestionEn),
    'Teacher live context summary and proactive greeting helpers include active lesson prompt',
  );
  assert(
    liveFriendSrc.includes('Friend Voice (Gemini Live Natural Voices)') &&
      liveFriendSrc.includes('mode === \'teacher\'') &&
      liveFriendSrc.includes('voiceName,'),
    'AI English Teacher reuses the exact Friend Voice selector and passes selected voiceName to Gemini Live client',
  );

  // Confirm ZERO separate TTS / synthetic speech engine exists in teacher files
  const teacherFiles = [
    'services/englishTeacherClient.ts',
    'services/englishTeacherService.ts',
    'services/englishTeacherHistoryService.ts',
    'services/englishTeacherCurriculum.ts',
    'views/EnglishAcademy/AiEnglishTeacherPanel.tsx',
    'views/EnglishAcademy/EnglishLiveFriendView.tsx',
  ];
  for (const rel of teacherFiles) {
    const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert(!src.includes('speechSynthesis'), `${rel} does not use browser speechSynthesis`);
    assert(!src.includes('flash-lite-tts'), `${rel} does not introduce a separate TTS model`);
    if (rel !== 'services/englishTeacherService.ts') {
      assert(!src.includes('@google/genai'), `${rel} does not import @google/genai`);
      assert(!src.includes('GEMINI_API_KEY'), `${rel} does not reference GEMINI_API_KEY`);
    }
  }
  assert(!fs.existsSync(path.resolve(process.cwd(), 'api/english-teacher/speak.ts')), 'Separate TTS endpoint file removed');
  assert(getLessonById('non_existent').id === STRUCTURED_ENGLISH_CURRICULUM[0].id, 'getLessonById fallback safe');

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
