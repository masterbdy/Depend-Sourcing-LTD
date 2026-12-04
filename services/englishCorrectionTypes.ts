export type EnglishMistakeCategory =
  | 'grammar'
  | 'tense'
  | 'article'
  | 'preposition'
  | 'word_choice'
  | 'spelling'
  | 'sentence_structure';

export interface EnglishMistakeItem {
  type: EnglishMistakeCategory;
  label: string;
  incorrectPart: string;
  correction: string;
}

export interface EnglishSentenceCorrection {
  sentenceId: string;
  originalSentence: string;
  hasMistake: boolean;
  isLowConfidenceAsr: boolean;
  asrNote?: string;
  correctedSentence: string;
  mistakes: EnglishMistakeItem[];
  explanation: string;
  naturalExpression?: string;
}

const FILLER_REGEX = /^(?:um+|uh+|ah+|er+|hmm+|mm+|oh+|yeah+|yep+|okay+|ok|yes|no|hi|hey|hello|thanks|thank you|sure|right|bye|goodbye)[.!?\s]*$/i;

/**
 * Strips punctuation/casing differences to detect whether a correction
 * actually changed words/grammar vs merely adding capitalization or a period.
 */
export function normalizeForComparison(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/['’]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether a spoken transcript segment is a complete-enough sentence/clause
 * to warrant grammar analysis, avoiding false errors on 1-2 word fragments or fillers.
 */
export function isAnalyzableSentence(sentence: string): boolean {
  const cleaned = String(sentence || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 8) return false;
  if (FILLER_REGEX.test(cleaned)) return false;

  const withoutFillers = cleaned
    .replace(/\b(?:um+|uh+|ah+|er+|hmm+)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = withoutFillers.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w));
  if (words.length < 3) return false;

  // Reject dangling incomplete trailing conjunctions/prepositions when clearly cut off
  if (/^(?:and|but|or|because|so|if|when|the|a|an|to|for|with)$/i.test(words[words.length - 1]) && !/[.?!]$/.test(cleaned)) {
    return false;
  }

  return true;
}

/**
 * Splits a multi-sentence spoken transcript cleanly into individual sentences
 * for sentence-by-sentence correction.
 */
export function splitTranscriptIntoSentences(text: string): string[] {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return [];

  // Split after sentence-ending punctuation followed by whitespace
  const rawParts = normalized
    .split(/(?<=[.!?])\s+|\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (rawParts.length === 0) return [];
  return rawParts;
}
