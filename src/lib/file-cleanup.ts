import "server-only";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { deleteResumeFile, type ResumeRef } from "@/lib/resume-files";
import { fileJobsAllowed } from "@/lib/run-mode";
import {
  CLEANUP_BATCH, MAX_DAYS, MAX_RULES, MIN_DAYS, STATUS_OPTIONS, cleanupRanRecently, doesRecordings, doesResumes, dueFilter, normalizeRules, recordingDueFilter, resumeDueFilter, ruleReason,
  type CleanupPreview, type CleanupRule, type CleanupRun, type CleanupView,
} from "@/lib/file-cleanup-shared";

// Settings → Automatic file clean-up (GrowthValley's fileCleanupService). Server-only.
//
// HR sets rules such as "Rejected → delete résumé and AI interview recordings 7 days later". Each
// rule has: what to delete (résumés, recordings or both), the application statuses it applies to,
// and after how many days (counted from when the application got its current status).
//
// Only the FILES are deleted. The application, its notes, emails, the AI interview transcript,
// scores and report all stay. The application shows "The resume was deleted automatically on …",
// and the interview keeps "Deleted …: <reason>".
//
// OFF by default (GrowthValley ships it off too): nothing is deleted until HR adds rules, switches it
// on and saves. Runs every 6 hours in the background job queue (file-jobs.ts), never on a developer's
// PC that uses the shared database (the live server does it).

const ID = "fileCleanup";
type Doc = { _id: string; enabled?: boolean; rules?: CleanupRule[]; lastRun?: Omit<CleanupRun, "at"> & { at: Date | string }; updatedAt?: Date; updatedBy?: string; runningUntil?: Date };
const settings = () => getDb().collection<Doc>("settings");

export class CleanupError extends Error {
  constructor(message: string, readonly errors?: Record<string, string>, readonly status = 400) {
    super(message);
  }
}

export async function getCleanupSettings(): Promise<{ enabled: boolean; rules: CleanupRule[]; lastRun: CleanupRun | null; updatedAt: string | null; updatedBy: string }> {
  const doc = hasDatabaseUrl() ? await settings().findOne({ _id: ID }) : null;
  return {
    enabled: doc?.enabled === true,
    rules: doc?.rules ?? [],
    lastRun: doc?.lastRun ? { ...doc.lastRun, at: new Date(doc.lastRun.at).toISOString() } : null,
    updatedAt: doc?.updatedAt ? doc.updatedAt.toISOString() : null,
    updatedBy: doc?.updatedBy ?? "",
  };
}

/** Settings for the panel, with the status list for the form. */
export async function cleanupView(): Promise<CleanupView> {
  return {
    ...(await getCleanupSettings()),
    statuses: STATUS_OPTIONS,
    limits: { minDays: MIN_DAYS, maxDays: MAX_DAYS, maxRules: MAX_RULES },
    runsHere: fileJobsAllowed(),
  };
}

const clean = (rules: unknown) => {
  const r = normalizeRules(rules ?? []);
  if (Object.keys(r.errors).length) throw new CleanupError(Object.values(r.errors)[0], r.errors);
  return r.rules;
};

export async function saveCleanupSettings(input: { enabled: unknown; rules: unknown }, by: string): Promise<CleanupView> {
  const rules = clean(input.rules);
  await settings().updateOne({ _id: ID }, { $set: { enabled: input.enabled === true, rules, updatedAt: new Date(), updatedBy: String(by).slice(0, 200) } }, { upsert: true });
  return cleanupView();
}

type AppRow = { _id: string; status: string; resume: ResumeRef & { fileId: string; name: string; size: number; contentType?: string } };

/** Per interview with due recordings: { _id, app, bytes }. */
async function dueInterviews(rule: CleanupRule, now: Date, limit = 0) {
  const appIds = await getDb().collection<{ _id: string }>("applications").distinct("_id", dueFilter(rule, now));
  if (!appIds.length) return [];
  const cursor = getDb()
    .collection<{ _id: string; applicationId: string; recording?: { bytes?: number } }>("aiInterviews")
    .find(recordingDueFilter(rule, appIds as string[], now), { projection: { applicationId: 1, "recording.bytes": 1 } })
    .sort({ _id: 1 });
  if (limit) cursor.limit(limit);
  return (await cursor.toArray()).map((i) => ({ _id: i._id, app: i.applicationId, bytes: i.recording?.bytes ?? 0 }));
}

/** Applications whose résumé is due: { _id, bytes }. */
const dueResumes = (rule: CleanupRule, now: Date) =>
  getDb()
    .collection("applications")
    .aggregate<{ _id: string; bytes: number }>([{ $match: { ...dueFilter(rule, now), ...resumeDueFilter(rule, now) } }, { $project: { bytes: { $ifNull: ["$resume.size", 0] } } }])
    .toArray();

/**
 * What the rules would delete right now (nothing is deleted): per rule the number of résumés and of
 * interviews with recordings, and the total size. Totals count each file once, also when two rules
 * match the same application.
 */
export async function previewCleanup(rulesInput: unknown, now = new Date()): Promise<CleanupPreview> {
  const rules = clean(rulesInput);
  const out: CleanupPreview["rules"] = [];
  const allResumes = new Map<string, number>();
  const allInterviews = new Map<string, number>();
  for (const rule of rules) {
    const row = { id: rule.id, resumes: 0, resumeBytes: 0, recordings: 0, recordingBytes: 0 };
    if (doesResumes(rule)) {
      const rows = await dueResumes(rule, now);
      row.resumes = rows.length;
      row.resumeBytes = rows.reduce((n, r) => n + r.bytes, 0);
      if (rule.enabled) for (const r of rows) allResumes.set(String(r._id), r.bytes);
    }
    if (doesRecordings(rule)) {
      const rows = await dueInterviews(rule, now);
      row.recordings = rows.length;
      row.recordingBytes = rows.reduce((n, r) => n + r.bytes, 0);
      if (rule.enabled) for (const r of rows) allInterviews.set(String(r._id), r.bytes);
    }
    out.push(row);
  }
  const sum = (m: Map<string, number>) => [...m.values()].reduce((n, b) => n + b, 0);
  return { rules: out, totals: { resumes: allResumes.size, recordings: allInterviews.size, bytes: sum(allResumes) + sum(allInterviews) } };
}

/** Deletes one application's résumé file; the application keeps the name, size, date and reason. */
async function deleteOneResume(app: AppRow, rule: CleanupRule, now: Date): Promise<boolean> {
  const old = app.resume;
  // The record first (only while the rule still matches: status AND its day count), then the file:
  // if deleting the file fails, nothing points at it any more, it only takes space. updatedAt is not
  // touched: it is the day count of older applications and of "Needs action".
  const res = await getDb()
    .collection("applications")
    .updateOne(
      { _id: app._id as never, ...dueFilter(rule, now), "resume.fileId": old.fileId },
      { $set: { resume: { fileId: "", name: old.name, size: old.size, ...(old.contentType ? { contentType: old.contentType } : {}), deletedAt: now, deleteReason: ruleReason(rule).slice(0, 200) } } }
    );
  if (!res.modifiedCount) return false;
  await deleteResumeFile(old);
  return true;
}

/** Deletes the recording of one AI interview (if its application still matches the rule). */
async function deleteOneInterviewRecording(iv: { _id: string; app: string }, rule: CleanupRule, now: Date): Promise<boolean> {
  // Checked again right before deleting: HR may have changed the status since the run started.
  if (!(await getDb().collection("applications").findOne({ _id: iv.app as never, ...dueFilter(rule, now) }, { projection: { _id: 1 } }))) return false;
  const reason = ruleReason(rule).slice(0, 200);
  const { deleteInterviewRecording } = await import("@/lib/ai-interview/lifecycle");
  await deleteInterviewRecording(iv._id, "System", reason);
  return true;
}

/**
 * Applies every enabled rule once. `force` runs even when the switch is off (tests). Returns the run
 * ({ resumes, recordings, errors }). Refused on a developer's PC that uses the live database.
 */
export async function runCleanup({ now = new Date(), by = "System", force = false }: { now?: Date; by?: string; force?: boolean } = {}): Promise<CleanupRun> {
  if (!fileJobsAllowed()) throw new CleanupError("The clean-up runs only on the live server (this PC uses the live database).", undefined, 409);
  if (!hasDatabaseUrl()) throw new CleanupError("The database is not connected.", undefined, 503);
  // One run at a time across servers: a short lease in the settings document.
  const lease = await settings().updateOne(
    { _id: ID, $or: [{ runningUntil: { $exists: false } }, { runningUntil: { $lt: new Date() } }] } as never,
    { $set: { runningUntil: new Date(Date.now() + 30 * 60_000) } } as never
  );
  if (!lease.matchedCount && (await settings().findOne({ _id: ID }))) throw new CleanupError("The clean-up is already running. Try again in a few minutes.", undefined, 409);
  try {
    const s = await getCleanupSettings();
    const result: CleanupRun = { at: now.toISOString(), by, resumes: 0, recordings: 0, errors: [] };
    if (s.enabled || force) {
      for (const rule of s.rules.filter((r) => r.enabled)) {
        try {
          // Recordings first: listed before any résumé is deleted, so this run sees the same applications.
          const ivs = doesRecordings(rule) ? await dueInterviews(rule, now, CLEANUP_BATCH) : [];
          if (doesResumes(rule)) {
            const apps = await getDb()
              .collection<AppRow>("applications")
              .find({ ...dueFilter(rule, now), ...resumeDueFilter(rule, now) } as never, { projection: { resume: 1, status: 1 } })
              .sort({ statusChangedAt: 1 })
              .limit(CLEANUP_BATCH)
              .toArray();
            for (const app of apps) if (await deleteOneResume(app, rule, now)) result.resumes += 1;
          }
          for (const iv of ivs) if (await deleteOneInterviewRecording(iv, rule, now)) result.recordings += 1;
        } catch (err) {
          result.errors.push(`${ruleReason(rule)}: ${err instanceof Error ? err.message : err}`.slice(0, 300));
        }
      }
    }
    await settings().updateOne({ _id: ID }, { $set: { lastRun: { ...result, at: now } } }, { upsert: true });
    return result;
  } finally {
    await settings().updateOne({ _id: ID }, { $unset: { runningUntil: "" } } as never).catch(() => {});
  }
}

/**
 * The background run (file-jobs.ts: every 6 hours and 2 minutes after start-up): only when switched
 * on with an active rule, and not right after another run or while one is running (no double runs
 * when several servers start, or the start-up run meets the 6-hourly one).
 */
export async function scheduledCleanup(): Promise<void> {
  const s = await getCleanupSettings();
  if (!s.enabled || !s.rules.some((r) => r.enabled)) return;
  if (cleanupRanRecently(s.lastRun?.at)) return;
  let r: CleanupRun;
  try {
    r = await runCleanup();
  } catch (e) {
    if (e instanceof CleanupError && e.status === 409) return;
    throw e;
  }
  if (r.resumes || r.recordings || r.errors.length) {
    console.log(`File clean-up: ${r.resumes} resume(s), ${r.recordings} interview recording(s) deleted${r.errors.length ? `; ${r.errors.length} problem(s): ${r.errors.join(" | ")}` : ""}`);
  }
}
