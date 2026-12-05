import crypto from 'node:crypto';
import { GoogleGenAI, Modality } from '@google/genai';
import {
  buildEnglishFriendSystemInstruction,
  ENGLISH_LIVE_MODEL,
  ENGLISH_LIVE_VOICES,
  isValidEnglishLiveVoice,
  normalizeEnglishLiveLanguage,
  normalizeEnglishLiveMode,
  sanitizePracticeTopic,
  type EnglishLiveConversationMode,
  type EnglishLiveVoiceId,
} from './englishLiveConfig.js';

export interface MintTokenRequest {
  language?: string;
  mode?: string;
  practiceTopic?: string;
  voiceName?: string;
  userId?: string;
  userName?: string;
  resumeSummary?: string;
  teacherContext?: string;
}

export interface MintTokenSuccess {
  ok: true;
  authToken: string;
  wsUrl: string;
  model: string;
  voiceName: EnglishLiveVoiceId;
  mode: EnglishLiveConversationMode;
  practiceTopic: string;
  language: 'en';
  speedSupported: false;
  expiresAt: string;
  newSessionExpiresAt: string;
  setupPayload: Record<string, any>;
}

export interface MintTokenError {
  ok: false;
  httpStatus: number;
  errorCode:
    | 'API_KEY_MISSING'
    | 'UNSUPPORTED_LANGUAGE'
    | 'INVALID_VOICE'
    | 'QUOTA_EXHAUSTED'
    | 'AUTH_ERROR'
    | 'MODEL_NOT_FOUND'
    | 'TOKEN_MINT_FAILED';
  error: string;
  diagnosticDetail?: string;
  upstreamStatus?: number;
}

export type MintTokenResult = MintTokenSuccess | MintTokenError;

export const DEFAULT_ENGLISH_LIVE_VOICE: EnglishLiveVoiceId = 'Zephyr';

const FALLBACK_LIVE_MODELS = [
  'gemini-2.5-flash-native-audio-preview-12-2025',
  'gemini-2.5-flash-native-audio-preview-09-2025',
] as const;

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function getServerGeminiKey(): string {
  const raw =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    '';
  return stripWrappingQuotes(raw);
}

export function sanitizeGeminiDiagnosticText(input: unknown): string {
  return String(input || '')
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_API_KEY]')
    .replace(/auth_tokens\/[A-Za-z0-9._-]+/g, 'auth_tokens/[REDACTED]')
    .replace(/access_token=[^&\s"']+/g, 'access_token=[REDACTED]')
    .slice(0, 700);
}

export function getEnglishLiveCapabilities() {
  return {
    ok: true,
    model: ENGLISH_LIVE_MODEL,
    configured: Boolean(getServerGeminiKey()),
    language: 'en',
    supportedLanguages: ['en'],
    modes: ['free', 'practice', 'teacher'],
    voices: ENGLISH_LIVE_VOICES,
    speedSupported: false,
    transports: ['server-ws', 'ephemeral-token'],
    audioFormat: {
      inputMimeType: 'audio/pcm;rate=16000',
      inputSampleRateHz: 16000,
      outputSampleRateHz: 24000,
    },
  };
}

export function validateLiveSessionParams(input: MintTokenRequest): {
  ok: true;
  mode: EnglishLiveConversationMode;
  practiceTopic: string;
  voiceName: EnglishLiveVoiceId;
  systemInstruction: string;
  userName?: string;
} | {
  ok: false;
  httpStatus: number;
  errorCode: 'UNSUPPORTED_LANGUAGE' | 'INVALID_VOICE';
  error: string;
} {
  const lang = normalizeEnglishLiveLanguage(input.language);
  if (!lang) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'UNSUPPORTED_LANGUAGE',
      error: 'English AI Live Friend currently supports English ("en") only.',
    };
  }

  const requestedVoice = input.voiceName?.trim() || DEFAULT_ENGLISH_LIVE_VOICE;
  if (!isValidEnglishLiveVoice(requestedVoice)) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_VOICE',
      error: `Unsupported voice "${requestedVoice}". Supported voices: ${ENGLISH_LIVE_VOICES.map((v) => v.id).join(', ')}.`,
    };
  }

  const mode = normalizeEnglishLiveMode(input.mode);
  const practiceTopic = sanitizePracticeTopic(input.practiceTopic);
  const systemInstruction = buildEnglishFriendSystemInstruction({
    mode,
    practiceTopic,
    userName: input.userName,
    resumeSummary: input.resumeSummary,
    teacherContext: input.teacherContext,
  });

  return {
    ok: true,
    mode,
    practiceTopic,
    voiceName: requestedVoice,
    systemInstruction,
    userName: input.userName,
  };
}

export function classifyGeminiError(
  err: any,
  modelName: string = ENGLISH_LIVE_MODEL,
): {
  httpStatus: number;
  upstreamStatus: number;
  errorCode: 'QUOTA_EXHAUSTED' | 'AUTH_ERROR' | 'MODEL_NOT_FOUND' | 'TOKEN_MINT_FAILED';
  message: string;
  diagnosticDetail: string;
} {
  const upstreamStatus = Number(err?.status ?? err?.statusCode ?? 0) || 0;
  const rawParts: string[] = [];
  if (err?.message) rawParts.push(String(err.message));
  if (err?.cause?.message) rawParts.push(`cause=${String(err.cause.message)}`);
  if (err?.errorDetails) rawParts.push(JSON.stringify(err.errorDetails));
  const rawMsg = rawParts.join(' | ') || String(err || 'Live session initialization failed');
  const sanitized = sanitizeGeminiDiagnosticText(rawMsg);
  const lower = sanitized.toLowerCase();

  if (
    upstreamStatus === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('429') ||
    lower.includes('quota')
  ) {
    return {
      httpStatus: 429,
      upstreamStatus: upstreamStatus || 429,
      errorCode: 'QUOTA_EXHAUSTED',
      message: 'Live voice API quota limit reached temporarily. Please try again in a moment.',
      diagnosticDetail: sanitized,
    };
  }
  if (
    upstreamStatus === 401 ||
    upstreamStatus === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('unauthenticated') ||
    lower.includes('401') ||
    lower.includes('403')
  ) {
    return {
      httpStatus: 403,
      upstreamStatus: upstreamStatus || 403,
      errorCode: 'AUTH_ERROR',
      message: 'Server Gemini API credentials were rejected. Please verify GEMINI_API_KEY in Vercel Environment Variables.',
      diagnosticDetail: sanitized,
    };
  }
  if (
    upstreamStatus === 404 ||
    lower.includes('not_found') ||
    lower.includes('is not found') ||
    lower.includes('not supported for bidigeneratecontent') ||
    lower.includes('404')
  ) {
    return {
      httpStatus: 404,
      upstreamStatus: upstreamStatus || 404,
      errorCode: 'MODEL_NOT_FOUND',
      message: `Gemini Live model "${modelName}" is unavailable on the configured endpoint.`,
      diagnosticDetail: sanitized,
    };
  }
  if (
    upstreamStatus === 400 ||
    lower.includes('invalid_argument') ||
    lower.includes('failed_precondition')
  ) {
    return {
      httpStatus: 400,
      upstreamStatus: upstreamStatus || 400,
      errorCode: 'TOKEN_MINT_FAILED',
      message: `Gemini Live token request rejected (${sanitized.slice(0, 200)}).`,
      diagnosticDetail: sanitized,
    };
  }
  if (
    upstreamStatus === 502 ||
    upstreamStatus === 503 ||
    upstreamStatus === 504 ||
    lower.includes('fetch failed') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('unavailable')
  ) {
    return {
      httpStatus: 503,
      upstreamStatus: upstreamStatus || 503,
      errorCode: 'TOKEN_MINT_FAILED',
      message: 'Upstream Gemini Live token service is temporarily unreachable. Please retry shortly.',
      diagnosticDetail: sanitized,
    };
  }

  return {
    httpStatus: 500,
    upstreamStatus: upstreamStatus || 500,
    errorCode: 'TOKEN_MINT_FAILED',
    message: sanitized || 'Live session initialization failed.',
    diagnosticDetail: sanitized,
  };
}

function shouldRetryWithFallbackModel(
  classified: ReturnType<typeof classifyGeminiError>,
): boolean {
  if (classified.errorCode === 'MODEL_NOT_FOUND') return true;
  if (classified.upstreamStatus === 400) {
    const lower = classified.diagnosticDetail.toLowerCase();
    return (
      lower.includes('model') ||
      lower.includes('not supported') ||
      lower.includes('bidigeneratecontent')
    );
  }
  return false;
}

function isUnsupportedConstraintFieldError(
  classified: ReturnType<typeof classifyGeminiError>,
): boolean {
  if (classified.upstreamStatus !== 400) return false;
  const lower = classified.diagnosticDetail.toLowerCase();
  return (
    lower.includes('realtimeinputconfig') ||
    lower.includes('automaticactivitydetection') ||
    lower.includes('inputaudiotranscription') ||
    lower.includes('outputaudiotranscription') ||
    lower.includes('unknown name') ||
    lower.includes('cannot find field')
  );
}

function buildTokenAttemptConfig(params: {
  model: string;
  voiceName: EnglishLiveVoiceId;
  systemInstruction: string;
  expireTime: string;
  newSessionExpireTime: string;
  includeExtendedLiveConfig: boolean;
}) {
  const liveConfig: Record<string, any> = {
    responseModalities: [Modality.AUDIO],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: params.voiceName,
        },
      },
    },
    systemInstruction: params.systemInstruction,
  };

  if (params.includeExtendedLiveConfig) {
    liveConfig.inputAudioTranscription = {};
    liveConfig.outputAudioTranscription = {};
    liveConfig.realtimeInputConfig = {
      automaticActivityDetection: {
        disabled: false,
      },
    };
  }

  return {
    uses: 1,
    expireTime: params.expireTime,
    newSessionExpireTime: params.newSessionExpireTime,
    liveConnectConstraints: {
      model: params.model,
      config: liveConfig,
    },
  };
}

function buildClientSetupPayload(params: {
  model: string;
  voiceName: EnglishLiveVoiceId;
  systemInstruction: string;
  includeExtendedLiveConfig: boolean;
}): Record<string, any> {
  const setup: Record<string, any> = {
    model: `models/${params.model}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: params.voiceName,
          },
        },
      },
    },
    systemInstruction: {
      parts: [{ text: params.systemInstruction }],
      role: 'user',
    },
  };

  if (params.includeExtendedLiveConfig) {
    setup.inputAudioTranscription = {};
    setup.outputAudioTranscription = {};
    setup.realtimeInputConfig = {
      automaticActivityDetection: {
        disabled: false,
      },
    };
  }

  return { setup };
}

export async function mintEnglishLiveEphemeralToken(
  input: MintTokenRequest,
): Promise<MintTokenResult> {
  const reqId = `el_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const apiKey = getServerGeminiKey();
  if (!apiKey) {
    console.error(`[EnglishLiveToken][${reqId}] API_KEY_MISSING: GEMINI_API_KEY not found in environment.`);
    return {
      ok: false,
      httpStatus: 503,
      errorCode: 'API_KEY_MISSING',
      error: 'Gemini API key is not configured on the server.',
      diagnosticDetail: 'Missing process.env.GEMINI_API_KEY',
    };
  }

  const validated = validateLiveSessionParams(input);
  if (validated.ok === false) {
    return validated;
  }

  const now = Date.now();
  const expireTime = new Date(now + 30 * 60 * 1000).toISOString();
  const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString();

  const configuredPrimary = (process.env.GEMINI_LIVE_MODEL || '').trim() || ENGLISH_LIVE_MODEL;
  const candidateModels = Array.from(
    new Set<string>([configuredPrimary, ...FALLBACK_LIVE_MODELS]),
  );

  const ai = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1alpha',
    httpOptions: {
      apiVersion: 'v1alpha',
    },
  });

  let lastClassified: ReturnType<typeof classifyGeminiError> | null = null;

  for (const candidateModel of candidateModels) {
    for (const includeExtendedLiveConfig of [true, false]) {
      try {
        const token = await ai.authTokens.create({
          config: buildTokenAttemptConfig({
            model: candidateModel,
            voiceName: validated.voiceName,
            systemInstruction: validated.systemInstruction,
            expireTime,
            newSessionExpireTime,
            includeExtendedLiveConfig,
          }),
        });

        if (!token?.name) {
          console.error(
            `[EnglishLiveToken][${reqId}] Empty token response from authTokens.create for model=${candidateModel}`,
          );
          return {
            ok: false,
            httpStatus: 502,
            errorCode: 'TOKEN_MINT_FAILED',
            error: 'Ephemeral token service returned an empty token.',
            diagnosticDetail: `Empty token.name for model ${candidateModel}`,
            upstreamStatus: 502,
          };
        }

        const wsUrl =
          `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained` +
          `?access_token=${encodeURIComponent(token.name)}`;

        const setupPayload = buildClientSetupPayload({
          model: candidateModel,
          voiceName: validated.voiceName,
          systemInstruction: validated.systemInstruction,
          includeExtendedLiveConfig,
        });

        return {
          ok: true,
          authToken: token.name,
          wsUrl,
          model: candidateModel,
          voiceName: validated.voiceName,
          mode: validated.mode,
          practiceTopic: validated.practiceTopic,
          language: 'en',
          speedSupported: false,
          expiresAt: expireTime,
          newSessionExpiresAt: newSessionExpireTime,
          setupPayload,
        };
      } catch (err: any) {
        const classified = classifyGeminiError(err, candidateModel);
        lastClassified = classified;

        console.error(
          `[EnglishLiveToken][${reqId}] authTokens.create failed`,
          JSON.stringify({
            model: candidateModel,
            extendedConfig: includeExtendedLiveConfig,
            httpStatus: classified.httpStatus,
            upstreamStatus: classified.upstreamStatus,
            errorCode: classified.errorCode,
            detail: classified.diagnosticDetail,
            isVercel: Boolean(process.env.VERCEL),
          }),
        );

        // If a constraint field is unsupported on this model/API revision, retry once with core constraints
        if (includeExtendedLiveConfig && isUnsupportedConstraintFieldError(classified)) {
          continue;
        }

        // If this model is unsupported/unavailable for this key, advance to the next fallback model
        if (shouldRetryWithFallbackModel(classified)) {
          break;
        }

        // Non-model error (AUTH_ERROR, QUOTA_EXHAUSTED, network, or malformed argument) -> fail fast with real reason
        return {
          ok: false,
          httpStatus: classified.httpStatus,
          errorCode: classified.errorCode,
          error: classified.message,
          diagnosticDetail: classified.diagnosticDetail,
          upstreamStatus: classified.upstreamStatus,
        };
      }
    }
  }

  return {
    ok: false,
    httpStatus: lastClassified?.httpStatus || 500,
    errorCode: lastClassified?.errorCode || 'TOKEN_MINT_FAILED',
    error: lastClassified?.message || 'Failed to mint ephemeral session token.',
    diagnosticDetail: lastClassified?.diagnosticDetail,
    upstreamStatus: lastClassified?.upstreamStatus,
  };
}
