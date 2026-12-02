import type { Difficulty } from "./types";

// GrowthValley's "Match question difficulty to the expected salary" (settings
// `salaryDifficulty`, on by default). Pure: the question planner calls it with
// the job's salary range and the candidate's expected salary (same unit).
//   top third of the range, or above it → one level harder
//   bottom third                        → one level easier
//   middle third, no range or no amount  → the difficulty in Settings

const ORDER: Difficulty[] = ["easy", "medium", "hard"];

export function difficultyForSalary(
  base: Difficulty,
  expected: number | null | undefined,
  range: { min: number | null; max: number } | null | undefined,
  enabled = true
): { difficulty: Difficulty; reason: string | null } {
  if (!enabled || !range || !(range.max > 0) || typeof expected !== "number" || !Number.isFinite(expected) || expected <= 0) return { difficulty: base, reason: null };
  const min = range.min && range.min > 0 && range.min < range.max ? range.min : 0;
  const third = (range.max - min) / 3;
  const at = ORDER.indexOf(base);
  if (expected >= range.max - third) {
    const d = ORDER[Math.min(2, at + 1)];
    return { difficulty: d, reason: d === base ? null : `Expected salary in the top third of the range (or above it): questions one level harder (${d}).` };
  }
  if (expected < min + third) {
    const d = ORDER[Math.max(0, at - 1)];
    return { difficulty: d, reason: d === base ? null : `Expected salary in the bottom third of the range: questions one level easier (${d}).` };
  }
  return { difficulty: base, reason: null };
}
