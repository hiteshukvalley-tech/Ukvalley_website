import { randomUUID } from "node:crypto";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { isApplicationStatus, type ApplicationStatus } from "@/lib/applications-validation";
import { MAX_RETRIES, nextRetryAt, retryable, type EmailRetry } from "@/lib/email-retry";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";

// A log of every Careers email: the HR notice and the applicant's thank-you
// sent when someone applies, and the hiring-status emails HR sends from the
// admin. One line per email, sent or failed. Shown in Admin → Careers →
// Email logs. Server-only.

const COLLECTION = "emailLogs";

export const EMAIL_KINDS = [
  "application-hr", "application-thanks", "status", "manual", "chat", "booking-invite", "booking-reminder", "booking-update", "interviewer-invite", "reminder",
  // AI interview emails (GrowthValley's names), logged by the AI interview side with recordEmail.
  "ai_invite", "ai_reminder", "ai_update", "ai_hr_notice", "ai_completed", "ai_decision", "ai_digest",
] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

export const emailKindLabel: Record<EmailKind, string> = {
  "application-hr": "New application (to HR)",
  "application-thanks": "Thank-you (to applicant)",
  status: "Status update (to applicant)",
  manual: "Manual email",
  chat: "Chat message",
  "booking-invite": "Round 2 booking link",
  "booking-reminder": "Round 2 booking reminder",
  "booking-update": "Round 2 booking update",
  "interviewer-invite": "Calendar invite (to interviewer)",
  reminder: "Interview reminder",
  ai_invite: "AI interview invitation",
  ai_reminder: "AI interview reminder",
  ai_update: "AI interview update",
  ai_hr_notice: "AI interview notice (to HR)",
  ai_completed: "AI interview received (to applicant)",
  ai_decision: "AI interview decision (to applicant)",
  ai_digest: "AI interview daily digest (to HR)",
};

/** Labels of the details stored with an email (the Email logs reader), as GrowthValley. */
export const EMAIL_DETAIL_LABELS: Record<string, string> = {
  interviewDate: "Interview date", interviewTime: "Interview time", interviewMode: "Mode", interviewVenue: "Venue / link", interviewRound: "Round",
  interviewAgenda: "Agenda", rescheduleReason: "Reason for rescheduling", joiningDate: "Joining date", reportingTime: "Reporting time",
  workLocation: "Work location", joiningTime: "Joining time", reportingTo: "Reporting to",
};

/** Kinds that went to HR or interviewers, not to the applicant (left out of the applicant's chat). */
const NOT_TO_APPLICANT: EmailKind[] = ["application-hr", "interviewer-invite", "reminder", "ai_hr_notice", "ai_digest"];

export const isEmailKind = (v: unknown): v is EmailKind => typeof v === "string" && (EMAIL_KINDS as readonly string[]).includes(v);

export type EmailLog = {
  id: string;
  kind: EmailKind;
  /** the address the email went to */
  to: string;
  subject: string;
  /** the application it is about; empty for a manual email to someone without one */
  applicationId: string;
  applicantName: string;
  applicantEmail: string;
  position: string;
  /** the application status the email was about */
  status: ApplicationStatus;
  result: "sent" | "failed";
  /** why it failed */
  error?: string;
  /** the admin who sent it (status emails); empty for automatic ones */
  sentBy: string;
  /** what HR wrote (message and closing), shown in the chat; missing on older lines */
  body?: string;
  /** the email's details (interview date, time, mode, venue / link, round, agenda, reschedule reason…), shown in the reader */
  details?: Record<string, string>;
  /**
   * Failed AI interview emails are sent again automatically (10 min, 1 h, 6 h later; up to 3 tries,
   * GrowthValley's EmailLog.retry). Kept on the first failed line; each try is its own line
   * (details.retryOf = this line). email-retry.ts.
   */
  retry?: EmailRetry;
  at: Date;
};

/** Plain text details only (no objects), trimmed and capped. */
function cleanDetails(d: unknown): Record<string, string> | undefined {
  if (!d || typeof d !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(d as Record<string, unknown>).slice(0, 40)) {
    if (v === null || v === undefined || typeof v === "object") continue;
    const t = String(v).trim();
    if (t) out[k.slice(0, 60)] = t.slice(0, 1000);
  }
  return Object.keys(out).length ? out : undefined;
}

type Doc = Omit<EmailLog, "id"> & { _id: string };

// Indexes for Email logs (newest first, per applicant, sent/failed tabs) and the retry check, created
// once per server start in the background; a failure only costs speed and is tried again next start.
const gIdx = globalThis as unknown as { _emailLogIndexes?: Promise<void> };
function ensureIndexes() {
  gIdx._emailLogIndexes ??= (async () => {
    const c = getDb().collection<Doc>(COLLECTION);
    await Promise.all([
      c.createIndex({ at: -1 }),
      c.createIndex({ applicationId: 1, at: -1 }),
      c.createIndex({ result: 1, at: -1 }),
      c.createIndex({ result: 1, "retry.nextAt": 1 }),
      // The type filter on Email logs (QA #45: the page was slow).
      c.createIndex({ kind: 1, at: -1 }),
    ]);
  })().catch((e) => console.error("[email-logs] could not create indexes:", e instanceof Error ? e.message : e));
}
const col = () => {
  ensureIndexes();
  return getDb().collection<Doc>(COLLECTION);
};

export type LogEmailOptions = {
  /** the line's id (the "notify" job gives the first try of an email a known id); taken only when free */
  id?: string;
  /** a failed email the email log's minute check sends again (email-retries.ts), when retryable */
  autoRetry?: boolean;
  /** a retry state to store as it is (the "notify" job's own retries) */
  retry?: EmailRetry;
};

/**
 * Adds a line to the log and returns its id (null when it could not be written). Never throws:
 * a missing log line must not fail an email.
 */
export async function logEmail(entry: Omit<EmailLog, "id" | "at">, opts: LogEmailOptions = {}): Promise<string | null> {
  if (!hasDatabaseUrl()) return null;
  try {
    const { details, retry: _ignored, ...rest } = entry;
    void _ignored;
    const kept = cleanDetails(details);
    const now = new Date();
    const retry: EmailRetry | undefined =
      opts.retry ?? (opts.autoRetry && entry.result === "failed" && retryable({ kind: entry.kind, to: entry.to, details: kept }) ? { count: 0, nextAt: nextRetryAt(0, now), done: false } : undefined);
    const doc = {
      ...rest,
      error: entry.error?.slice(0, 500),
      ...(entry.body ? { body: entry.body.slice(0, 12000) } : {}),
      ...(kept ? { details: kept } : {}),
      ...(retry ? { retry } : {}),
      at: now,
    };
    let id = opts.id || randomUUID();
    try {
      await col().insertOne({ _id: id, ...doc });
    } catch (e) {
      // The known id is taken (the same email tried again after HR's "Send again"): a new line.
      if (!opts.id || (e as { code?: number })?.code !== 11000) throw e;
      id = randomUUID();
      await col().insertOne({ _id: id, ...doc });
    }
    if (entry.result === "sent") await stopEarlierRetries(id, entry.kind, kept);
    return id;
  } catch (e) {
    console.error("[email-logs] Could not log an email:", e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * This AI interview email went out (HR's resend, a new invitation, a retry): earlier failed copies
 * of the same email stop being retried, so the candidate doesn't get it two or three times (GrowthValley).
 */
async function stopEarlierRetries(id: string, kind: EmailKind, details: Record<string, string> | undefined) {
  if (!kind.startsWith("ai_") || !details?.aiInterview) return;
  await col()
    .updateMany(
      { _id: { $ne: id }, kind, "details.aiInterview": details.aiInterview, ...(details.type ? { "details.type": details.type } : {}), result: "failed", retry: { $exists: true }, "retry.done": { $ne: true } },
      { $set: { "retry.done": true, "retry.nextAt": null } }
    )
    .catch(() => {});
}

/**
 * Records one email in the log (sent or failed), with its details: the entry point for every
 * part of the panel that sends email (the AI interview emails use the "ai_*" kinds). Never throws.
 * Returns the line's id (null when it could not be written).
 */
export function recordEmail(
  entry: Omit<EmailLog, "id" | "at" | "sentBy" | "status" | "applicantName" | "applicantEmail" | "position" | "applicationId"> & Partial<Pick<EmailLog, "sentBy" | "status" | "applicantName" | "applicantEmail" | "position" | "applicationId">>,
  opts: LogEmailOptions = {}
): Promise<string | null> {
  return logEmail({
    sentBy: "", status: "new", applicantName: "", applicantEmail: "", position: "", applicationId: "",
    ...entry,
  }, opts);
}

// --- automatic retries (email-retry.ts) ---------------------------------------------------------

/** The retry state of one line, or null (no line, no retries). */
export async function getEmailRetry(id: string): Promise<EmailRetry | null> {
  if (!hasDatabaseUrl() || !id) return null;
  try {
    return (await col().findOne({ _id: id }, { projection: { retry: 1 } }))?.retry ?? null;
  } catch {
    return null;
  }
}

/** Whether a line with this id is in the log. Never throws (false on an error). */
export async function emailLogExists(id: string): Promise<boolean> {
  if (!hasDatabaseUrl() || !id) return false;
  try {
    return !!(await col().findOne({ _id: id }, { projection: { _id: 1 } }));
  } catch {
    return false;
  }
}

/** Replaces the retry state of one line. Never throws. */
export async function setEmailRetry(id: string, retry: EmailRetry): Promise<void> {
  if (!hasDatabaseUrl() || !id) return;
  await col().updateOne({ _id: id }, { $set: { retry } }).catch(() => {});
}

/** Failed lines whose next try (by the email log's minute check, not the job) is due, oldest first. */
export async function dueEmailRetries(now = new Date(), limit = 20): Promise<EmailLog[]> {
  if (!hasDatabaseUrl()) return [];
  const docs = await col()
    .find({ result: "failed", "retry.byJob": { $ne: true }, "retry.done": { $ne: true }, "retry.count": { $lt: MAX_RETRIES }, "retry.nextAt": { $lte: now } })
    .sort({ "retry.nextAt": 1 })
    .limit(limit)
    .toArray();
  return docs.map(({ _id, ...rest }) => ({ ...rest, id: _id }));
}

/**
 * Claims a due line for one try (atomic: its next try is moved an hour out of reach, so a second
 * server or an overlapping tick can't send it too). False when someone else claimed it first.
 */
export async function claimEmailRetry(log: EmailLog, now = new Date()): Promise<boolean> {
  if (!log.retry) return false;
  const r = await col().updateOne(
    { _id: log.id, "retry.count": log.retry.count, "retry.nextAt": log.retry.nextAt },
    { $set: { "retry.nextAt": new Date(now.getTime() + 60 * 60 * 1000), "retry.lastAt": now } }
  );
  return r.modifiedCount === 1;
}

export type EmailLogCounts = { all: number; sent: number; failed: number };

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** India has no daylight saving, so a day always starts at 00:00 +05:30. */
const dayStart = (day: string) => new Date(`${day}T00:00:00+05:30`);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Per-column filters from the table header; text ones match anywhere, ignoring case. */
export type EmailLogColumns = {
  name?: string;
  email?: string;
  position?: string;
  subject?: string;
  to?: string;
  sentBy?: string;
  /** an application status, matched exactly */
  status?: string;
};

const COLUMN_FIELDS = {
  name: "applicantName",
  email: "applicantEmail",
  position: "position",
  subject: "subject",
  to: "to",
  sentBy: "sentBy",
} as const;

/** The admin list, newest first, with sent / failed counts for the other filters. */
export async function listEmailLogs(query: {
  q?: string;
  kind?: string;
  result?: string;
  /** one day, YYYY-MM-DD in India time */
  date?: string;
  columns?: EmailLogColumns;
  page?: number;
  pageSize?: number;
}): Promise<{ items: EmailLog[]; total: number; counts: EmailLogCounts; dbError?: string }> {
  const empty = { all: 0, sent: 0, failed: 0 };
  if (!hasDatabaseUrl()) return { items: [], total: 0, counts: empty, dbError: "MONGODB_URI is not set." };

  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
  const page = Math.max(1, query.page ?? 1);
  const base: Record<string, unknown> = {};
  if (isEmailKind(query.kind)) base.kind = query.kind;
  if (query.date) base.at = { $gte: dayStart(query.date), $lt: new Date(dayStart(query.date).getTime() + DAY_MS) };
  const needle = query.q?.trim();
  if (needle) {
    const rx = { $regex: escapeRegex(needle.slice(0, 100)), $options: "i" };
    base.$or = [{ applicantName: rx }, { applicantEmail: rx }, { to: rx }, { subject: rx }, { position: rx }];
  }
  const columns: Record<string, unknown>[] = [];
  for (const [key, field] of Object.entries(COLUMN_FIELDS)) {
    const v = query.columns?.[key as keyof typeof COLUMN_FIELDS]?.trim();
    // Emails sent when someone applies have no sender; the table shows them as "Automatic".
    if (v && key === "sentBy" && v.length >= 4 && "automatic".startsWith(v.toLowerCase())) columns.push({ sentBy: "" });
    else if (v) columns.push({ [field]: { $regex: escapeRegex(v.slice(0, 100)), $options: "i" } });
  }
  if (isApplicationStatus(query.columns?.status)) columns.push({ status: query.columns.status });
  if (columns.length) base.$and = columns;
  const filter: Record<string, unknown> = { ...base };
  if (query.result === "sent" || query.result === "failed") filter.result = query.result;

  try {
    // One page, without the email bodies (the reader loads one with getEmailLog); the total comes
    // from the same per-result counts the tabs show, so the collection is counted once (QA #45).
    const [docs, byResult] = await Promise.all([
      col().find(filter, { projection: { body: 0 } }).sort({ at: -1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
      col().aggregate<{ _id: string; n: number }>([{ $match: base }, { $group: { _id: "$result", n: { $sum: 1 } } }]).toArray(),
    ]);
    const counts = { ...empty };
    for (const g of byResult) {
      if (g._id === "sent" || g._id === "failed") counts[g._id] = g.n;
      counts.all += g.n;
    }
    const total = query.result === "sent" || query.result === "failed" ? counts[query.result] : counts.all;
    // An older row without the applicant's address: the recipient is the applicant, except on
    // the HR notice (as GrowthValley), so its Email / Chat buttons still work.
    return {
      items: docs.map(({ _id, ...rest }) => ({ ...rest, id: _id, applicantEmail: rest.applicantEmail || (!NOT_TO_APPLICANT.includes(rest.kind) ? rest.to ?? "" : "") })),
      total,
      counts,
    };
  } catch (e) {
    return { items: [], total: 0, counts: empty, dbError: e instanceof Error ? e.message : "Could not read the email logs." };
  }
}

/**
 * Every email sent to one applicant (by address, ignoring case), oldest first:
 * the HR side of their chat in Admin → Careers → Email logs. The HR notice
 * about their application went to HR, not to them, so it is left out.
 */
export async function listConversationEmails(email: string): Promise<{ items: EmailLog[]; dbError?: string }> {
  if (!hasDatabaseUrl()) return { items: [], dbError: "MONGODB_URI is not set." };
  const address = email.trim().slice(0, 200);
  if (!address) return { items: [] };
  try {
    const docs = await col()
      .find({
        applicantEmail: { $regex: `^${escapeRegex(address)}$`, $options: "i" },
        // Emails to HR and to the interviewers are not part of the conversation.
        $or: [{ kind: { $nin: NOT_TO_APPLICANT } }, { kind: "reminder", to: { $regex: `^${escapeRegex(address)}$`, $options: "i" } }],
      })
      .sort({ at: 1 })
      .limit(300)
      .toArray();
    return { items: docs.map(({ _id, ...rest }) => ({ ...rest, id: _id })) };
  } catch (e) {
    return { items: [], dbError: e instanceof Error ? e.message : "Could not read the emails." };
  }
}

/** Every email logged about one application, newest first (the application page's timeline). */
export async function listApplicationEmails(applicationId: string): Promise<EmailLog[]> {
  if (!hasDatabaseUrl() || !applicationId) return [];
  try {
    const docs = await col().find({ applicationId }).sort({ at: -1 }).limit(300).toArray();
    return docs.map(({ _id, ...rest }) => ({ ...rest, id: _id }));
  } catch {
    return [];
  }
}

/** One logged email (the Email logs reader), or null. */
export async function getEmailLog(id: string): Promise<EmailLog | null> {
  if (!hasDatabaseUrl() || !id) return null;
  try {
    const doc = await col().findOne({ _id: String(id) });
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { ...rest, id: _id };
  } catch {
    return null;
  }
}
