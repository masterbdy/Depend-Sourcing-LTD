import {
  isAnalyzableSentence,
  splitTranscriptIntoSentences,
  type EnglishSentenceCorrection,
} from './englishCorrectionTypes.js';

export { isAnalyzableSentence, splitTranscriptIntoSentences };

export interface AnalyzeCorrectionRequest {
  sentence: string;
  sentenceId: string;
  userId: string;
  idToken?: string;
  context?: string;
  signal?: AbortSignal;
}

/**
 * Pipeline B client helper: asynchronously sends user speech sentences to
 * /api/english-live/correct completely decoupled from Pipeline A (Gemini Live).
 * Never throws or blocks audio; returns null if skipped, aborted, or unavailable.
 */
export async function analyzeSpokenSentenceAsync(
  params: AnalyzeCorrectionRequest,
): Promise<EnglishSentenceCorrection | null> {
  if (!isAnalyzableSentence(params.sentence)) {
    return null;
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-User-ID': params.userId,
    };
    if (params.idToken) {
      headers.Authorization = `Bearer ${params.idToken}`;
    }

    const resp = await fetch('/api/english-live/correct', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      signal: params.signal,
      body: JSON.stringify({
        userId: params.userId,
        sentence: params.sentence,
        sentenceId: params.sentenceId,
        context: params.context,
      }),
    });

    const data: any = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok || !data?.result) {
      return null;
    }

    return data.result as EnglishSentenceCorrection;
  } catch {
    return null;
  }
}

export interface TurnCorrectionRunnerOptions {
  userId: string;
  idToken?: string;
  context?: string;
  signal?: AbortSignal;
  onSentenceAnalyzed: (correction: EnglishSentenceCorrection) => void;
}

/**
 * Splits a completed user speech turn into sentences and triggers non-blocking
 * sentence-by-sentence correction checks in parallel, preserving order safely.
 */
export class SessionCorrectionTracker {
  private analyzedKeys = new Set<string>();

  public reset(): void {
    this.analyzedKeys.clear();
  }

  public analyzeTurnSentences(
    turnId: string,
    turnText: string,
    options: TurnCorrectionRunnerOptions,
  ): Promise<void> {
    const sentences = splitTranscriptIntoSentences(turnText);
    const jobs: Promise<void>[] = [];

    sentences.forEach((sentence, idx) => {
      if (!isAnalyzableSentence(sentence)) return;
      const dedupKey = `${turnId}::${idx}::${sentence.toLowerCase()}`;
      if (this.analyzedKeys.has(dedupKey)) return;
      this.analyzedKeys.add(dedupKey);

      const sentenceId = `${turnId}_s${idx}`;
      const job = analyzeSpokenSentenceAsync({
        sentence,
        sentenceId,
        userId: options.userId,
        idToken: options.idToken,
        context: options.context,
        signal: options.signal,
      }).then((correction) => {
        if (correction && !options.signal?.aborted) {
          options.onSentenceAnalyzed(correction);
        }
      });

      jobs.push(job);
    });

    return Promise.all(jobs).then(() => undefined);
  }
}
