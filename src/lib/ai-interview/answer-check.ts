// Spoken vs final answer (port of GrowthValley's utils/answerCheck.js). The
// candidate may speak (speech-to-text writes the words into the answer box)
// and then type or correct. We keep what was heard and measure how much of the
// final answer was NOT in it: small corrections are normal (speech-to-text
// makes mistakes), but an answer that is mostly typed after speaking, or
// replaced by other text, is worth a look by HR. Pure: no imports.

/** How the answer was given: spoken, typed, or spoken and then typed / corrected. */
export type AnswerSource = "speech" | "typed" | "mixed";
export const isAnswerSource = (v: unknown): v is AnswerSource => v === "speech" || v === "typed" || v === "mixed";

const words = (s: string | null | undefined) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Share (0–100) of the final answer's words that were not heard by speech-to-text. */
export function typedShareOf(spoken: string, answer: string): number {
  const final = words(answer);
  if (!final.length) return 0;
  const heard = new Map<string, number>();
  for (const w of words(spoken)) heard.set(w, (heard.get(w) ?? 0) + 1);
  let extra = 0;
  for (const w of final) {
    const n = heard.get(w) ?? 0;
    if (n > 0) heard.set(w, n - 1);
    else extra += 1;
  }
  return Math.round((extra / final.length) * 100);
}

// Thresholds for the "answer mostly typed or rewritten after speaking" warning.
export const REWRITE_MIN_WORDS = 20; // short answers are never flagged
export const REWRITE_MIN_EXTRA = 15; // at least this many words not spoken
export const REWRITE_SHARE = 50; // and at least half of the final answer

export type SpokenCheck = { typedShare: number; extraWords: number; rewritten: boolean; typedOnly?: true };

/**
 * { typedShare, rewritten, extraWords } for an answer given with speech
 * ("speech" or "mixed"). Answers where nothing was heard return null (nothing
 * to compare), except a long answer typed without speaking while
 * speech-to-text worked in this interview (`speechWorked`: another answer was
 * spoken): it is judged like an answer that is 100% typed, so typing
 * everything is not a way around the warning. Candidates whose browser can't
 * do speech, or who were allowed a written interview, are never flagged for typing.
 */
export function compareSpoken(spoken: string, answer: string, source: AnswerSource, { speechWorked = false } = {}): SpokenCheck | null {
  if (source === "typed" && speechWorked && !String(spoken ?? "").trim()) {
    const final = words(answer).length;
    return { typedShare: 100, extraWords: final, typedOnly: true, rewritten: final >= REWRITE_MIN_WORDS && final >= REWRITE_MIN_EXTRA };
  }
  if ((source !== "speech" && source !== "mixed") || !String(spoken ?? "").trim()) return null;
  const final = words(answer).length;
  const typedShare = typedShareOf(spoken, answer);
  const extraWords = Math.round((typedShare / 100) * final);
  return { typedShare, extraWords, rewritten: final >= REWRITE_MIN_WORDS && extraWords >= REWRITE_MIN_EXTRA && typedShare >= REWRITE_SHARE };
}

/** The note on an answer_rewritten flag (GrowthValley's wording). */
export function rewrittenNote(check: SpokenCheck, number: number, followUp: boolean): string {
  return `Question ${number}${followUp ? " (follow-up)" : ""}: ${
    check.typedOnly ? `typed without speaking (${check.extraWords} words), although other answers were spoken` : `${check.typedShare}% of the answer was not in what was spoken`
  }`;
}
