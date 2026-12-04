export const MAX_CLIENT_TRANSLATION_TEXT_LENGTH = 2500;
export const TRANSLATION_BACKOFF_SCHEDULE_MS = [2000, 5000, 10000, 20000] as const;

export type TurnTranslationStatus =
  | 'idle'
  | 'queued'
  | 'translating'
  | 'available'
  | 'delayed'
  | 'quota_exhausted';

export interface TurnTranslationState {
  status: TurnTranslationStatus;
  bengaliTranslation?: string;
  error?: string;
  retryAttempt?: number;
  retryInSeconds?: number;
}

export interface ClientTranslationUsageCounters {
  requestsSent: number;
  successCount: number;
  failureCount: number;
  cachedCount: number;
  dedupedCount: number;
  rateLimitCount: number;
  quotaExhaustedCount: number;
  pendingCount: number;
  quotaExhausted: boolean;
}

export interface EnqueueTranslationOptions {
  turnId: string;
  text: string;
  userId: string;
  idToken?: string;
  signal?: AbortSignal;
  isManualRetry?: boolean;
  onStatusChange?: (turnId: string, state: TurnTranslationState) => void;
}

export interface TranslateTurnOptions {
  turnId: string;
  text: string;
  userId: string;
  idToken?: string;
  signal?: AbortSignal;
}

export type TranslationFetchResult =
  | {
      ok: true;
      turnId: string;
      bengaliTranslation: string;
      cached?: boolean;
      modelUsed?: string;
    }
  | {
      ok: false;
      turnId: string;
      error: string;
      errorCode?: string;
      quotaScope?: string;
      retryable?: boolean;
      retryAfterSeconds?: number;
      httpStatus?: number;
    };

interface QueuedTranslationTask {
  turnId: string;
  cleanText: string;
  cacheKey: string;
  userId: string;
  idToken?: string;
  signal?: AbortSignal;
  attempt: number;
  onStatusChange?: (turnId: string, state: TurnTranslationState) => void;
  resolve: (result: TranslationFetchResult) => void;
}

const CLIENT_CACHE_STORAGE_KEY = 'ea_live_bengali_translation_cache_v1';
const MAX_LOCAL_CACHE_ITEMS = 200;

export function normalizeTranslationCacheKey(text: string): string {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function readPersistentCache(): Map<string, string> {
  const map = new Map<string, string>();
  if (typeof localStorage === 'undefined') return map;
  try {
    const raw = localStorage.getItem(CLIENT_CACHE_STORAGE_KEY);
    if (!raw) return map;
    const entries = JSON.parse(raw);
    if (Array.isArray(entries)) {
      for (const item of entries.slice(-MAX_LOCAL_CACHE_ITEMS)) {
        if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string') {
          map.set(item[0], item[1]);
        }
      }
    }
  } catch {
    // Ignore storage parse issues cleanly
  }
  return map;
}

function writePersistentCache(cache: Map<string, string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const recent = Array.from(cache.entries()).slice(-MAX_LOCAL_CACHE_ITEMS);
    localStorage.setItem(CLIENT_CACHE_STORAGE_KEY, JSON.stringify(recent));
  } catch {
    // Ignore storage quota issues safely
  }
}

export function computeRetryDelayMs(
  retryIndex: number,
  retryAfterSeconds?: number,
  schedule: readonly number[] = TRANSLATION_BACKOFF_SCHEDULE_MS,
): number {
  const baseMs = schedule[Math.min(retryIndex, schedule.length - 1)] ?? 20000;
  if (typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    // Respect server Retry-After header when available, capped cleanly at 60s for live responsiveness
    return Math.min(60_000, Math.max(baseMs, Math.ceil(retryAfterSeconds * 1000)));
  }
  return baseMs;
}

function parseRetryAfterHeader(headers: Headers | any): number | undefined {
  try {
    const val = typeof headers?.get === 'function' ? headers.get('retry-after') : undefined;
    if (!val) return undefined;
    const num = Number(String(val).trim());
    if (Number.isFinite(num) && num > 0) return Math.min(120, Math.ceil(num));
    const parsedDate = Date.parse(String(val));
    if (Number.isFinite(parsedDate)) {
      const sec = Math.ceil((parsedDate - Date.now()) / 1000);
      if (sec > 0) return Math.min(120, sec);
    }
  } catch {}
  return undefined;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Pipeline C Smart Translation Queue & Tracker:
 * - Strict sequential concurrency (1 at a time) preserving message order
 * - Request deduplication & persistent client caching
 * - Exponential backoff (2s -> 5s -> 10s -> 20s) respecting Retry-After
 * - Distinguishes temporary rate limits from daily quota exhaustion (halts auto-retries cleanly)
 * - Retains failed tasks in pending map for manual retry/recovery
 */
export class SessionTranslationTracker {
  private textCache: Map<string, string>;
  private inflightByKey = new Map<string, Promise<TranslationFetchResult>>();
  private completedTurnKeys = new Map<string, string>();
  private queue: QueuedTranslationTask[] = [];
  private pendingRecoveryItems = new Map<string, { turnId: string; text: string; onStatusChange?: (turnId: string, state: TurnTranslationState) => void }>();
  private isProcessingQueue = false;
  private quotaExhausted = false;
  private counters: ClientTranslationUsageCounters = {
    requestsSent: 0,
    successCount: 0,
    failureCount: 0,
    cachedCount: 0,
    dedupedCount: 0,
    rateLimitCount: 0,
    quotaExhaustedCount: 0,
    pendingCount: 0,
    quotaExhausted: false,
  };
  private backoffScheduleMs: readonly number[];
  private interRequestDelayMs: number;

  constructor(options?: {
    backoffScheduleMs?: readonly number[];
    interRequestDelayMs?: number;
    loadPersistentCache?: boolean;
  }) {
    this.backoffScheduleMs = options?.backoffScheduleMs ?? TRANSLATION_BACKOFF_SCHEDULE_MS;
    this.interRequestDelayMs = options?.interRequestDelayMs ?? 200;
    this.textCache =
      options?.loadPersistentCache === false ? new Map<string, string>() : readPersistentCache();
  }

  public reset(): void {
    // Reject/resolve pending queued items cleanly on call reset without breaking callers
    while (this.queue.length > 0) {
      const task = this.queue.shift()!;
      task.resolve({
        ok: false,
        turnId: task.turnId,
        error: 'Translation cancelled',
        retryable: false,
      });
    }
    this.inflightByKey.clear();
    this.completedTurnKeys.clear();
    this.pendingRecoveryItems.clear();
    this.isProcessingQueue = false;
    this.quotaExhausted = false;
    this.counters.pendingCount = 0;
    this.counters.quotaExhausted = false;
  }

  public getUsageCounters(): ClientTranslationUsageCounters {
    return {
      ...this.counters,
      pendingCount: this.pendingRecoveryItems.size + this.queue.length,
      quotaExhausted: this.quotaExhausted,
    };
  }

  public getPendingRecoveryTurns(): Array<{ turnId: string; text: string }> {
    return Array.from(this.pendingRecoveryItems.values()).map(({ turnId, text }) => ({
      turnId,
      text,
    }));
  }

  public isQuotaExhausted(): boolean {
    return this.quotaExhausted;
  }

  public getCachedTranslation(text: string): string | null {
    const key = normalizeTranslationCacheKey(text);
    return key ? this.textCache.get(key) || null : null;
  }

  public hasCompletedTurn(turnId: string, text: string): boolean {
    const key = normalizeTranslationCacheKey(text);
    return Boolean(key && this.completedTurnKeys.get(turnId) === key);
  }

  public clearTurnAttempt(turnId: string): void {
    this.completedTurnKeys.delete(turnId);
    this.pendingRecoveryItems.delete(turnId);
    this.counters.pendingCount = this.pendingRecoveryItems.size + this.queue.length;
  }

  public clearQuotaLock(): void {
    this.quotaExhausted = false;
    this.counters.quotaExhausted = false;
  }

  /**
   * Direct single-turn translation method (backwards compatible & also uses cache + single-flight dedup).
   */
  public async translateAiTurn(options: TranslateTurnOptions): Promise<TranslationFetchResult> {
    return this.enqueueTranslation({
      ...options,
      isManualRetry: false,
    });
  }

  /**
   * Enqueues a completed AI turn for sequential translation with retry, backoff, and caching.
   */
  public enqueueTranslation(options: EnqueueTranslationOptions): Promise<TranslationFetchResult> {
    const cleanText = String(options.text || '').replace(/\s+/g, ' ').trim();
    if (!cleanText) {
      return Promise.resolve({
        ok: false,
        turnId: options.turnId,
        error: 'Empty message',
        retryable: false,
      });
    }

    if (cleanText.length > MAX_CLIENT_TRANSLATION_TEXT_LENGTH) {
      this.counters.failureCount += 1;
      const errMsg = `Translation text exceeds maximum allowed length (${MAX_CLIENT_TRANSLATION_TEXT_LENGTH} characters).`;
      options.onStatusChange?.(options.turnId, {
        status: 'delayed',
        error: errMsg,
      });
      return Promise.resolve({
        ok: false,
        turnId: options.turnId,
        error: errMsg,
        errorCode: 'INVALID_INPUT',
        retryable: false,
      });
    }

    const cacheKey = normalizeTranslationCacheKey(cleanText);
    const cached = this.textCache.get(cacheKey);
    if (cached) {
      this.counters.cachedCount += 1;
      this.completedTurnKeys.set(options.turnId, cacheKey);
      this.pendingRecoveryItems.delete(options.turnId);
      options.onStatusChange?.(options.turnId, {
        status: 'available',
        bengaliTranslation: cached,
      });
      return Promise.resolve({
        ok: true,
        turnId: options.turnId,
        bengaliTranslation: cached,
        cached: true,
      });
    }

    if (options.isManualRetry) {
      this.clearTurnAttempt(options.turnId);
      this.clearQuotaLock();
    }

    // Share existing in-flight promise if identical text is already being translated
    const existingInflight = this.inflightByKey.get(cacheKey);
    if (existingInflight) {
      this.counters.dedupedCount += 1;
      return existingInflight.then((shared) => {
        if (shared.ok) {
          this.counters.cachedCount += 1;
          this.completedTurnKeys.set(options.turnId, cacheKey);
          this.pendingRecoveryItems.delete(options.turnId);
          options.onStatusChange?.(options.turnId, {
            status: 'available',
            bengaliTranslation: shared.bengaliTranslation,
          });
          return { ...shared, turnId: options.turnId, cached: true };
        }
        return { ...shared, turnId: options.turnId };
      });
    }

    // Check if turnId is already queued — update text or attach cleanly rather than pushing duplicate
    const existingQueued = this.queue.find((q) => q.turnId === options.turnId);
    if (existingQueued) {
      this.counters.dedupedCount += 1;
      if (existingQueued.cacheKey !== cacheKey) {
        existingQueued.cleanText = cleanText;
        existingQueued.cacheKey = cacheKey;
      }
      return new Promise((resolve) => {
        const prevResolve = existingQueued.resolve;
        existingQueued.resolve = (res) => {
          prevResolve(res);
          resolve(res);
        };
      });
    }

    // Do not translate unchanged completed text again
    if (this.completedTurnKeys.get(options.turnId) === cacheKey) {
      this.counters.dedupedCount += 1;
      return Promise.resolve({
        ok: false,
        turnId: options.turnId,
        error: 'Already requested',
        retryable: false,
      });
    }

    // If permanent daily quota is currently flagged and user didn't explicitly tap Retry, hold in pending queue cleanly
    if (this.quotaExhausted && !options.isManualRetry) {
      this.pendingRecoveryItems.set(options.turnId, {
        turnId: options.turnId,
        text: cleanText,
        onStatusChange: options.onStatusChange,
      });
      this.counters.pendingCount = this.pendingRecoveryItems.size + this.queue.length;
      options.onStatusChange?.(options.turnId, {
        status: 'quota_exhausted',
        error: 'Translation quota exhausted',
      });
      return Promise.resolve({
        ok: false,
        turnId: options.turnId,
        error: 'Translation quota exhausted',
        errorCode: 'QUOTA_EXHAUSTED_DAILY',
        quotaScope: 'daily_quota',
        retryable: false,
      });
    }

    this.completedTurnKeys.set(options.turnId, cacheKey);
    this.pendingRecoveryItems.set(options.turnId, {
      turnId: options.turnId,
      text: cleanText,
      onStatusChange: options.onStatusChange,
    });

    options.onStatusChange?.(options.turnId, {
      status: this.isProcessingQueue ? 'queued' : 'translating',
    });

    return new Promise((resolve) => {
      this.queue.push({
        turnId: options.turnId,
        cleanText,
        cacheKey,
        userId: options.userId,
        idToken: options.idToken,
        signal: options.signal,
        attempt: 0,
        onStatusChange: options.onStatusChange,
        resolve,
      });
      this.counters.pendingCount = this.pendingRecoveryItems.size + this.queue.length;
      void this.drainQueue();
    });
  }

  public async retryAllPending(options: {
    userId: string;
    idToken?: string;
    signal?: AbortSignal;
  }): Promise<void> {
    const items = Array.from(this.pendingRecoveryItems.values());
    if (items.length === 0) return;
    this.clearQuotaLock();
    for (const item of items) {
      this.clearTurnAttempt(item.turnId);
    }
    for (const item of items) {
      if (options.signal?.aborted || this.quotaExhausted) break;
      await this.enqueueTranslation({
        turnId: item.turnId,
        text: item.text,
        userId: options.userId,
        idToken: options.idToken,
        signal: options.signal,
        isManualRetry: true,
        onStatusChange: item.onStatusChange,
      });
    }
  }

  private async drainQueue(): Promise<void> {
    if (this.isProcessingQueue) return;
    this.isProcessingQueue = true;

    try {
      while (this.queue.length > 0) {
        const task = this.queue.shift()!;
        this.counters.pendingCount = this.pendingRecoveryItems.size + this.queue.length;

        if (task.signal?.aborted) {
          this.completedTurnKeys.delete(task.turnId);
          task.resolve({
            ok: false,
            turnId: task.turnId,
            error: 'Translation cancelled',
            retryable: false,
          });
          continue;
        }

        // Re-check cache right before network dispatch (an earlier turn in queue might have populated it!)
        const cachedNow = this.textCache.get(task.cacheKey);
        if (cachedNow) {
          this.counters.cachedCount += 1;
          this.pendingRecoveryItems.delete(task.turnId);
          task.onStatusChange?.(task.turnId, {
            status: 'available',
            bengaliTranslation: cachedNow,
          });
          task.resolve({
            ok: true,
            turnId: task.turnId,
            bengaliTranslation: cachedNow,
            cached: true,
          });
          continue;
        }

        // If an earlier item in the queue hit permanent daily quota exhaustion, stop calling the API!
        if (this.quotaExhausted) {
          this.completedTurnKeys.delete(task.turnId);
          this.pendingRecoveryItems.set(task.turnId, {
            turnId: task.turnId,
            text: task.cleanText,
            onStatusChange: task.onStatusChange,
          });
          task.onStatusChange?.(task.turnId, {
            status: 'quota_exhausted',
            error: 'Translation quota exhausted',
          });
          task.resolve({
            ok: false,
            turnId: task.turnId,
            error: 'Translation quota exhausted',
            errorCode: 'QUOTA_EXHAUSTED_DAILY',
            quotaScope: 'daily_quota',
            retryable: false,
          });
          continue;
        }

        const result = await this.executeTaskWithBackoff(task);
        task.resolve(result);

        if (this.queue.length > 0 && !task.signal?.aborted && !this.quotaExhausted) {
          await sleepWithAbort(this.interRequestDelayMs, task.signal);
        }
      }
    } finally {
      this.isProcessingQueue = false;
      this.counters.pendingCount = this.pendingRecoveryItems.size + this.queue.length;
    }
  }

  private async executeTaskWithBackoff(
    task: QueuedTranslationTask,
  ): Promise<TranslationFetchResult> {
    const maxRetries = this.backoffScheduleMs.length; // 4 retries: 2s, 5s, 10s, 20s

    while (true) {
      if (task.signal?.aborted) {
        this.completedTurnKeys.delete(task.turnId);
        return {
          ok: false,
          turnId: task.turnId,
          error: 'Translation cancelled',
          retryable: false,
        };
      }

      task.onStatusChange?.(task.turnId, {
        status: 'translating',
        retryAttempt: task.attempt,
      });

      const response = await this.performSingleFetch(task);

      if (response.ok) {
        this.quotaExhausted = false;
        this.counters.quotaExhausted = false;
        this.counters.successCount += 1;
        if (response.cached) {
          this.counters.cachedCount += 1;
        }
        this.textCache.set(task.cacheKey, response.bengaliTranslation);
        writePersistentCache(this.textCache);
        this.pendingRecoveryItems.delete(task.turnId);

        task.onStatusChange?.(task.turnId, {
          status: 'available',
          bengaliTranslation: response.bengaliTranslation,
        });
        return response;
      }

      if (response.error === 'Translation cancelled') {
        this.completedTurnKeys.delete(task.turnId);
        return response;
      }

      const isPermanentQuota =
        response.errorCode === 'QUOTA_EXHAUSTED_DAILY' ||
        response.quotaScope === 'daily_quota' ||
        response.quotaScope === 'auth' ||
        response.errorCode === 'API_KEY_MISSING' ||
        response.errorCode === 'INVALID_INPUT' ||
        response.retryable === false;

      if (response.errorCode === 'QUOTA_EXHAUSTED_DAILY' || response.quotaScope === 'daily_quota') {
        this.quotaExhausted = true;
        this.counters.quotaExhausted = true;
        this.counters.quotaExhaustedCount += 1;
      } else if (response.httpStatus === 429 || response.errorCode === 'RATE_LIMITED') {
        this.counters.rateLimitCount += 1;
      }

      // Stop automatic retries immediately on permanent quota exhaustion or non-retryable config/auth errors
      if (isPermanentQuota || task.attempt >= maxRetries) {
        this.counters.failureCount += 1;
        this.completedTurnKeys.delete(task.turnId);

        // Preserve item for manual retry later
        this.pendingRecoveryItems.set(task.turnId, {
          turnId: task.turnId,
          text: task.cleanText,
          onStatusChange: task.onStatusChange,
        });

        const finalStatus: TurnTranslationStatus =
          this.quotaExhausted || response.quotaScope === 'daily_quota'
            ? 'quota_exhausted'
            : 'delayed';
        const finalMsg =
          finalStatus === 'quota_exhausted'
            ? 'Translation quota exhausted'
            : 'Translation temporarily delayed';

        task.onStatusChange?.(task.turnId, {
          status: finalStatus,
          error: finalMsg,
        });

        return {
          ...response,
          error: finalMsg,
        };
      }

      // Temporary error (429 rate-limit, 503 high demand, transient network) -> exponential backoff + Retry-After
      const waitMs = computeRetryDelayMs(
        task.attempt,
        response.retryAfterSeconds,
        this.backoffScheduleMs,
      );
      const waitSec = Math.ceil(waitMs / 1000);
      task.attempt += 1;

      task.onStatusChange?.(task.turnId, {
        status: 'delayed',
        error: 'Translation temporarily delayed',
        retryAttempt: task.attempt,
        retryInSeconds: waitSec,
      });

      const waitedCleanly = await sleepWithAbort(waitMs, task.signal);
      if (!waitedCleanly) {
        this.completedTurnKeys.delete(task.turnId);
        return {
          ok: false,
          turnId: task.turnId,
          error: 'Translation cancelled',
          retryable: false,
        };
      }
    }
  }

  private async performSingleFetch(
    task: QueuedTranslationTask,
  ): Promise<TranslationFetchResult> {
    const existingInflight = this.inflightByKey.get(task.cacheKey);
    if (existingInflight) {
      this.counters.dedupedCount += 1;
      const shared = await existingInflight;
      if (shared.ok) {
        return { ...shared, turnId: task.turnId, cached: true };
      }
      return { ...shared, turnId: task.turnId };
    }

    const fetchPromise = (async (): Promise<TranslationFetchResult> => {
      try {
        this.counters.requestsSent += 1;
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-User-ID': task.userId,
        };
        if (task.idToken) {
          headers.Authorization = `Bearer ${task.idToken}`;
        }

        const resp = await fetch('/api/english-live/translate', {
          method: 'POST',
          credentials: 'same-origin',
          headers,
          signal: task.signal,
          body: JSON.stringify({
            userId: task.userId,
            turnId: task.turnId,
            text: task.cleanText,
          }),
        });

        const headerRetryAfter = parseRetryAfterHeader(resp.headers);
        const data: any = await resp.json().catch(() => null);

        if (!resp.ok || !data?.ok || !data?.bengaliTranslation) {
          return {
            ok: false,
            turnId: task.turnId,
            httpStatus: resp.status,
            errorCode: data?.errorCode,
            quotaScope: data?.quotaScope,
            retryable: typeof data?.retryable === 'boolean' ? data.retryable : resp.status === 503 || resp.status === 429,
            retryAfterSeconds: data?.retryAfterSeconds ?? headerRetryAfter,
            error: data?.error || `Translation failed (HTTP ${resp.status}).`,
          };
        }

        return {
          ok: true,
          turnId: task.turnId,
          bengaliTranslation: String(data.bengaliTranslation).trim(),
          cached: Boolean(data.cached),
          modelUsed: data.modelUsed,
        };
      } catch (err: any) {
        const isAbort = err?.name === 'AbortError';
        return {
          ok: false,
          turnId: task.turnId,
          error: isAbort ? 'Translation cancelled' : 'Network issue while translating.',
          retryable: !isAbort,
          errorCode: isAbort ? undefined : 'NETWORK_ERROR',
          quotaScope: isAbort ? undefined : 'transient',
        };
      } finally {
        this.inflightByKey.delete(task.cacheKey);
      }
    })();

    this.inflightByKey.set(task.cacheKey, fetchPromise);
    return fetchPromise;
  }
}
