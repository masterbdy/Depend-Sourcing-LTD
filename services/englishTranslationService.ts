import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export const ENGLISH_TRANSLATION_MODEL = 'gemini-3.1-flash-lite' as const;
export const ENGLISH_TRANSLATION_FALLBACK_MODEL = 'gemini-4-hydrogen' as const;
export const MAX_TRANSLATION_TEXT_LENGTH = 2500;

export type TranslationQuotaScope =
  | 'none'
  | 'rate_limit'
  | 'daily_quota'
  | 'transient'
  | 'auth'
  | 'config';

export interface TranslationUsageMetrics {
  model: string;
  activeModel: string;
  totalRequests: number;
  successfulTranslations: number;
  failedTranslations: number;
  cachedHits: number;
  dedupedInFlightHits: number;
  rateLimitErrors: number;
  dailyQuotaErrors: number;
  transientErrors: number;
  primaryModelExhausted: boolean;
  fallbackModelExhausted: boolean;
  lastErrorCode: string | null;
  lastErrorSummary: string | null;
  lastRetryAfterSeconds: number | null;
  cooldownUntilMs: number;
  dailyQuotaExhaustedUntilMs: number;
}

export interface TranslateToBengaliRequest {
  text: string;
  turnId?: string;
}

export interface TranslateToBengaliSuccess {
  ok: true;
  turnId: string;
  originalText: string;
  bengaliTranslation: string;
  modelUsed: string;
  cached?: boolean;
  metrics: TranslationUsageMetrics;
}

export interface TranslateToBengaliError {
  ok: false;
  httpStatus: number;
  errorCode:
    | 'API_KEY_MISSING'
    | 'INVALID_INPUT'
    | 'RATE_LIMITED'
    | 'QUOTA_EXHAUSTED_DAILY'
    | 'AUTH_ERROR'
    | 'SERVICE_UNAVAILABLE'
    | 'TRANSLATION_FAILED';
  quotaScope: TranslationQuotaScope;
  retryable: boolean;
  retryAfterSeconds?: number;
  error: string;
  diagnosticDetail?: string;
  metrics: TranslationUsageMetrics;
}

export type TranslateToBengaliResponse =
  | TranslateToBengaliSuccess
  | TranslateToBengaliError;

const MAX_SERVER_CACHE_ENTRIES = 500;
const DAILY_QUOTA_CIRCUIT_MS = 15 * 60 * 1000;

const serverTranslationCache = new Map<string, string>();
const serverInflightByKey = new Map<string, Promise<TranslateToBengaliResponse>>();

const modelCircuitState = {
  primaryCooldownUntilMs: 0,
  primaryExhaustedUntilMs: 0,
  fallbackCooldownUntilMs: 0,
  fallbackExhaustedUntilMs: 0,
};

const metricsState: TranslationUsageMetrics = {
  model: ENGLISH_TRANSLATION_MODEL,
  activeModel: ENGLISH_TRANSLATION_MODEL,
  totalRequests: 0,
  successfulTranslations: 0,
  failedTranslations: 0,
  cachedHits: 0,
  dedupedInFlightHits: 0,
  rateLimitErrors: 0,
  dailyQuotaErrors: 0,
  transientErrors: 0,
  primaryModelExhausted: false,
  fallbackModelExhausted: false,
  lastErrorCode: null,
  lastErrorSummary: null,
  lastRetryAfterSeconds: null,
  cooldownUntilMs: 0,
  dailyQuotaExhaustedUntilMs: 0,
};

export function getTranslationUsageMetrics(): TranslationUsageMetrics {
  const now = Date.now();
  return {
    ...metricsState,
    primaryModelExhausted: modelCircuitState.primaryExhaustedUntilMs > now,
    fallbackModelExhausted: modelCircuitState.fallbackExhaustedUntilMs > now,
  };
}

export function resetServerTranslationStateForTests(): void {
  serverTranslationCache.clear();
  serverInflightByKey.clear();
  modelCircuitState.primaryCooldownUntilMs = 0;
  modelCircuitState.primaryExhaustedUntilMs = 0;
  modelCircuitState.fallbackCooldownUntilMs = 0;
  modelCircuitState.fallbackExhaustedUntilMs = 0;
  metricsState.model = ENGLISH_TRANSLATION_MODEL;
  metricsState.activeModel = ENGLISH_TRANSLATION_MODEL;
  metricsState.totalRequests = 0;
  metricsState.successfulTranslations = 0;
  metricsState.failedTranslations = 0;
  metricsState.cachedHits = 0;
  metricsState.dedupedInFlightHits = 0;
  metricsState.rateLimitErrors = 0;
  metricsState.dailyQuotaErrors = 0;
  metricsState.transientErrors = 0;
  metricsState.primaryModelExhausted = false;
  metricsState.fallbackModelExhausted = false;
  metricsState.lastErrorCode = null;
  metricsState.lastErrorSummary = null;
  metricsState.lastRetryAfterSeconds = null;
  metricsState.cooldownUntilMs = 0;
  metricsState.dailyQuotaExhaustedUntilMs = 0;
}

function getServerGeminiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

function normalizeCacheKey(text: string): string {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function redactSecrets(input: string): string {
  return String(input || '').replace(/AIza[0-9A-Za-z_-]{15,}/g, '[REDACTED]');
}

function setBoundedCache(key: string, value: string): void {
  if (serverTranslationCache.has(key)) {
    serverTranslationCache.delete(key);
  }
  serverTranslationCache.set(key, value);
  if (serverTranslationCache.size > MAX_SERVER_CACHE_ENTRIES) {
    const oldestKey = serverTranslationCache.keys().next().value;
    if (oldestKey !== undefined) {
      serverTranslationCache.delete(oldestKey);
    }
  }
}

export function parseRetryAfterSeconds(rawText: string, headersObj?: any): number | undefined {
  try {
    const headerVal =
      typeof headersObj?.get === 'function'
        ? headersObj.get('retry-after') || headersObj.get('Retry-After')
        : headersObj?.['retry-after'] ?? headersObj?.['Retry-After'];
    if (headerVal !== undefined && headerVal !== null) {
      const num = Number(String(headerVal).trim());
      if (Number.isFinite(num) && num > 0) {
        return Math.min(120, Math.ceil(num));
      }
      const dateMs = Date.parse(String(headerVal));
      if (Number.isFinite(dateMs)) {
        const diffSec = Math.ceil((dateMs - Date.now()) / 1000);
        if (diffSec > 0) return Math.min(120, diffSec);
      }
    }
  } catch {}

  if (/retry\s+in\s+\d+\s*h/i.test(rawText)) {
    return undefined;
  }

  const delayMatch =
    rawText.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i) ||
    rawText.match(/retry\s+in\s+(\d+(?:\.\d+)?)\s*s/i) ||
    rawText.match(/retryAfterSeconds["']?\s*[:=]\s*(\d+)/i);
  if (delayMatch?.[1]) {
    const parsed = Math.ceil(Number(delayMatch[1]));
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(120, parsed);
    }
  }

  return undefined;
}

export function classifyTranslationError(err: any): {
  httpStatus: number;
  errorCode: TranslateToBengaliError['errorCode'];
  quotaScope: TranslationQuotaScope;
  retryable: boolean;
  retryAfterSeconds?: number;
  message: string;
  diagnosticDetail: string;
} {
  const statusHint = Number(err?.status || err?.statusCode || err?.code || 0);
  const detailsStr = (() => {
    try {
      const parts: string[] = [];
      if (err?.message) parts.push(String(err.message));
      if (err?.errorDetails) parts.push(JSON.stringify(err.errorDetails));
      if (err?.details) parts.push(JSON.stringify(err.details));
      return parts.join(' | ');
    } catch {
      return String(err?.message || err || '');
    }
  })();

  const raw = redactSecrets(detailsStr || String(err || 'Translation failed'));
  const lower = raw.toLowerCase();
  const retryAfterSeconds = parseRetryAfterSeconds(raw, err?.response?.headers || err?.headers);

  const isQuotaOrRateLimit =
    statusHint === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests');

  if (isQuotaOrRateLimit) {
    const explicitlyPerMinute =
      lower.includes('perminute') ||
      lower.includes('per_minute') ||
      lower.includes('requests_per_minute') ||
      lower.includes('tokens_per_minute') ||
      lower.includes('rpm') ||
      lower.includes('tpm');

    const explicitlyDailyOrZero =
      !explicitlyPerMinute &&
      (lower.includes('perday') ||
        lower.includes('per_day') ||
        lower.includes('daily') ||
        lower.includes('monthly') ||
        lower.includes('requestsperday') ||
        lower.includes('tokensperday') ||
        lower.includes('free_tier_requests') ||
        lower.includes('check your plan and billing') ||
        lower.includes('limit: 0') ||
        /"quotaValue"\s*:\s*"0"/.test(raw));

    if (explicitlyDailyOrZero) {
      return {
        httpStatus: 429,
        errorCode: 'QUOTA_EXHAUSTED_DAILY',
        quotaScope: 'daily_quota',
        retryable: false,
        retryAfterSeconds: undefined,
        message: 'Translation quota exhausted for the configured API project.',
        diagnosticDetail: raw.slice(0, 950),
      };
    }

    return {
      httpStatus: 429,
      errorCode: 'RATE_LIMITED',
      quotaScope: 'rate_limit',
      retryable: true,
      retryAfterSeconds: retryAfterSeconds ?? 5,
      message: 'Translation temporarily delayed due to API rate limit.',
      diagnosticDetail: raw.slice(0, 950),
    };
  }

  if (
    statusHint === 503 ||
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return {
      httpStatus: 503,
      errorCode: 'SERVICE_UNAVAILABLE',
      quotaScope: 'transient',
      retryable: true,
      retryAfterSeconds: retryAfterSeconds ?? 2,
      message: 'Translation temporarily delayed due to high demand.',
      diagnosticDetail: raw.slice(0, 950),
    };
  }

  if (
    statusHint === 401 ||
    statusHint === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('401') ||
    lower.includes('403')
  ) {
    return {
      httpStatus: 403,
      errorCode: 'AUTH_ERROR',
      quotaScope: 'auth',
      retryable: false,
      message: 'Server Gemini credentials were rejected.',
      diagnosticDetail: raw.slice(0, 950),
    };
  }

  if (statusHint === 404 || lower.includes('not_found') || lower.includes('404')) {
    return {
      httpStatus: 502,
      errorCode: 'TRANSLATION_FAILED',
      quotaScope: 'config',
      retryable: false,
      message: 'Configured translation model is unavailable.',
      diagnosticDetail: raw.slice(0, 950),
    };
  }

  return {
    httpStatus: 500,
    errorCode: 'TRANSLATION_FAILED',
    quotaScope: 'transient',
    retryable: true,
    retryAfterSeconds: 2,
    message: 'Translation temporarily delayed. Please try again.',
    diagnosticDetail: raw.slice(0, 950),
  };
}

async function callGeminiTranslationModel(
  ai: GoogleGenAI,
  modelName: string,
  originalText: string,
): Promise<string> {
  const isGemini4 = modelName === 'gemini-4-hydrogen';
  const response = await ai.models.generateContent({
    model: modelName,
    contents: `Translate this spoken English conversation reply into natural, simple Bengali:\n"${originalText}"`,
    config: {
      ...(isGemini4 ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
      systemInstruction: `You translate spoken English replies from a friendly conversation partner into natural, simple, everyday Bengali (বাংলা).

TRANSLATION RULES:
1. Translate the complete meaning accurately—never omit clauses or truncate long replies.
2. Use clear, warm, easily understandable Bengali suitable for Bangladeshi/Bengali speakers.
3. Preserve the speaker's friendly, conversational tone and context—avoid stiff dictionary-style or robotic literal translation.
4. Keep names or commonly understood English terms natural when appropriate, written clearly in Bengali script.
5. Output ONLY valid JSON with field "bengaliTranslation".`,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          bengaliTranslation: {
            type: Type.STRING,
            description:
              'Natural, simple Bengali translation preserving full meaning and friendly tone.',
          },
        },
        required: ['bengaliTranslation'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim());
  const bengaliTranslation = String(parsed?.bengaliTranslation || '').trim();
  if (!bengaliTranslation) {
    throw new Error('Translation model returned empty bengaliTranslation');
  }
  return bengaliTranslation;
}

export async function translateEnglishToBengaliServer(
  input: TranslateToBengaliRequest,
): Promise<TranslateToBengaliResponse> {
  metricsState.totalRequests += 1;

  const rawNormalized = String(input.text || '').replace(/\s+/g, ' ').trim();
  const turnId =
    String(input.turnId || `turn_${Date.now()}`)
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64) || `turn_${Date.now()}`;

  if (!rawNormalized) {
    metricsState.failedTranslations += 1;
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_INPUT',
      quotaScope: 'config',
      retryable: false,
      error: 'English text is required for Bengali translation.',
      metrics: getTranslationUsageMetrics(),
    };
  }

  if (rawNormalized.length > MAX_TRANSLATION_TEXT_LENGTH) {
    metricsState.failedTranslations += 1;
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_INPUT',
      quotaScope: 'config',
      retryable: false,
      error: `English text exceeds maximum length (${MAX_TRANSLATION_TEXT_LENGTH} characters).`,
      metrics: getTranslationUsageMetrics(),
    };
  }

  const originalText = rawNormalized;
  const cacheKey = normalizeCacheKey(originalText);

  // 1. Bounded cache hit returns immediately without calling Gemini
  const cachedTranslation = serverTranslationCache.get(cacheKey);
  if (cachedTranslation) {
    metricsState.cachedHits += 1;
    metricsState.successfulTranslations += 1;
    return {
      ok: true,
      turnId,
      originalText,
      bengaliTranslation: cachedTranslation,
      modelUsed: metricsState.activeModel,
      cached: true,
      metrics: getTranslationUsageMetrics(),
    };
  }

  const apiKey = getServerGeminiKey();
  if (!apiKey) {
    metricsState.failedTranslations += 1;
    metricsState.lastErrorCode = 'API_KEY_MISSING';
    return {
      ok: false,
      httpStatus: 503,
      errorCode: 'API_KEY_MISSING',
      quotaScope: 'config',
      retryable: false,
      error: 'Gemini API key is not configured on the server.',
      metrics: getTranslationUsageMetrics(),
    };
  }

  const now = Date.now();
  const primaryUsable =
    modelCircuitState.primaryExhaustedUntilMs <= now &&
    modelCircuitState.primaryCooldownUntilMs <= now;
  const fallbackUsable =
    modelCircuitState.fallbackExhaustedUntilMs <= now &&
    modelCircuitState.fallbackCooldownUntilMs <= now;

  // 2. If BOTH models have active daily-quota exhaustion circuits open, fail fast cleanly
  if (
    modelCircuitState.primaryExhaustedUntilMs > now &&
    modelCircuitState.fallbackExhaustedUntilMs > now
  ) {
    metricsState.failedTranslations += 1;
    return {
      ok: false,
      httpStatus: 429,
      errorCode: 'QUOTA_EXHAUSTED_DAILY',
      quotaScope: 'daily_quota',
      retryable: false,
      error: 'Translation quota exhausted for the configured API project.',
      diagnosticDetail: metricsState.lastErrorSummary || undefined,
      metrics: getTranslationUsageMetrics(),
    };
  }

  // 3. If no model is currently outside its rate-limit cooldown, respect Retry-After cleanly
  if (!primaryUsable && !fallbackUsable) {
    const earliestReady = Math.min(
      modelCircuitState.primaryExhaustedUntilMs > now
        ? Number.MAX_SAFE_INTEGER
        : modelCircuitState.primaryCooldownUntilMs,
      modelCircuitState.fallbackExhaustedUntilMs > now
        ? Number.MAX_SAFE_INTEGER
        : modelCircuitState.fallbackCooldownUntilMs,
    );
    const remainingSec = Math.max(1, Math.min(120, Math.ceil((earliestReady - now) / 1000)));
    metricsState.failedTranslations += 1;
    return {
      ok: false,
      httpStatus: 429,
      errorCode: 'RATE_LIMITED',
      quotaScope: 'rate_limit',
      retryable: true,
      retryAfterSeconds: remainingSec,
      error: 'Translation temporarily delayed while rate limit resets.',
      diagnosticDetail: metricsState.lastErrorSummary || undefined,
      metrics: getTranslationUsageMetrics(),
    };
  }

  // 4. Deduplicate identical concurrent server requests
  const existingInflight = serverInflightByKey.get(cacheKey);
  if (existingInflight) {
    metricsState.dedupedInFlightHits += 1;
    const shared = await existingInflight;
    if (shared.ok) {
      return {
        ...shared,
        turnId,
        cached: true,
        metrics: getTranslationUsageMetrics(),
      };
    }
    return {
      ...shared,
      metrics: getTranslationUsageMetrics(),
    };
  }

  const runPromise = (async (): Promise<TranslateToBengaliResponse> => {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const candidateModels: Array<{ name: string; kind: 'primary' | 'fallback' }> = [];
    if (primaryUsable) {
      candidateModels.push({ name: ENGLISH_TRANSLATION_MODEL, kind: 'primary' });
    }
    if (fallbackUsable) {
      candidateModels.push({ name: ENGLISH_TRANSLATION_FALLBACK_MODEL, kind: 'fallback' });
    }

    let lastFailure: ReturnType<typeof classifyTranslationError> | null = null;

    for (const candidate of candidateModels) {
      try {
        const bengaliTranslation = await callGeminiTranslationModel(ai, candidate.name, originalText);
        setBoundedCache(cacheKey, bengaliTranslation);
        metricsState.successfulTranslations += 1;
        metricsState.activeModel = candidate.name;
        if (candidate.kind === 'primary') {
          modelCircuitState.primaryCooldownUntilMs = 0;
          modelCircuitState.primaryExhaustedUntilMs = 0;
        } else {
          modelCircuitState.fallbackCooldownUntilMs = 0;
          modelCircuitState.fallbackExhaustedUntilMs = 0;
        }
        metricsState.cooldownUntilMs = 0;
        metricsState.dailyQuotaExhaustedUntilMs = 0;

        return {
          ok: true,
          turnId,
          originalText,
          bengaliTranslation,
          modelUsed: candidate.name,
          cached: false,
          metrics: getTranslationUsageMetrics(),
        };
      } catch (err: any) {
        const classified = classifyTranslationError(err);
        lastFailure = classified;
        metricsState.lastErrorCode = classified.errorCode;
        metricsState.lastErrorSummary = classified.diagnosticDetail;
        metricsState.lastRetryAfterSeconds = classified.retryAfterSeconds ?? null;

        console.warn('[english-translation] Model attempt error', {
          model: candidate.name,
          kind: candidate.kind,
          httpStatus: classified.httpStatus,
          errorCode: classified.errorCode,
          quotaScope: classified.quotaScope,
          retryAfterSeconds: classified.retryAfterSeconds ?? null,
          detail: classified.diagnosticDetail,
        });

        if (classified.quotaScope === 'auth') {
          // Bad credentials affect all models; abort immediately
          break;
        }

        const attemptNow = Date.now();
        if (classified.quotaScope === 'daily_quota' || classified.quotaScope === 'config') {
          if (candidate.kind === 'primary') {
            modelCircuitState.primaryExhaustedUntilMs = attemptNow + DAILY_QUOTA_CIRCUIT_MS;
          } else {
            modelCircuitState.fallbackExhaustedUntilMs = attemptNow + DAILY_QUOTA_CIRCUIT_MS;
          }
          // Try fallback model cleanly if primary is exhausted/unavailable
          continue;
        }

        if (classified.quotaScope === 'rate_limit') {
          const cdMs = Math.min(60_000, Math.max(2_000, (classified.retryAfterSeconds ?? 5) * 1000));
          if (candidate.kind === 'primary') {
            modelCircuitState.primaryCooldownUntilMs = attemptNow + cdMs;
          } else {
            modelCircuitState.fallbackCooldownUntilMs = attemptNow + cdMs;
          }
          continue;
        }

        if (classified.quotaScope === 'transient') {
          if (candidate.kind === 'primary') {
            modelCircuitState.primaryCooldownUntilMs = attemptNow + 2_000;
          } else {
            modelCircuitState.fallbackCooldownUntilMs = attemptNow + 2_000;
          }
          continue;
        }
      }
    }

    const finalFailure = lastFailure ?? {
      httpStatus: 429,
      errorCode: 'QUOTA_EXHAUSTED_DAILY' as const,
      quotaScope: 'daily_quota' as const,
      retryable: false,
      retryAfterSeconds: undefined,
      message: 'Translation quota exhausted for the configured API project.',
      diagnosticDetail: metricsState.lastErrorSummary || '',
    };

    metricsState.failedTranslations += 1;
    if (finalFailure.quotaScope === 'daily_quota') {
      metricsState.dailyQuotaErrors += 1;
      metricsState.dailyQuotaExhaustedUntilMs = Date.now() + DAILY_QUOTA_CIRCUIT_MS;
    } else if (finalFailure.quotaScope === 'rate_limit') {
      metricsState.rateLimitErrors += 1;
      metricsState.cooldownUntilMs =
        Date.now() + Math.min(60_000, Math.max(2_000, (finalFailure.retryAfterSeconds ?? 5) * 1000));
    } else if (finalFailure.quotaScope === 'transient') {
      metricsState.transientErrors += 1;
    }

    return {
      ok: false,
      httpStatus: finalFailure.httpStatus,
      errorCode: finalFailure.errorCode,
      quotaScope: finalFailure.quotaScope,
      retryable: finalFailure.retryable,
      retryAfterSeconds: finalFailure.retryAfterSeconds,
      error: finalFailure.message,
      diagnosticDetail: finalFailure.diagnosticDetail,
      metrics: getTranslationUsageMetrics(),
    };
  })();

  serverInflightByKey.set(cacheKey, runPromise);
  return runPromise;
}
