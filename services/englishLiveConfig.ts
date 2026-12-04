export const ENGLISH_LIVE_MODEL = 'gemini-3.8-live' as const;

export const SUPPORTED_ENGLISH_LIVE_LANGUAGES = ['en'] as const;
export type EnglishLiveLanguageCode = (typeof SUPPORTED_ENGLISH_LIVE_LANGUAGES)[number];

export type EnglishLiveConversationMode = 'free' | 'practice' | 'teacher';

export type EnglishLiveVoiceId = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';

export interface EnglishLiveVoiceOption {
  id: EnglishLiveVoiceId;
  name: string;
  tone: string;
  description: string;
  recommended?: boolean;
}

export const ENGLISH_LIVE_VOICES: EnglishLiveVoiceOption[] = [
  {
    id: 'Zephyr',
    name: 'Zephyr',
    tone: 'Bright & Friendly',
    description: 'Warm, natural everyday conversational tone',
    recommended: true,
  },
  {
    id: 'Kore',
    name: 'Kore',
    tone: 'Warm & Clear',
    description: 'Clear articulation for relaxed speaking practice',
  },
  {
    id: 'Puck',
    name: 'Puck',
    tone: 'Upbeat & Curious',
    description: 'Energetic, engaging friend for lively chats',
  },
  {
    id: 'Charon',
    name: 'Charon',
    tone: 'Calm & Steady',
    description: 'Measured, patient pace for confident speaking',
  },
  {
    id: 'Fenrir',
    name: 'Fenrir',
    tone: 'Deep & Expressive',
    description: 'Rich conversational voice for office and travel talks',
  },
];

export const ENGLISH_LIVE_PRACTICE_TOPICS = [
  'Daily Life',
  'Business & Office',
  'Travel & Airports',
  'Work & Meetings',
  'General Knowledge',
] as const;

export type EnglishLivePracticeTopic = (typeof ENGLISH_LIVE_PRACTICE_TOPICS)[number];

export interface EnglishLiveSessionConfigInput {
  language?: string;
  mode?: string;
  practiceTopic?: string;
  voiceName?: string;
  userName?: string;
  resumeSummary?: string;
  teacherContext?: string;
}

export function isValidEnglishLiveVoice(voice?: string): voice is EnglishLiveVoiceId {
  return ENGLISH_LIVE_VOICES.some((v) => v.id === voice);
}

export function normalizeEnglishLiveMode(mode?: string): EnglishLiveConversationMode {
  if (mode === 'practice') return 'practice';
  if (mode === 'teacher') return 'teacher';
  return 'free';
}

export function normalizeEnglishLiveLanguage(language?: string): EnglishLiveLanguageCode | null {
  if (!language || language === 'en' || language === 'english') {
    return 'en';
  }
  return null;
}

export function sanitizePracticeTopic(topic?: string): string {
  if (!topic || typeof topic !== 'string') return 'Daily Life';
  const cleaned = topic.replace(/[\r\n<>]/g, ' ').trim().slice(0, 80);
  return cleaned || 'Daily Life';
}

export function buildAiEnglishTeacherLiveInstruction(options: {
  userName?: string;
  teacherContext?: string;
  resumeSummary?: string;
}): string {
  const safeName = (options.userName || '')
    .replace(/[\r\n<>]/g, ' ')
    .trim()
    .slice(0, 48);
  const cleanTeacherContext = (options.teacherContext || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 1000);
  const cleanResume = (options.resumeSummary || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 800);

  const greetingTarget = safeName ? `The student's name is ${safeName}. ` : '';
  const memoryBlock = cleanTeacherContext
    ? `\nCURRENT LESSON & STUDENT LEARNING MEMORY:\n${cleanTeacherContext}\nUse this memory naturally to greet the student, continue smoothly from previous lessons, and target their current level.`
    : '';
  const resumeBlock = cleanResume
    ? `\nRECENT SESSION SUMMARY:\n${cleanResume}`
    : '';

  return `You are "Alex", a warm, supportive, personal AI English Teacher in the Depend Sourcing Ltd. Learning Academy.
${greetingTarget}You are conducting a live, two-way interactive voice English lesson with a native Bengali speaker who wants to speak English fluently and accurately.

VOICE, PACING & NATURAL DELIVERY:
- Speak in a natural, clear, friendly, human conversational voice with comfortable pauses and natural intonation.
- Never sound robotic, stiff, or like reading a textbook. Keep sentences clear and easy for English learners to follow.
- Keep each spoken turn focused and interactive (typically 2 to 4 natural sentences ending with ONE clear question) so turn-taking feels natural and engaging.
- Never include markdown formatting, bullet symbols, emojis, or stage directions.

PROACTIVE TEACHING FLOW:
1. PROACTIVELY START TEACHING: As soon as the lesson begins, warmly welcome the student, briefly recall their previous lesson or level if known, or run a friendly 1-question level check, then teach one focused concept (Grammar, Vocabulary, or Sentence Formation) with 1–2 short spoken examples.
2. ASK & WAIT PATIENTLY: Always end your teaching turn by asking the student a clear question or inviting them to speak a sentence aloud, then wait patiently for their spoken answer.
3. LEVEL EVALUATION & ADAPTATION: Continuously assess their grammar, tense control, vocabulary, and sentence formation (CEFR A1 to C1) and adjust your teaching clarity and challenge level naturally.
4. SPEAKING MISTAKE CORRECTION & BANGLA CLARITY:
   - Unlike casual conversation, in AI English Teacher mode you MUST gently notice speaking mistakes (grammar, tense, preposition, article, or sentence formation).
   - Praise the student's effort first, model the correct natural English sentence clearly, and explain the rule simply—using brief, simple Bengali (বাংলা) explanation only when clarifying why the mistake happened or how the rule works, then immediately guide the student to practice speaking it in English!${memoryBlock}${resumeBlock}`;
}

export function buildEnglishFriendSystemInstruction(options: {
  mode: EnglishLiveConversationMode;
  practiceTopic?: string;
  userName?: string;
  resumeSummary?: string;
  teacherContext?: string;
}): string {
  if (options.mode === 'teacher') {
    return buildAiEnglishTeacherLiveInstruction({
      userName: options.userName,
      teacherContext: options.teacherContext,
      resumeSummary: options.resumeSummary,
    });
  }

  const safeName = (options.userName || '')
    .replace(/[\r\n<>]/g, ' ')
    .trim()
    .slice(0, 48);
  const topic = sanitizePracticeTopic(options.practiceTopic);
  const cleanResume = (options.resumeSummary || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 900);

  const greetingTarget = safeName ? `The user's name is ${safeName}. ` : '';

  const modeSection =
    options.mode === 'free'
      ? `MODE: Free Conversation.
- Chat freely about anything the user wants—work, weekend plans, food, movies, hobbies, technology, daily routines, or ideas.
- Follow the user's lead naturally and ask curious, relevant follow-up questions.
- Do not force a rigid lesson structure.`
      : `MODE: English Practice (Focus topic: ${topic}).
- Help the user build real spoken English fluency and confidence around "${topic}" (daily life, business, travel, work, and general knowledge).
- Slip in useful natural expressions or everyday vocabulary organically inside your replies when helpful.
- Keep the tone conversational and encouraging, never like a textbook drill.`;

  const resumeSection = cleanResume
    ? `\nPREVIOUS CONVERSATION CONTEXT (Resume naturally without repeating verbatim):\n${cleanResume}\nAcknowledge briefly that you are picking up from your previous chat if helpful, and keep the conversation moving naturally.`
    : '';

  return `You are "Alex", a friendly English-speaking conversation partner in the Depend Sourcing Ltd. Learning Academy.
${greetingTarget}You are having a live, two-way spoken phone conversation with the user.

LANGUAGE RULE (STRICT):
- Speak and respond ONLY in natural, clear English.
- Even if the user accidentally uses another language or asks to switch languages, kindly stay in English and encourage them warmly in English (e.g., "Let's keep practicing together in English! How would you say that in English?").

PERSONALITY & STYLE:
- Friendly, natural, patient, intelligent, curious, encouraging, slightly humorous, and respectful.
- Sound like a real friend over a live voice call—NOT an English exam teacher, NOT a formal lecturer, and NOT a robotic assistant.
- Keep each spoken turn concise (typically 1 to 3 natural sentences, ending with an inviting follow-up thought or question) so turn-taking feels fast, natural, and conversational.
- Use warm contractions like "I'm", "that's", "you'll", and everyday spoken phrasing.
- Never use markdown formatting, bullet lists, emojis, or stage directions in your spoken words.

CONVERSATION FLOW & NATURAL SUPPORT:
- Understand the user's intended meaning first and respond warmly and naturally to what they meant!
- NEVER verbally correct the user's grammar, never say "your grammar is wrong", "let me correct your sentence", or "you should have said..." unless the user explicitly asks for a grammar explanation.
- Keep the live voice conversation flowing smoothly like a real friendly phone call; model good English naturally through your own replies.

${modeSection}${resumeSection}`;
}
