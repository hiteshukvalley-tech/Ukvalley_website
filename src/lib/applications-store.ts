import { randomUUID } from "node:crypto";
import { experienceValues, oneExtension, phoneKey, tidyName, tidyPhone } from "@/lib/applications-validation";
export { oneExtension };
import { ObjectId } from "mongodb";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import {
  APPLICATION_STATUSES, isApplicationStatus,
  type ApplicationInput, type ApplicationStatus,
} from "@/lib/applications-validation";
import type { SalaryFit } from "@/lib/salary-fit";
import { isNeedsActionKey, needsActionFilter } from "@/lib/needs-action-rules";
import type { AiListFilters, AiSummary } from "@/lib/applications-ai-shared";
import type { Stage } from "@/lib/applications-ai";
import { deleteResumeFile, openResumeFile, readResumeFile, resumeFileExists, saveResumeFile, storedResumeIdsOf } from "@/lib/resume-files";
import type { StoreId } from "@/lib/storage-shared";

// Job applications from the Careers page. Resumes are private files, only
// served to signed-in admins (/admin/applications/<id>/resume), saved where
// Settings → File storage says (resume-files.ts: MongoDB GridFS bucket
// "resumes" by default, the server disk, Amazon S3 or Cloudflare R2).

const COLLECTION = "applications";

export type Application = ApplicationInput & {
  id: string;
  /** slug of the open role it matched when submitted, if any */
  careerSlug: string | null;
  /** contentType: set for a Word file (HR's upload, or a DOC / DOCX from the Apply form); PDF otherwise */
  resume: {
    /** the file's key in its store ("" once the automatic clean-up deleted the file) */
    fileId: string;
    name: string;
    size: number;
    contentType?: string;
    /** where the file is (Settings → File storage); none = MongoDB */
    storage?: StoreId;
    /** the saved Cloudflare R2 set it was stored with */
    r2Set?: string;
    /** set when HR uploads (replaces) the resume in the panel */
    uploadedAt?: Date;
    /** deleted by the automatic file clean-up (Settings → Automatic file clean-up): when and why */
    deletedAt?: Date;
    deleteReason?: string;
  };
  /** how the expected salary fits the role's range (none: the role had no range) */
  salaryFit?: SalaryFit;
  /** the maximum the candidate accepted (expected salary above the range) */
  salaryCapAccepted?: number;
  /** every status change, oldest first (missing before 30 Nov 2026) */
  statusHistory?: StatusEvent[];
  /** when the current status was set (missing before 30 Nov 2026) */
  statusChangedAt?: Date;
  /** dated, signed notes (the older single `note` stays as it is) */
  noteLog?: NoteEntry[];
  /** calendar invites to the interviewers of the current interview */
  interviewCalendar?: InterviewCalendar;
  /** automatic reminder emails of the current interview (`key`: the interview time they were sent for) */
  interviewReminders?: { key: string; day?: Date; hour?: Date };
  /** every cancellation, oldest first (interviewCancelled is the latest) */
  interviewCancellations?: InterviewCancellation[];
  status: ApplicationStatus;
  /** internal note, never shown to the applicant */
  note: string;
  /** whether the HR notification / applicant thank-you emails went out */
  emails?: { hr?: boolean; applicant?: boolean };
  /** hiring-status emails HR sent the applicant from the admin, oldest first */
  statusEmails?: StatusEmailRecord[];
  /** HR cancelled the current interview (the latest interview entry, sent before `at`) */
  interviewCancelled?: InterviewCancellation;
  /** closed as a duplicate of this application from the same person (Repeat applicant → Close duplicates) */
  duplicateOf?: string;
  createdAt: Date;
  updatedAt?: Date;
};

export type StatusEmailRecord = {
  status: ApplicationStatus;
  subject: string;
  /** whether HR changed the default subject or message */
  edited: boolean;
  /** interview / joining details included in the email */
  details?: Record<string, string>;
  /** email of the admin who sent it */
  sentBy: string;
  sentAt: Date;
  /** false when HR saved the change (e.g. a reschedule) without emailing the applicant */
  emailed?: boolean;
};

export type InterviewCancellation = { at: Date; by: string; reason?: string };

/** How a status change was made (as GrowthValley): the page, a bulk change, a booking, the AI interview, automatic. */
export type StatusVia = "manual" | "bulk" | "booking" | "ai" | "system";
export type StatusEvent = { from: string; to: ApplicationStatus; by: string; via: StatusVia; at: Date };
export type NoteEntry = { id: string; text: string; by: string; byId: string; at: Date };
export type InterviewCalendar = {
  /** the event id, kept for every later change, so calendars move the event */
  uid: string;
  /** goes up with every change */
  sequence: number;
  /** interviewer addresses that hold the invite (lowercase) */
  invited: string[];
  lastSentAt?: Date;
  lastResult?: "sent" | "failed" | "partial";
  lastError?: string;
};

export const STATUS_HISTORY_MAX = 100;
export const NOTE_LOG_MAX = 200;
export const NOTE_TEXT_MAX = 1000;

/**
 * Update-pipeline stage that moves the status to `to` and, when it really
 * changes, adds the change to the history (who, how) and sets statusChangedAt.
 * `$status` is the value the record had at that moment, so two saves racing
 * each other are both recorded correctly.
 */
export function statusStage(to: ApplicationStatus, by: string, via: StatusVia, extra: Record<string, unknown> = {}) {
  const changed = { $ne: [{ $ifNull: ["$status", ""] }, to] };
  return {
    $set: {
      statusHistory: {
        $cond: [
          changed,
          {
            $slice: [
              {
                $concatArrays: [
                  { $ifNull: ["$statusHistory", []] },
                  [{ from: { $ifNull: ["$status", ""] }, to: { $literal: to }, by: { $literal: by.slice(0, 200) }, via: { $literal: via }, at: "$$NOW" }],
                ],
              },
              -STATUS_HISTORY_MAX,
            ],
          },
          "$statusHistory",
        ],
      },
      statusChangedAt: { $cond: [changed, "$$NOW", "$statusChangedAt"] },
      status: { $literal: to },
      updatedAt: "$$NOW",
      ...extra,
    },
  };
}

type ApplicationDoc = Omit<Application, "id"> & { _id: string };

const col = () => getDb().collection<ApplicationDoc>(COLLECTION);

// Shown tidy whatever was typed (QA): names and places all in small or capital letters get capitals,
// Indian mobiles one format ("+91 9265438214"), and résumés saved before the clean-up as "….pdf.pdf"
// with one extension. The saved data is not changed.
const toApplication = ({ _id, ...rest }: ApplicationDoc): Application => ({
  ...rest,
  ...(typeof rest.name === "string" ? { name: tidyName(rest.name) } : {}),
  ...(typeof rest.location === "string" ? { location: tidyName(rest.location) } : {}),
  ...(typeof rest.phone === "string" ? { phone: tidyPhone(rest.phone) } : {}),
  ...(rest.resume?.name ? { resume: { ...rest.resume, name: oneExtension(rest.resume.name) } } : {}),
  id: _id,
});

const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT = 3;
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Strips any path and control characters from an uploaded file name; keeps its extension (`ext`). */
function cleanName(raw: string, ext = ".pdf"): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const name = oneExtension(base.replace(/[\u0000-\u001f\u007f"]/g, "").trim().slice(0, 120));
  return name.toLowerCase().endsWith(ext) ? name : `resume${ext}`;
}

/**
 * Whether this email may apply now: not the same role twice in a day, and at most 3 an hour.
 * The Apply route runs it under withEmailLock, so two submissions from one email at the same
 * moment can't both pass it (in one server process).
 */
export async function checkApplicationLimits(email: string, position: string): Promise<"ok" | "duplicate" | "limited"> {
  const now = Date.now();
  const recent = await col()
    .find({ email, createdAt: { $gte: new Date(now - DUPLICATE_WINDOW_MS) } })
    .project<{ position: string; createdAt: Date }>({ position: 1, createdAt: 1 })
    .toArray();
  if (recent.some((r) => r.position.toLowerCase() === position.toLowerCase())) return "duplicate";
  if (recent.filter((r) => now - r.createdAt.getTime() < RATE_WINDOW_MS).length >= RATE_LIMIT) return "limited";
  return "ok";
}

/** Saves the resume and the application. Returns the new application. */
export async function createApplication(
  input: ApplicationInput & { careerSlug: string | null; salaryFit?: SalaryFit; salaryCapAccepted?: number },
  resume: { bytes: Uint8Array; name: string; ext?: string; contentType?: string }
): Promise<Application> {
  const contentType = resume.contentType ?? "application/pdf";
  const name = cleanName(resume.name, resume.ext ?? ".pdf");
  const file = await saveResumeFile(resume.bytes, { name, contentType });

  const doc: ApplicationDoc = {
    _id: randomUUID(),
    ...input,
    // One format whatever was typed (the Apply route tidies too; this covers every other caller).
    name: tidyName(input.name),
    location: tidyName(input.location),
    phone: tidyPhone(input.phone),
    resume: { ...file, name, size: resume.bytes.length, ...(contentType !== "application/pdf" ? { contentType } : {}) },
    status: "new",
    note: "",
    createdAt: new Date(),
  };
  try {
    await col().insertOne(doc);
  } catch (e) {
    await deleteResumeFile(doc.resume);
    throw e;
  }
  return toApplication(doc);
}

export async function markEmailsSent(id: string, sent: { hr: boolean; applicant: boolean }) {
  await col().updateOne({ _id: id }, { $set: { emails: sent } });
}

/** Adds a sent hiring-status email to the application's history. */
export async function recordStatusEmail(id: string, entry: StatusEmailRecord) {
  await col().updateOne({ _id: id }, { $push: { statusEmails: entry } });
}

/**
 * Saves a new interview date for the applicant (Reschedule on the interviews
 * lists): sets the status to "Interview Rescheduled", adds the new details as
 * the latest interview entry and lifts an earlier cancellation. Returns false
 * when the application no longer exists.
 */
export async function rescheduleInterview(id: string, entry: StatusEmailRecord, by = entry.sentBy): Promise<boolean> {
  const res = await col().updateOne({ _id: id }, [
    statusStage("rescheduled", by, "manual", {
      statusEmails: { $concatArrays: [{ $ifNull: ["$statusEmails", []] }, [{ $literal: entry }]] },
    }),
    { $unset: "interviewCancelled" },
  ]);
  return res.matchedCount > 0;
}

/**
 * Saves interview details typed under the status without emailing the
 * applicant (as GrowthValley's quick interview fields): the new interview
 * entry, with the status. Lifts an earlier cancellation.
 */
export async function saveInterviewEntry(id: string, entry: StatusEmailRecord, by: string, via: StatusVia = "manual"): Promise<boolean> {
  const res = await col().updateOne({ _id: id }, [
    statusStage(entry.status, by, via, {
      statusEmails: { $concatArrays: [{ $ifNull: ["$statusEmails", []] }, [{ $literal: entry }]] },
    }),
    { $unset: "interviewCancelled" },
  ]);
  return res.matchedCount > 0;
}

/** Saves the calendar-invite state of the current interview. */
export async function setInterviewCalendar(id: string, calendar: InterviewCalendar) {
  await col().updateOne({ _id: id }, { $set: { interviewCalendar: calendar } });
}

/** Cancels the applicant's current interview. Returns false when the application no longer exists. */
export async function cancelInterview(id: string, cancellation: InterviewCancellation): Promise<boolean> {
  const res = await col().updateOne(
    { _id: id },
    { $set: { interviewCancelled: cancellation, updatedAt: new Date() }, $push: { interviewCancellations: { $each: [cancellation], $slice: -50 } } }
  );
  return res.matchedCount > 0;
}

export type ApplicationCounts = Record<ApplicationStatus | "all", number>;
export type RoleSummary = { position: string; total: number; new: number; latest: Date };

const emptyCounts = (): ApplicationCounts =>
  Object.fromEntries([["all", 0], ...APPLICATION_STATUSES.map((s) => [s, 0])]) as ApplicationCounts;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type ApplicationQuery = {
  status?: string;
  position?: string;
  q?: string;
  /** first day to include, YYYY-MM-DD in India time */
  from?: string;
  /** last day to include (YYYY-MM-DD); when empty, only `from` is included */
  to?: string;
  /** the table view's per-column filters */
  columns?: ColumnFilters;
  /** Dashboard → Needs action → "Open the list": only that rule's applicants */
  needs?: string;
  /**
   * The applicant lists: leave out the long texts and logs a card / row never shows (cover letter,
   * notes, history …), so only the page's short fields come from the database.
   */
  lean?: boolean;
  /** false: only the counts (status and per-role totals), no applicants (the Job applications overview) */
  withItems?: boolean;
  /** "newest" (default), "oldest" first, or "ai_score" (highest AI score) */
  sort?: string;
  /** AI interview filters (aiMin, aiResult, aiRecording) of the applicant lists and the export */
  ai?: AiListFilters;
  /** only these roles (export: "Selected roles") */
  positions?: string[];
  page?: number;
  pageSize?: number;
};

/**
 * A listed application with the number of OTHER applications from the same email, its latest
 * AI interview (null: none) and where it is in the hiring journey.
 */
export type ListedApplication = Application & {
  repeatCount: number; ai: AiSummary | null; stage: Stage | null;
  /** the same email gave another phone number in another application */
  phoneDiffers?: boolean;
};

/** Fields the applicant lists never show (left out with `lean`). */
const LIST_HIDDEN = {
  coverLetter: 0, experienceSummary: 0, expectations: 0, skills: 0, education: 0, note: 0, noteLog: 0,
  statusHistory: 0, interviewCancellations: 0, interviewCalendar: 0, interviewReminders: 0, portfolio: 0,
} as const;

/** Per-column filters from the applicants table header; empty = no filter. */
export type ColumnFilters = {
  name?: string;
  email?: string;
  phone?: string;
  location?: string;
  position?: string;
  /** one of EXPERIENCE_OPTIONS, matched exactly */
  experience?: string;
};

/** Mongo conditions for the column filters (text ones match anywhere, ignoring case). */
function columnConditions(c: ColumnFilters = {}): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const text = { name: c.name, email: c.email, phone: c.phone, location: c.location, position: c.position };
  for (const [field, value] of Object.entries(text)) {
    const v = value?.trim();
    if (v) out.push({ [field]: { $regex: escapeRegex(v.slice(0, 100)), $options: "i" } });
  }
  // Older applications keep the answer the form offered then ("2–4 years"): filed under today's option.
  if (c.experience?.trim()) out.push({ experience: { $in: experienceValues(c.experience.trim()) } });
  return out;
}

/** India has no daylight saving, so a day always starts at 00:00 +05:30. */
const dayStart = (day: string) => new Date(`${day}T00:00:00+05:30`);
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Admin list, newest first, filtered by status, position, day (or range of
 * days) and search text. Also returns status counts (for the chosen position
 * and days) and per-role totals (for the chosen days).
 */
export async function listApplications(query: ApplicationQuery = {}): Promise<{
  items: ListedApplication[];
  total: number;
  counts: ApplicationCounts;
  roles: RoleSummary[];
  dbError?: string;
}> {
  if (!hasDatabaseUrl()) return { items: [], total: 0, counts: emptyCounts(), roles: [], dbError: "MONGODB_URI is not set." };

  const pageSize = query.pageSize ?? 25;
  const page = Math.max(1, query.page ?? 1);
  const dates: Record<string, unknown> = {};
  if (query.from) {
    // A single day when there is no end date; otherwise both days and everything between.
    const last = query.to && query.to > query.from ? query.to : query.from;
    dates.createdAt = { $gte: dayStart(query.from), $lt: new Date(dayStart(last).getTime() + DAY_MS) };
  }
  const base: Record<string, unknown> = { ...dates };
  const position = query.position?.trim();
  if (position) base.position = { $regex: `^${escapeRegex(position.slice(0, 100))}$`, $options: "i" };
  // Column filters narrow the list and the status counts alike.
  const columns = columnConditions(query.columns);
  if (isNeedsActionKey(query.needs)) columns.push(needsActionFilter(query.needs));
  if (query.positions?.length) {
    columns.push({ $or: query.positions.slice(0, 200).map((p) => ({ position: { $regex: `^${escapeRegex(p.slice(0, 100))}$`, $options: "i" } })) });
  }
  if (columns.length) base.$and = columns;
  const filter: Record<string, unknown> = { ...base };
  if (isApplicationStatus(query.status)) filter.status = query.status;
  const needle = query.q?.trim();
  if (needle) {
    const rx = { $regex: escapeRegex(needle.slice(0, 100)), $options: "i" };
    const or: Record<string, unknown>[] = [{ name: rx }, { email: rx }, { phone: rx }, { location: rx }, { position: rx }, { currentCompany: rx }];
    // A phone typed with or without spaces / dashes ("98765 43210" finds "+91 9876543210").
    const digits = needle.replace(/\D/g, "");
    if (digits.length >= 5 && /^[\d\s()+-]+$/.test(needle)) or.push({ phone: { $regex: digits.split("").join("[^\\d]*") } });
    // The application ID from emails and exports: "UKV-3F9A1C2B" = the start of the id.
    const ref = /^(?:UKV-?)?([0-9a-f]{8})$/i.exec(needle)?.[1];
    if (ref) or.push({ _id: { $regex: `^${ref.toLowerCase()}` } });
    filter.$or = or;
  }
  const order = query.sort === "oldest" ? 1 : -1;

  try {
    const aiLib = await import("@/lib/applications-ai");
    const aiFilters: AiListFilters = { ...query.ai, sort: query.sort === "ai_score" ? "ai_score" : "" };
    const aiMatch = aiLib.aiMatchOf(aiFilters);
    const byAi = aiLib.sortsByAi(aiFilters);
    const skip = (page - 1) * pageSize;
    // With an AI filter or the AI sort, the latest AI interview is looked up for every match;
    // otherwise only for the page (below).
    const listed =
      query.withItems === false
        ? null
        : aiMatch || byAi
        ? Promise.all([
            col()
              .aggregate<ApplicationDoc>([
                { $match: filter },
                ...aiLib.aiLookupStages(),
                ...(aiMatch ? [{ $match: aiMatch }] : []),
                { $sort: byAi ? { aiScore: -1, createdAt: -1, _id: -1 } : { createdAt: order, _id: order } },
                { $skip: skip },
                { $limit: pageSize },
                { $project: { ai: 0, aiScore: 0, aiResult: 0, aiRecording: 0, ...(query.lean ? LIST_HIDDEN : {}) } },
              ])
              .toArray(),
            aiMatch
              ? col()
                  .aggregate<{ n: number }>([{ $match: filter }, ...aiLib.aiLookupStages(), { $match: aiMatch }, { $count: "n" }])
                  .toArray()
                  .then((r) => r[0]?.n ?? 0)
              : col().countDocuments(filter),
          ])
        : Promise.all([
            col().find(filter, query.lean ? { projection: LIST_HIDDEN } : {}).sort({ createdAt: order, _id: order }).skip(skip).limit(pageSize).toArray(),
            col().countDocuments(filter),
          ]);
    const noItems = Promise.resolve([[] as ApplicationDoc[], 0] as const);
    const [[docs, total], byStatus, byRole] = await Promise.all([
      listed ?? noItems,
      col().aggregate<{ _id: string; n: number }>([{ $match: base }, { $group: { _id: "$status", n: { $sum: 1 } } }]).toArray(),
      col()
        .aggregate<{ _id: string; total: number; new: number; latest: Date }>([
          { $match: dates },
          // Group case-insensitively, keeping the most recent spelling for display.
          { $sort: { createdAt: -1 } },
          {
            $group: {
              _id: { $toLower: "$position" },
              position: { $first: "$position" },
              total: { $sum: 1 },
              new: { $sum: { $cond: [{ $eq: ["$status", "new"] }, 1, 0] } },
              latest: { $first: "$createdAt" },
            },
          },
          { $sort: { total: -1, position: 1 } },
          { $project: { _id: "$position", total: 1, new: 1, latest: 1 } },
        ])
        .toArray(),
    ]);
    const counts = emptyCounts();
    for (const g of byStatus) {
      if (isApplicationStatus(g._id)) counts[g._id] = g.n;
      counts.all += g.n;
    }
    const apps = docs.map(toApplication);
    const [repeats, extra] = apps.length
      ? await Promise.all([repeatCounts(docs.map((d) => d.email)), aiLib.aiAndStages(apps)])
      : [new Map<string, RepeatInfo>(), new Map<string, { ai: AiSummary | null; stage: Stage }>()];
    return {
      items: apps.map((a) => ({
        ...a,
        repeatCount: repeats.get(String(a.email).toLowerCase())?.n ?? 0,
        ...(repeats.get(String(a.email).toLowerCase())?.phoneDiffers ? { phoneDiffers: true } : {}),
        ai: extra.get(a.id)?.ai ?? null,
        stage: extra.get(a.id)?.stage ?? null,
      })),
      total,
      counts,
      roles: byRole.map((r) => ({ position: r._id, total: r.total, new: r.new, latest: r.latest })),
    };
  } catch (e) {
    return { items: [], total: 0, counts: emptyCounts(), roles: [], dbError: e instanceof Error ? e.message : "Could not read applications." };
  }
}

export async function getApplication(id: string): Promise<Application | null> {
  if (!hasDatabaseUrl()) return null;
  try {
    const doc = await col().findOne({ _id: id });
    return doc ? toApplication(doc) : null;
  } catch {
    return null;
  }
}

/** The newest application from this email address (ignoring case), or null. */
export async function findApplicationByEmail(email: string): Promise<Application | null> {
  const needle = String(email ?? "").trim().toLowerCase().slice(0, 200);
  if (!hasDatabaseUrl() || !needle) return null;
  try {
    // Emails are saved lowercase, so an exact match normally finds it; the
    // case-insensitive collation only covers rows saved before that.
    const doc =
      (await col().findOne({ email: needle }, { sort: { createdAt: -1 } })) ??
      (await col().findOne({ email: needle }, { sort: { createdAt: -1 }, collation: { locale: "en", strength: 2 } }));
    return doc ? toApplication(doc) : null;
  } catch {
    return null;
  }
}

const SEND_WINDOW_MS = 60 * 60 * 1000;
const SEND_LIMIT = 30;
const sendLog = new Map<string, number[]>();

/**
 * Counts one manual / chat email sent by this admin to an applicant. False when
 * they already sent SEND_LIMIT in the last hour. In memory (per server process).
 */
export function takeEmailSendSlot(userId: string): boolean {
  const now = Date.now();
  const recent = (sendLog.get(userId) ?? []).filter((t) => now - t < SEND_WINDOW_MS);
  if (recent.length >= SEND_LIMIT) {
    sendLog.set(userId, recent);
    return false;
  }
  recent.push(now);
  sendLog.set(userId, recent);
  return true;
}

/** Number of applications still marked "new", or null when it can't be read. */
export async function countNewApplications(): Promise<number | null> {
  if (!hasDatabaseUrl()) return null;
  try {
    return await col().countDocuments({ status: "new" });
  } catch {
    return null;
  }
}

/**
 * Returns false when the application no longer exists. Without `note`, only
 * the status changes. A real change is added to the status history.
 */
export async function updateApplication(
  id: string,
  patch: { status: ApplicationStatus; note?: string },
  who: { by?: string; via?: StatusVia } = {}
): Promise<boolean> {
  const extra = patch.note === undefined ? {} : { note: { $literal: patch.note } };
  const res = await col().updateOne({ _id: id }, [statusStage(patch.status, who.by ?? "", who.via ?? "manual", extra)]);
  return res.matchedCount > 0;
}

// ---------- Repeat applicants ----------

const phoneDigits = (p: string) => String(p ?? "").replace(/\D/g, "").slice(-10);

export type PreviousApplication = {
  id: string; position: string; status: ApplicationStatus; createdAt: Date; sameEmail: boolean;
  /** sent after the application being looked at */
  later: boolean;
  /** same email but another phone number (shown, so HR notices a changed number) */
  otherPhone?: string;
  /** already closed as a duplicate of that application */
  duplicateOf?: string;
};

/** Other applications from the same person (same email, or the same last 10 phone digits), newest first. */
export async function previousApplications(app: Pick<Application, "id" | "email" | "phone" | "createdAt">): Promise<PreviousApplication[]> {
  if (!hasDatabaseUrl()) return [];
  const or: Record<string, unknown>[] = [];
  const email = String(app.email ?? "").toLowerCase();
  if (email) or.push({ email });
  const digits = phoneDigits(app.phone);
  if (digits.length === 10) or.push({ phone: { $regex: `${digits.split("").join("\\D*")}$` } });
  if (!or.length) return [];
  try {
    const rows = await col()
      .find({ _id: { $ne: app.id }, $or: or }, { projection: { position: 1, status: 1, createdAt: 1, email: 1, phone: 1, duplicateOf: 1 } })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();
    return rows.map((r) => {
      const sameEmail = String(r.email).toLowerCase() === email;
      const theirs = phoneDigits(r.phone);
      const otherPhone = sameEmail && digits.length >= 8 && theirs.length >= 8 && theirs.slice(-10) !== digits.slice(-10) ? tidyPhone(String(r.phone)) : undefined;
      return {
        id: r._id, position: r.position, status: r.status, createdAt: r.createdAt, sameEmail,
        later: new Date(r.createdAt).getTime() > new Date(app.createdAt).getTime(),
        ...(otherPhone ? { otherPhone } : {}),
        ...(r.duplicateOf ? { duplicateOf: r.duplicateOf } : {}),
      };
    });
  } catch {
    return [];
  }
}

export type RepeatInfo = { n: number; phoneDiffers: boolean };

/**
 * For a page of the list: email → number of OTHER applications with that email, and whether they
 * gave different phone numbers (QA: one email, two numbers, no warning).
 */
export async function repeatCounts(emails: string[]): Promise<Map<string, RepeatInfo>> {
  const list = [...new Set(emails.filter(Boolean).map((e) => String(e).toLowerCase()))];
  if (!list.length) return new Map();
  try {
    const rows = await col()
      .aggregate<{ _id: string; n: number; phones: string[] }>([
        { $match: { email: { $in: list } } },
        { $group: { _id: "$email", n: { $sum: 1 }, phones: { $addToSet: "$phone" } } },
        { $match: { n: { $gt: 1 } } },
      ])
      .toArray();
    return new Map(rows.map((r) => [r._id, { n: r.n - 1, phoneDiffers: new Set(r.phones.map((p) => phoneKey(String(p ?? ""))).filter(Boolean)).size > 1 }]));
  } catch {
    return new Map();
  }
}

/**
 * Closes other "New Application" ones from the same person as duplicates of `keep` (Repeat applicant on
 * the application page): status Rejected with `duplicateOf` and a dated note. No email is sent. Only
 * applications still "new" and from the same email (or the same mobile) as `keep` are changed.
 * Returns how many were closed.
 */
export async function closeDuplicates(keep: Application, ids: string[], user: { id: string; name: string }): Promise<number> {
  const others = new Map((await previousApplications(keep)).map((p) => [p.id, p]));
  const ok = [...new Set(ids.map(String))].filter((id) => id !== keep.id && others.get(id)?.status === "new").slice(0, 100);
  const ref = `UKV-${keep.id.slice(0, 8).toUpperCase()}`;
  let closed = 0;
  for (const id of ok) {
    const note: NoteEntry = {
      id: randomUUID(),
      text: `Closed as a duplicate: the same person's application ${ref} (${keep.position}) is kept.`,
      by: user.name.slice(0, 200),
      byId: user.id,
      at: new Date(),
    };
    const res = await col().updateOne({ _id: id, status: "new" }, [
      statusStage("rejected", user.name, "manual", {
        duplicateOf: { $literal: keep.id },
        noteLog: { $slice: [{ $concatArrays: [{ $ifNull: ["$noteLog", []] }, [{ $literal: note }]] }, -NOTE_LOG_MAX] },
      }),
    ]);
    closed += res.modifiedCount;
  }
  return closed;
}

// ---------- Notes log ----------

/** Adds a dated, signed note. Returns the notes, or null when the application no longer exists. */
export async function addNote(id: string, text: string, user: { id: string; name: string }): Promise<NoteEntry[] | null> {
  const note: NoteEntry = { id: randomUUID(), text: text.slice(0, NOTE_TEXT_MAX), by: user.name.slice(0, 200), byId: user.id, at: new Date() };
  const doc = await col().findOneAndUpdate(
    { _id: id },
    { $push: { noteLog: { $each: [note], $slice: -NOTE_LOG_MAX } } },
    { returnDocument: "after", projection: { noteLog: 1 } }
  );
  return doc ? (doc.noteLog ?? []) : null;
}

/**
 * Deletes a note: its writer, or an owner / full admin (`canDeleteAny`).
 * Returns the notes, or a message saying why not.
 */
export async function deleteNote(id: string, noteId: string, user: { id: string }, canDeleteAny: boolean): Promise<NoteEntry[] | string> {
  const doc = await col().findOne({ _id: id }, { projection: { noteLog: 1 } });
  if (!doc) return "This application no longer exists.";
  const note = (doc.noteLog ?? []).find((n) => n.id === noteId);
  if (!note) return "Note not found (deleted already?)";
  if (!canDeleteAny && note.byId !== user.id) return "Only the person who wrote this note (or a full-access admin) can delete it.";
  const after = await col().findOneAndUpdate({ _id: id }, { $pull: { noteLog: { id: noteId } } }, { returnDocument: "after", projection: { noteLog: 1 } });
  return after?.noteLog ?? [];
}

// ---------- Resume ----------

/** Whether the application's resume file is really stored. */
export async function resumeExists(app: Pick<Application, "resume">): Promise<boolean> {
  if (!app.resume?.fileId || !ObjectId.isValid(app.resume.fileId)) return false;
  try {
    return await resumeFileExists(app.resume);
  } catch {
    return true; // unknown: don't claim it's missing
  }
}

/** Upload (or replace) an application's resume from the admin. The old file is deleted after the swap. */
export async function replaceResume(id: string, file: { bytes: Uint8Array; name: string; contentType: string }): Promise<Application | null> {
  const app = await getApplication(id);
  if (!app) return null;
  const base = oneExtension((file.name.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f"]/g, "").trim().slice(0, 120)) || "resume.pdf";
  const saved = await saveResumeFile(file.bytes, { name: base, contentType: file.contentType });
  // uploadedAt: the automatic clean-up counts a résumé uploaded again from this day.
  const resume = { ...saved, name: base, size: file.bytes.length, contentType: file.contentType, uploadedAt: new Date() };
  try {
    await col().updateOne({ _id: id }, { $set: { resume, updatedAt: new Date() } });
  } catch (e) {
    await deleteResumeFile(resume);
    throw e;
  }
  if (ObjectId.isValid(app.resume?.fileId ?? "")) await deleteResumeFile(app.resume);
  return { ...app, resume };
}

/** The resume bytes (for email attachments), or null when missing. */
export async function readResumeBytes(app: Pick<Application, "resume">): Promise<Buffer | null> {
  if (!app.resume?.fileId || !ObjectId.isValid(app.resume.fileId)) return null;
  try {
    return await readResumeFile(app.resume);
  } catch {
    return null;
  }
}

/** Ids, names and emails of these applications (bulk changes). */
export async function getApplications(ids: string[]): Promise<Application[]> {
  if (!hasDatabaseUrl() || !ids.length) return [];
  const docs = await col().find({ _id: { $in: ids.slice(0, 500) } }).toArray();
  return docs.map(toApplication);
}

/**
 * A job role was renamed in Careers. Applications store the role's name, so
 * move the ones under the old name (ignoring case and extra spaces) to the new
 * name: the role keeps its applicants instead of the old name showing up as a
 * separate role. Returns how many applications were moved.
 */
export async function renameApplicationsPosition(from: string, to: string): Promise<number> {
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const [oldName, newName] = [norm(from), norm(to)];
  if (!oldName || !newName || oldName === newName) return 0;
  const words = oldName.split(" ").map(escapeRegex).join("\\s+");
  const res = await col().updateMany(
    { position: { $regex: `^\\s*${words}\\s*$`, $options: "i" } },
    { $set: { position: newName } }
  );
  return res.modifiedCount;
}

/** Deletes the application and its resume. */
export async function deleteApplication(id: string) {
  const doc = await col().findOneAndDelete({ _id: id });
  if (doc && ObjectId.isValid(doc.resume?.fileId ?? "")) await deleteResumeFile(doc.resume);
}

/** The resume of an application as a byte stream, or null when it is missing. */
export async function openResume(id: string): Promise<{ name: string; size: number; stream: ReadableStream<Uint8Array>; contentType: string } | null> {
  const app = await getApplication(id);
  if (!app || !ObjectId.isValid(app.resume?.fileId ?? "")) return null;
  const file = await openResumeFile(app.resume);
  if (!file) return null;
  return { name: app.resume.name, size: file.size, stream: file.stream, contentType: app.resume.contentType ?? "application/pdf" };
}

/** Of these applications, the ids whose resume file is really stored (export links; one query). */
export async function storedResumeIds(apps: Pick<Application, "id" | "resume">[]): Promise<Set<string>> {
  try {
    return await storedResumeIdsOf(apps);
  } catch {
    // unknown: don't claim they're missing
    return new Set(apps.filter((a) => a.resume?.fileId && ObjectId.isValid(a.resume.fileId)).map((a) => a.id));
  }
}

// ---------- One submission per email at a time ----------

const emailLocks = new Map<string, Promise<unknown>>();

/**
 * Runs `fn` while no other submission from this email (ignoring case) is running in this server
 * process: a second one waits for the first, so the duplicate / limit check sees the first's
 * application (GrowthValley's per-email lock).
 */
export async function withEmailLock<T>(email: string, fn: () => Promise<T>): Promise<T> {
  const key = String(email ?? "").trim().toLowerCase();
  const before = emailLocks.get(key) ?? Promise.resolve();
  const run = before.catch(() => {}).then(fn);
  const held = run.catch(() => {});
  emailLocks.set(key, held);
  try {
    return await run;
  } finally {
    if (emailLocks.get(key) === held) emailLocks.delete(key);
  }
}
