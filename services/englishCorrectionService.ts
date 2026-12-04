import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  isAnalyzableSentence,
  normalizeForComparison,
  type EnglishMistakeCategory,
  type EnglishMistakeItem,
  type EnglishSentenceCorrection,
} from './englishCorrectionTypes.js';

export const ENGLISH_CORRECTION_MODEL = 'gemini-4-hydrogen' as const;

export interface AnalyzeSpokenEnglishRequest {
  sentence: string;
  sentenceId?: string;
  context?: string;
}

export interface AnalyzeSpokenEnglishSuccess {
  ok: true;
  skipped?: boolean;
  result: EnglishSentenceCorrection;
}

export interface AnalyzeSpokenEnglishError {
  ok: false;
  httpStatus: number;
  errorCode:
    | 'API_KEY_MISSING'
    | 'INVALID_INPUT'
    | 'QUOTA_EXHAUSTED'
    | 'AUTH_ERROR'
    | 'SERVICE_UNAVAILABLE'
    | 'CORRECTION_FAILED';
  error: string;
}

export type AnalyzeSpokenEnglishResponse =
  | AnalyzeSpokenEnglishSuccess
  | AnalyzeSpokenEnglishError;

const VALID_MISTAKE_TYPES = new Set<EnglishMistakeCategory>([
  'grammar',
  'tense',
  'article',
  'preposition',
  'word_choice',
  'spelling',
  'sentence_structure',
]);

function getServerGeminiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

function isTransientUnavailable(err: any): boolean {
  const lower = String(err?.message || err || '').toLowerCase();
  return lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand');
}

function classifyCorrectionError(err: any): {
  httpStatus: number;
  errorCode: 'QUOTA_EXHAUSTED' | 'AUTH_ERROR' | 'SERVICE_UNAVAILABLE' | 'CORRECTION_FAILED';
  message: string;
} {
  const raw = String(err?.message || err || 'English analysis request failed');
  const lower = raw.toLowerCase();

  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      httpStatus: 429,
      errorCode: 'QUOTA_EXHAUSTED',
      message: 'English correction service is temporarily busy. Please try again shortly.',
    };
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    return {
      httpStatus: 503,
      errorCode: 'SERVICE_UNAVAILABLE',
      message: 'English correction service is temporarily experiencing high demand. Please retry shortly.',
    };
  }
  if (lower.includes('permission_denied') || lower.includes('api_key_invalid') || lower.includes('401') || lower.includes('403')) {
    return {
      httpStatus: 403,
      errorCode: 'AUTH_ERROR',
      message: 'Server Gemini credentials were rejected.',
    };
  }
  return {
    httpStatus: 500,
    errorCode: 'CORRECTION_FAILED',
    message: raw.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]'),
  };
}

export function normalizeCorrectionPayload(
  originalSentence: string,
  sentenceId: string,
  raw: any,
): EnglishSentenceCorrection {
  const isLowConfidenceAsr = Boolean(raw?.isLowConfidenceAsr);
  const corrected = String(raw?.correctedSentence || originalSentence).trim() || originalSentence;

  const rawMistakes = Array.isArray(raw?.mistakes) ? raw.mistakes : [];
  const mistakes: EnglishMistakeItem[] = rawMistakes
    .filter(
      (m: any) =>
        m &&
        typeof m.incorrectPart === 'string' &&
        typeof m.correction === 'string' &&
        m.incorrectPart.trim() !== m.correction.trim(),
    )
    .slice(0, 6)
    .map((m: any) => {
      const rawType = String(m.type || 'grammar') as EnglishMistakeCategory;
      return {
        type: VALID_MISTAKE_TYPES.has(rawType) ? rawType : 'grammar',
        label: String(m.label || 'Grammar improvement').trim().slice(0, 60),
        incorrectPart: String(m.incorrectPart).trim().slice(0, 120),
        correction: String(m.correction).trim().slice(0, 120),
      };
    });

  // Never treat capitalization/punctuation-only ASR differences as grammar mistakes
  const wordingActuallyChanged =
    normalizeForComparison(corrected) !== normalizeForComparison(originalSentence);

  // If low-confidence ASR artifact/cut-off, do not falsely mark user wrong
  const hasMistake =
    !isLowConfidenceAsr &&
    Boolean(raw?.hasMistake) &&
    wordingActuallyChanged &&
    mistakes.length > 0;

  const naturalRaw = typeof raw?.naturalExpression === 'string' ? raw.naturalExpression.trim() : '';
  const naturalExpression =
    naturalRaw && normalizeForComparison(naturalRaw) !== normalizeForComparison(corrected)
      ? naturalRaw.slice(0, 260)
      : undefined;

  return {
    sentenceId,
    originalSentence,
    hasMistake,
    isLowConfidenceAsr,
    asrNote: isLowConfidenceAsr
      ? String(
          raw?.asrNote ||
            'This speech transcript looks incomplete or possibly misheard by the microphone.',
        )
          .trim()
          .slice(0, 180)
      : undefined,
    correctedSentence: hasMistake ? corrected : originalSentence,
    mistakes: hasMistake ? mistakes : [],
    explanation: hasMistake
      ? String(raw?.explanation || '').trim().slice(0, 280)
      : '',
    naturalExpression: hasMistake ? naturalExpression : undefined,
  };
}

export async function analyzeSpokenEnglishSentenceServer(
  input: AnalyzeSpokenEnglishRequest,
): Promise<AnalyzeSpokenEnglishResponse> {
  const sentence = String(input.sentence || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
  const sentenceId =
    String(input.sentenceId || `sent_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) ||
    `sent_${Date.now()}`;

  if (!sentence) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_INPUT',
      error: 'A spoken English sentence is required for analysis.',
    };
  }

  // Skip tiny fragments / fillers safely without wasting model calls or emitting false errors
  if (!isAnalyzableSentence(sentence)) {
    return {
      ok: true,
      skipped: true,
      result: {
        sentenceId,
        originalSentence: sentence,
        hasMistake: false,
        isLowConfidenceAsr: false,
        correctedSentence: sentence,
        mistakes: [],
        explanation: '',
      },
    };
  }

  const apiKey = getServerGeminiKey();
  if (!apiKey) {
    return {
      ok: false,
      httpStatus: 503,
      errorCode: 'API_KEY_MISSING',
      error: 'Gemini API key is not configured on the server.',
    };
  }

  const cleanContext = String(input.context || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 300);

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const requestPayload = {
      model: ENGLISH_CORRECTION_MODEL,
      contents: cleanContext
        ? `Previous context: "${cleanContext}"\nSpoken English transcript to analyze:\n"${sentence}"`
        : `Spoken English transcript to analyze:\n"${sentence}"`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction: `You are a precise spoken-English proofreader analyzing automatic speech-to-text (ASR) transcripts.
Your job is ONLY to analyze the single spoken English sentence and return structured JSON.

STRICT ACCURACY RULES:
1. Preserve the speaker's exact intended meaning. Do NOT rewrite correct casual English just to sound formal.
2. NEVER flag missing capitalization, missing periods, contractions ("I'm", "gonna", "wanna"), or normal conversational phrasing as mistakes.
3. Mark hasMistake = true ONLY when there is a real grammar, verb tense, subject-verb agreement, article ("a/an/the"), preposition, word-choice, spelling, or sentence-structure error.
4. Distinguish genuine mistakes from optional style upgrades: put optional native phrasing ONLY in naturalExpression, and NEVER set hasMistake = true solely for style.
5. Speech-recognition (ASR) safety: if the transcript looks garbled, nonsensical due to homophone misrecognition (e.g. disconnected unrelated words), or cut off mid-thought so intent is unclear, set isLowConfidenceAsr = true, hasMistake = false, and explain gently in asrNote ("Possibly misheard by speech recognition").
6. Keep explanation concise (1-2 clear, friendly sentences). Keep each mistake item tight and accurate (e.g., label: "Incorrect verb tense", incorrectPart: "am go", correction: "went").`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            hasMistake: {
              type: Type.BOOLEAN,
              description: 'True only if there is an actual grammar, tense, article, preposition, spelling, vocabulary, or sentence structure mistake.',
            },
            isLowConfidenceAsr: {
              type: Type.BOOLEAN,
              description: 'True if the text looks like an ASR mishearing or incomplete cut-off speech fragment rather than a real learner mistake.',
            },
            asrNote: {
              type: Type.STRING,
              description: 'Short note when isLowConfidenceAsr is true.',
            },
            correctedSentence: {
              type: Type.STRING,
              description: 'The corrected English sentence preserving original meaning. Must match original if hasMistake is false.',
            },
            mistakes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  type: {
                    type: Type.STRING,
                    description: 'One of: grammar, tense, article, preposition, word_choice, spelling, sentence_structure',
                  },
                  label: {
                    type: Type.STRING,
                    description: 'Short label like "Incorrect verb tense" or "Missing article".',
                  },
                  incorrectPart: {
                    type: Type.STRING,
                    description: 'Exact incorrect span from the original sentence.',
                  },
                  correction: {
                    type: Type.STRING,
                    description: 'Corrected replacement phrase.',
                  },
                },
                required: ['type', 'label', 'incorrectPart', 'correction'],
              },
            },
            explanation: {
              type: Type.STRING,
              description: 'Brief, encouraging 1-2 sentence explanation of the grammar rule.',
            },
            naturalExpression: {
              type: Type.STRING,
              description: 'Optional even more natural everyday phrasing when genuinely helpful.',
            },
          },
          required: ['hasMistake', 'isLowConfidenceAsr', 'correctedSentence', 'mistakes', 'explanation'],
        },
      },
    };

    let response: any;
    let lastErr: any;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await ai.models.generateContent(requestPayload);
        lastErr = null;
        break;
      } catch (err: any) {
        lastErr = err;
        if (attempt === 0 && isTransientUnavailable(err)) {
          await new Promise((r) => setTimeout(r, 650));
          continue;
        }
        throw err;
      }
    }
    if (lastErr) throw lastErr;

    const parsed = JSON.parse((response.text ?? '{}').trim());
    return {
      ok: true,
      result: normalizeCorrectionPayload(sentence, sentenceId, parsed),
    };
  } catch (err: any) {
    const classified = classifyCorrectionError(err);
    return {
      ok: false,
      httpStatus: classified.httpStatus,
      errorCode: classified.errorCode,
      error: classified.message,
    };
  }
}
