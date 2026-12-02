// Settings → Automatic file clean-up (GrowthValley's fileCleanupService / FileCleanupSettings):
// rules such as "Rejected → delete the résumé and the AI interview recordings 7 days later".
// Client-safe (no database code): the form, the server and the tests share these rules.
//
// Only the FILES are deleted. The application, its notes, emails, the AI interview transcript,
// scores and report all stay. The application shows "The resume was deleted automatically on …",
// and the interview keeps "Deleted …: <reason>".
//
// OFF by default, as in GrowthValley: nothing is deleted until HR adds rules, switches the
// clean-up on and saves.

import { APPLICATION_STATUSES, applicationStatusLabel, type ApplicationStatus } from "./applications-validation.ts";

export const CLEANUP_WHAT = ["resumes", "recordings", "both"] as const;
export type CleanupWhat = (typeof CLEANUP_WHAT)[number];
export const MIN_DAYS = 1;
export const MAX_DAYS = 3650;
export const MAX_RULES = 20;
/** Per rule and run: a big first run is spread over several runs (every 6 hours). */
export const CLEANUP_BATCH = 200;
export const CLEANUP_EVERY_MS = 6 * 3600_000;
/** The first run after the server starts. */
export const CLEANUP_FIRST_MS = 2 * 60_000;
/**
 * GrowthValley also runs the clean-up 2 minutes after every start-up, besides every 6 hours. Servers
 * starting within the same 10 minutes share one start-up run (one job id, file-jobs.ts).
 */
export const CLEANUP_BOOT_WINDOW_MS = 10 * 60_000;
/** A scheduled run is skipped when a run finished less than this long ago (no double runs). */
export const CLEANUP_MIN_GAP_MS = 30 * 60_000;

/** The job id of the start-up run of a server started at `startedAt` (the same for servers starting together). */
export const cleanupBootJobId = (startedAt: number) => `file_cleanup:boot:${Math.floor(startedAt / CLEANUP_BOOT_WINDOW_MS)}`;

/** Whether the start-up run is still to be scheduled: only in the first minutes after start-up. */
export const cleanupBootDue = (startedAt: number, now: number) => now < startedAt + CLEANUP_FIRST_MS + CLEANUP_BOOT_WINDOW_MS;

/** True when the last run (its time) was so recent that a scheduled run now would be a double run. */
export function cleanupRanRecently(lastRunAt: string | Date | null | undefined, now = Date.now()): boolean {
  if (!lastRunAt) return false;
  const t = new Date(lastRunAt).getTime();
  return Number.isFinite(t) && now - t >= 0 && now - t < CLEANUP_MIN_GAP_MS;
}
export const DAY_PRESETS = [7, 15, 30, 60, 90];
const DAY = 86_400_000;

export type CleanupRule = { id: string; enabled: boolean; what: CleanupWhat; statuses: ApplicationStatus[]; days: number };
export type CleanupRun = { at: string; by: string; resumes: number; recordings: number; errors: string[] };
export type CleanupView = {
  enabled: boolean;
  rules: CleanupRule[];
  lastRun: CleanupRun | null;
  updatedAt: string | null;
  updatedBy: string;
  statuses: { key: ApplicationStatus; label: string }[];
  limits: { minDays: number; maxDays: number; maxRules: number };
  /** false on a developer's PC with the live database: the live server runs the rules */
  runsHere: boolean;
};
export type CleanupPreview = {
  rules: { id: string; resumes: number; resumeBytes: number; recordings: number; recordingBytes: number }[];
  totals: { resumes: number; recordings: number; bytes: number };
};

export const WHAT_OPTIONS: { key: CleanupWhat; short: string }[] = [
  { key: "both", short: "Resume + recordings" },
  { key: "resumes", short: "Resume only" },
  { key: "recordings", short: "Recordings only" },
];
export const WHAT_TEXT: Record<CleanupWhat, string> = { both: "the resume and AI interview recordings", resumes: "the resume", recordings: "the AI interview recordings" };

export const statusLabelOf = (s: string) => applicationStatusLabel[s as ApplicationStatus] ?? s;
export const STATUS_OPTIONS = APPLICATION_STATUSES.map((key) => ({ key, label: applicationStatusLabel[key] }));

/** "Automatic clean-up: Rejected, On Hold for 7 days" — stored with each deleted file. */
export const ruleReason = (rule: Pick<CleanupRule, "statuses" | "days">) =>
  `Automatic clean-up: ${rule.statuses.map(statusLabelOf).join(", ")} for ${rule.days} day${rule.days === 1 ? "" : "s"}`;

/** "Rejected, On Hold or Selected". */
export const listText = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);

/** The rule in plain words for its card, or null when it is not complete yet. */
export function ruleSummary(rule: { what: CleanupWhat; statuses: string[]; days: number | "" }): string | null {
  const days = rule.days;
  if (!rule.statuses.length || typeof days !== "number" || !Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) return null;
  const labels = STATUS_OPTIONS.filter((s) => rule.statuses.includes(s.key)).map((s) => s.label);
  return `Delete ${WHAT_TEXT[rule.what]} ${days} day${days === 1 ? "" : "s"} after the status becomes ${listText(labels)}.`;
}

const randomId = () => {
  const b = new Uint8Array(4);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};

/**
 * Checks and tidies rules from the panel. Returns the clean rules, or one message per field
 * (`rules.0.days`…) so the form can show them next to the right box.
 */
export function normalizeRules(input: unknown, newId: () => string = randomId): { rules: CleanupRule[]; errors: Record<string, string> } {
  if (!Array.isArray(input)) return { rules: [], errors: { rules: "Rules must be a list" } };
  if (input.length > MAX_RULES) return { rules: [], errors: { rules: `At most ${MAX_RULES} rules` } };
  const errors: Record<string, string> = {};
  const seen = new Set<string>();
  const rules = input.map((raw, i): CleanupRule => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const what = String(r.what ?? "");
    if (!(CLEANUP_WHAT as readonly string[]).includes(what)) errors[`rules.${i}.what`] = "Choose resumes, recordings or both";
    const statuses = [...new Set((Array.isArray(r.statuses) ? r.statuses : []).map(String))];
    if (!statuses.length) errors[`rules.${i}.statuses`] = "Choose at least one status";
    const unknown = statuses.filter((s) => !(APPLICATION_STATUSES as readonly string[]).includes(s));
    if (unknown.length) errors[`rules.${i}.statuses`] = `Unknown status: ${unknown.join(", ")}`;
    const days = Number(r.days);
    if (!Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) errors[`rules.${i}.days`] = `Days must be a whole number from ${MIN_DAYS} to ${MAX_DAYS}`;
    let id = /^[0-9a-f]{8}$/.test(String(r.id ?? "")) ? String(r.id) : newId();
    while (seen.has(id)) id = newId();
    seen.add(id);
    return { id, enabled: r.enabled !== false, what: what as CleanupWhat, statuses: APPLICATION_STATUSES.filter((s) => statuses.includes(s)), days };
  });
  return { rules: Object.keys(errors).length ? [] : rules, errors };
}

export const doesResumes = (rule: Pick<CleanupRule, "what">) => rule.what === "resumes" || rule.what === "both";
export const doesRecordings = (rule: Pick<CleanupRule, "what">) => rule.what === "recordings" || rule.what === "both";

const cutoffOf = (rule: Pick<CleanupRule, "days">, now: Date) => new Date(now.getTime() - rule.days * DAY);

/**
 * Applications whose status matches the rule and was set at least `days` days ago (older records
 * without statusChangedAt: their last update, else when they applied).
 */
export function dueFilter(rule: Pick<CleanupRule, "statuses" | "days">, now = new Date()) {
  const cutoff = cutoffOf(rule, now);
  return {
    status: { $in: rule.statuses },
    $or: [
      { statusChangedAt: { $lte: cutoff } },
      { statusChangedAt: { $exists: false }, updatedAt: { $lte: cutoff } },
      { statusChangedAt: { $exists: false }, updatedAt: { $exists: false }, createdAt: { $lte: cutoff } },
    ],
  };
}

/** A résumé still stored (a résumé HR uploaded again later counts from that upload). */
export function resumeDueFilter(rule: Pick<CleanupRule, "days">, now = new Date()) {
  const cutoff = cutoffOf(rule, now);
  return { "resume.fileId": { $nin: [null, ""] }, $and: [{ $or: [{ "resume.uploadedAt": { $exists: false } }, { "resume.uploadedAt": { $lte: cutoff } }] }] };
}

/** Interviews whose recording ended (never one still being recorded) and started before the cut-off. */
export const FINISHED_INTERVIEW = ["completed", "missed", "expired", "cancelled"] as const;
export function recordingDueFilter(rule: Pick<CleanupRule, "days">, appIds: string[], now = new Date()) {
  return {
    applicationId: { $in: appIds },
    status: { $in: [...FINISHED_INTERVIEW] },
    "recording.chunks": { $gt: 0 },
    "recording.deletedAt": { $exists: false },
    startedAt: { $lte: cutoffOf(rule, now) },
  };
}

/** Whether an application (as stored) still matches the rule now. */
export function appStillDue(app: { status: string; statusChangedAt?: Date | null; updatedAt?: Date | null; createdAt?: Date | null }, rule: Pick<CleanupRule, "statuses" | "days">, now = new Date()): boolean {
  if (!rule.statuses.includes(app.status as ApplicationStatus)) return false;
  const since = app.statusChangedAt ?? app.updatedAt ?? app.createdAt;
  return !!since && new Date(since).getTime() <= cutoffOf(rule, now).getTime();
}
