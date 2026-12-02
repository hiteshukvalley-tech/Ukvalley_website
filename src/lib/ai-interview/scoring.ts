// Deterministic interview scoring (GrowthValley's aiInterviewEvaluation.js overallScore): the AI
// scores each criterion 0–10 and says whether the interview covered it; the server turns that into
// the overall score, pass / fail and the recommendation, so the same answers always give the same
// total. Pure and client-safe.

import type { Recommendation } from "./types.ts";

export type EvaluationOutcome = "pass" | "fail" | "insufficient";

export const evaluationOutcomeLabel: Record<EvaluationOutcome, string> = { pass: "Above passing", fail: "Below passing", insufficient: "Too few answers" };

/** One scored row: a criterion (or the weighted test), score 0–10. */
export type ScoreRow = { weight: number; assessed: boolean; score: number | null };

/**
 * { overall (integer 0–100), coverage (% of the weight covered), result, recommendation }.
 * Uncovered criteria are left out and the rest re-weighted; under 50% coverage the result is
 * "insufficient" (recommendation: hold). Otherwise pass / fail by the passing score, and
 * strongly recommended ≥ max(80, pass + 15), recommended ≥ pass, hold ≥ pass − 10, else not recommended.
 */
export function scoreInterview(rows: readonly ScoreRow[], passingScore = 60): { overall: number; coverage: number; result: EvaluationOutcome; recommendation: Recommendation } {
  const weighted = rows.filter((c) => c.weight > 0);
  const total = weighted.reduce((n, c) => n + c.weight, 0);
  const scored = weighted.filter((c) => c.assessed && typeof c.score === "number" && Number.isFinite(c.score));
  const scoredWeight = scored.reduce((n, c) => n + c.weight, 0);
  if (!total || !scoredWeight) return { overall: 0, coverage: 0, result: "insufficient", recommendation: "hold" };
  const ten = (s: number) => Math.min(10, Math.max(0, s));
  const overall = Math.round((scored.reduce((n, c) => n + (ten(c.score!) / 10) * c.weight, 0) / scoredWeight) * 100);
  const coverage = Math.round((scoredWeight / total) * 100);
  if (coverage < 50) return { overall, coverage, result: "insufficient", recommendation: "hold" };
  const result: EvaluationOutcome = overall >= passingScore ? "pass" : "fail";
  const recommendation: Recommendation =
    overall >= Math.max(80, passingScore + 15) ? "strongly_recommended" : overall >= passingScore ? "recommended" : overall >= passingScore - 10 ? "hold" : "not_recommended";
  return { overall, coverage, result, recommendation };
}

/** The outcome of a stored evaluation (older ones without `result`: from the score). */
export function outcomeOf(r: { overall: number; passingScore: number; result?: EvaluationOutcome } | null | undefined): EvaluationOutcome | null {
  if (!r) return null;
  return r.result ?? (r.overall >= r.passingScore ? "pass" : "fail");
}
