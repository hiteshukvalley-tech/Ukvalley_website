// GrowthValley's "Starts allowed" (its config.maxAttempts). Pure and import-free:
// the settings, the HR pages and the candidate room all use these rules.
//
//   - "Starts allowed" counts the first start: 1 to 3, 2 by default.
//   - Coming back after more than 15 minutes away uses a start; quick reloads and
//     short connection drops are free.
//   - With no start left the candidate can't continue (HR is told once).
//   - A new deadline gives fresh starts (one used when it had started, else none).
//
// Stored on the settings as `maxStarts`. The older Ukvalley setting `maxResumes`
// ("Resumes after interruption", 0–10) is migrated to `maxStarts = maxResumes + 1`
// (kept within 1–3) and still written alongside as `maxStarts - 1`, so code that
// reads `maxResumes` keeps working. On an interview the record's `resumes` counts
// the starts used after the first one.

export const STARTS_MIN = 1;
export const STARTS_MAX = 3;
export const STARTS_DEFAULT = 2;

/** Away longer than this since the last activity = an interruption (a new start). */
export const INTERRUPTION_MS = 15 * 60_000;

export const STARTS_HINT =
  "Starts allowed, counting the first one. Coming back after more than 15 minutes away uses a start; quick reloads are free. A new deadline gives fresh starts.";

const clampStarts = (n: number) => Math.min(STARTS_MAX, Math.max(STARTS_MIN, Math.round(n)));

/**
 * The setting's value for saved settings (the migration): `maxStarts` when it is saved,
 * else the old `maxResumes` + 1, else the default. Always 1–3.
 */
export function migrateStarts(saved: { maxStarts?: unknown; maxResumes?: unknown } | null | undefined): number {
  const starts = Number(saved?.maxStarts);
  if (saved?.maxStarts !== undefined && saved?.maxStarts !== null && Number.isFinite(starts)) return clampStarts(starts);
  const resumes = Number(saved?.maxResumes);
  if (saved?.maxResumes !== undefined && saved?.maxResumes !== null && Number.isFinite(resumes)) return clampStarts(resumes + 1);
  return STARTS_DEFAULT;
}

/**
 * Starts allowed for one interview (its frozen settings). An interview created before the
 * setting existed keeps what it was promised (`maxResumes` + 1, not cut down to 3).
 */
export function startsAllowedOf(config: { maxStarts?: number; maxResumes?: number } | null | undefined): number {
  if (typeof config?.maxStarts === "number" && Number.isFinite(config.maxStarts)) return Math.max(STARTS_MIN, Math.round(config.maxStarts));
  if (typeof config?.maxResumes === "number" && Number.isFinite(config.maxResumes)) return Math.max(STARTS_MIN, Math.round(config.maxResumes) + 1);
  return STARTS_DEFAULT;
}

type StartsInterview = {
  status: string;
  resumes: number;
  startedAt?: Date | string | null;
  lastActivityAt?: Date | string | null;
  config: { maxStarts?: number; maxResumes?: number };
};

/** Starts used so far, counting the first one (GrowthValley's `attempts`). */
export function startsUsedOf(i: Pick<StartsInterview, "resumes" | "startedAt">): number {
  return (i.startedAt ? 1 : 0) + Math.max(0, i.resumes || 0);
}

/** Starts still allowed (the welcome screen: 1 before the start = "You can start this interview once"). */
export function startsRemaining(i: Pick<StartsInterview, "resumes" | "startedAt" | "config">): number {
  return Math.max(0, startsAllowedOf(i.config) - startsUsedOf(i));
}

/**
 * Whether opening the interview now uses a start: the first start, or coming back to a started
 * interview after more than 15 minutes away. A quick reload or a short drop is free.
 */
export function openingUsesStart(i: Pick<StartsInterview, "status" | "startedAt" | "lastActivityAt">, now = Date.now()): boolean {
  if (!i.startedAt) return true;
  if (i.status !== "in_progress" && i.status !== "interrupted") return false;
  const last = i.lastActivityAt ?? i.startedAt;
  return now - new Date(last).getTime() > INTERRUPTION_MS;
}

/** Opening it now is refused: it would use a start and none is left (GrowthValley's outOfStarts). */
export function outOfStarts(i: StartsInterview, now = Date.now()): boolean {
  return openingUsesStart(i, now) && startsRemaining(i) <= 0;
}

/** "attempt 2 of 3" (the interview page's Started row, GrowthValley's words). */
export function startsText(i: Pick<StartsInterview, "resumes" | "startedAt" | "config">): string {
  return `attempt ${startsUsedOf(i)} of ${startsAllowedOf(i.config)}`;
}

/** The record fields a new deadline resets (GrowthValley: fresh starts with the new deadline). */
export function freshStarts(): { set: { resumes: number }; unset: { resumeAlertAt: "" } } {
  return { set: { resumes: 0 }, unset: { resumeAlertAt: "" } };
}
