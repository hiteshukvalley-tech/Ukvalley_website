import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { INTERVIEW_STATUSES, isInterviewStatus, type ApplicationStatus } from "@/lib/applications-validation";
import type { InterviewCalendar, InterviewCancellation, StatusEmailRecord } from "@/lib/applications-store";
import { durationOf, interviewersOf, type Interviewer } from "@/lib/interview-team";
import { interviewStart, interviewZoneOf } from "@/lib/interview-zone";

// Interviews come from the job applications: when HR moves an applicant to
// "Interview Scheduled", "Interview Rescheduled" or "Next Round" (or, before
// those existed, "Shortlisted") and sends the status email, the interview date, time, mode and
// venue are saved with that email (applications.statusEmails[].details). An
// applicant's interview is the one in the latest such email, so sending a new
// one reschedules it (so does Reschedule on the interviews lists, which saves
// the new details the same way). Cancel marks the current interview cancelled
// until a new one is set. Shown in Admin → Careers → Daily interviews and, for
// today, on the Dashboard. Server-only.

export type Interview = {
  applicationId: string;
  name: string;
  email: string;
  phone: string;
  position: string;
  /** the application's current status (may have moved on since the interview was set) */
  status: ApplicationStatus;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM, or "" when not given */
  time: string;
  mode: string;
  venue: string;
  agenda: string;
  /** email of the admin who sent the interview email */
  scheduledBy: string;
  scheduledAt: Date;
  /** true when more than one interview email was sent (it was rescheduled) */
  rescheduled: boolean;
  /** HR cancelled this interview */
  cancelled: boolean;
  cancelReason: string;
  /** every detail of the latest interview entry (round, interviewer…), kept when rescheduling */
  details: Record<string, string>;
  /** as GrowthValley's Daily interviews: the team, length, round, invites, reminders and every change */
  round: string;
  duration: number;
  interviewers: Interviewer[];
  /** interviewer addresses holding the calendar invite, and how the last send went */
  calendar: { invited: string[]; lastResult?: "sent" | "failed" | "partial"; lastError?: string };
  /** reminder emails sent for this interview time */
  reminders: { day?: Date; hour?: Date };
  history: InterviewHistoryEvent[];
  candidate: { experience: string; location: string; currentCompany: string; noticePeriod: string; expectedSalary: string; portfolio: string; appliedAt: Date | null };
};

export type InterviewHistoryEvent = {
  /** as GrowthValley: "updated" = mode, venue, length, agenda or round changed; "interviewers" = only the team changed */
  kind: "scheduled" | "rescheduled" | "updated" | "interviewers" | "cancelled";
  /** the interview's day and time after this change ("YYYY-MM-DD HH:MM") */
  when: string;
  /** rescheduled: the day and time before ("YYYY-MM-DD HH:MM") */
  previousWhen?: string;
  mode: string;
  reason: string;
  interviewers: string;
  by: string;
  at: Date;
  emailed: boolean;
};

type Doc = {
  _id: string;
  name: string;
  email: string;
  phone: string;
  position: string;
  status: ApplicationStatus;
  statusEmails?: StatusEmailRecord[];
  interviewCancelled?: InterviewCancellation;
  interviewCancellations?: InterviewCancellation[];
  interviewCalendar?: InterviewCalendar;
  interviewReminders?: { key: string; day?: Date; hour?: Date };
  experience?: string;
  location?: string;
  currentCompany?: string;
  noticePeriod?: string;
  expectedSalary?: string;
  portfolio?: string;
  createdAt?: Date;
};

const whenOf = (x?: Record<string, string>) => `${x?.interviewDate ?? ""} ${x?.interviewTime ?? ""}`.trim();
const peopleKey = (x?: Record<string, string>) => JSON.stringify(interviewersOf(x).map((p) => [p.email.toLowerCase(), p.name, p.phone]));
const placeKey = (x: Record<string, string> = {}) =>
  JSON.stringify([x.interviewMode ?? "", x.interviewVenue ?? "", durationOf(x), x.interviewAgenda ?? "", x.interviewRound ?? ""]);

/**
 * Every schedule, reschedule, change and cancellation, oldest first (as
 * GrowthValley's careerService nextInterview): a new time (or an interview set
 * again after a cancel) is "rescheduled" with the time before; otherwise a new
 * mode / venue / length / agenda / round is "updated", new interviewers only
 * "interviewers"; an entry that changed nothing is not listed.
 */
function historyOf(d: Doc, sent: StatusEmailRecord[]): InterviewHistoryEvent[] {
  const cancels = d.interviewCancellations?.length ? d.interviewCancellations : d.interviewCancelled ? [d.interviewCancelled] : [];
  const out: InterviewHistoryEvent[] = [];
  sent.forEach((e, i) => {
    const prev = sent[i - 1];
    let kind: InterviewHistoryEvent["kind"] | null = "scheduled";
    if (prev) {
      const t0 = new Date(prev.sentAt).getTime();
      const t1 = new Date(e.sentAt).getTime();
      const cancelledBetween = cancels.some((c) => {
        const t = new Date(c.at).getTime();
        return t >= t0 && t <= t1;
      });
      kind =
        cancelledBetween || whenOf(prev.details) !== whenOf(e.details) ? "rescheduled"
        : placeKey(prev.details) !== placeKey(e.details) ? "updated"
        : peopleKey(prev.details) !== peopleKey(e.details) ? "interviewers"
        : null;
    }
    if (!kind) return;
    out.push({
      kind,
      when: whenOf(e.details),
      ...(kind === "rescheduled" && prev ? { previousWhen: whenOf(prev.details) } : {}),
      mode: e.details?.interviewMode ?? "",
      reason: kind === "rescheduled" || kind === "updated" ? (e.details?.rescheduleReason ?? "") : "",
      interviewers: interviewersOf(e.details).map((p) => p.name).join(", "),
      by: e.sentBy,
      at: new Date(e.sentAt),
      emailed: e.emailed !== false,
    });
  });
  for (const c of cancels) out.push({ kind: "cancelled", when: "", mode: "", reason: c.reason ?? "", interviewers: "", by: c.by, at: new Date(c.at), emailed: false });
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const hasInterview = (e: StatusEmailRecord) => isInterviewStatus(e.status) && !!e.details?.interviewDate?.trim();

/** The applicant's current interview (latest interview email), or null. */
function interviewOf(d: Doc): Interview | null {
  const sent = (d.statusEmails ?? []).filter(hasInterview);
  const last = sent[sent.length - 1];
  if (!last?.details) return null;
  const x = last.details;
  // A cancellation counts for the interview it was made on: one set after it is live again.
  const cancel = d.interviewCancelled;
  const cancelled = !!cancel && new Date(cancel.at).getTime() >= new Date(last.sentAt).getTime();
  return {
    applicationId: d._id,
    name: d.name,
    email: d.email,
    phone: d.phone,
    position: d.position,
    status: d.status,
    date: x.interviewDate.trim(),
    time: (x.interviewTime ?? "").trim(),
    mode: (x.interviewMode ?? "").trim(),
    venue: (x.interviewVenue ?? "").trim(),
    agenda: (x.interviewAgenda ?? "").trim(),
    scheduledBy: last.sentBy,
    scheduledAt: last.sentAt,
    rescheduled: sent.length > 1,
    cancelled,
    cancelReason: cancelled ? (cancel?.reason ?? "").trim() : "",
    details: { ...x },
    round: (x.interviewRound ?? "").trim(),
    duration: durationOf(x),
    interviewers: interviewersOf(x),
    calendar: { invited: d.interviewCalendar?.invited ?? [], lastResult: d.interviewCalendar?.lastResult, lastError: d.interviewCalendar?.lastError },
    reminders: d.interviewReminders?.key === `${x.interviewDate}T${x.interviewTime}` ? { day: d.interviewReminders.day, hour: d.interviewReminders.hour } : {},
    history: historyOf(d, sent),
    candidate: {
      experience: d.experience ?? "", location: d.location ?? "", currentCompany: d.currentCompany ?? "", noticePeriod: d.noticePeriod ?? "",
      expectedSalary: d.expectedSalary ?? "", portfolio: d.portfolio ?? "", appliedAt: d.createdAt ?? null,
    },
  };
}

/**
 * Interviews from `from` to `to` (YYYY-MM-DD, both included), earliest first
 * (by day, then time; interviews without a time come last in their day).
 * `q` searches name, email, phone and position.
 */
export async function listInterviews(query: { from: string; to: string; q?: string }): Promise<{
  items: Interview[];
  dbError?: string;
}> {
  if (!hasDatabaseUrl()) return { items: [], dbError: "MONGODB_URI is not set." };
  const { from, to } = query;
  // Dates are stored as YYYY-MM-DD, so comparing them as text compares the days.
  const filter: Record<string, unknown> = {
    statusEmails: { $elemMatch: { status: { $in: [...INTERVIEW_STATUSES] }, "details.interviewDate": { $gte: from, $lte: to } } },
  };
  const needle = query.q?.trim();
  if (needle) {
    const rx = { $regex: escapeRegex(needle.slice(0, 100)), $options: "i" };
    filter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { position: rx }];
  }
  try {
    // An older email may match the range while the interview was moved to
    // another day, so the latest interview email's date is matched again in
    // the database, before the cap: the cap then only counts real matches.
    const trimmed = (v: unknown) => ({ $trim: { input: { $ifNull: [v, ""] } } });
    const docs = await getDb()
      .collection<Doc>("applications")
      .aggregate<Doc>([
        { $match: filter },
        {
          $addFields: {
            _interview: {
              $arrayElemAt: [
                {
                  $filter: {
                    input: { $ifNull: ["$statusEmails", []] },
                    as: "e",
                    cond: { $and: [{ $in: ["$$e.status", [...INTERVIEW_STATUSES]] }, { $ne: [trimmed("$$e.details.interviewDate"), ""] }] },
                  },
                },
                -1,
              ],
            },
          },
        },
        { $match: { $expr: { $and: [{ $gte: [trimmed("$_interview.details.interviewDate"), from] }, { $lte: [trimmed("$_interview.details.interviewDate"), to] }] } } },
        { $limit: 2000 },
        {
          $project: {
            name: 1, email: 1, phone: 1, position: 1, status: 1, statusEmails: 1, interviewCancelled: 1, interviewCancellations: 1, interviewCalendar: 1,
            interviewReminders: 1, experience: 1, location: 1, currentCompany: 1, noticePeriod: 1, expectedSalary: 1, portfolio: 1, createdAt: 1,
          },
        },
      ])
      .toArray();
    const items = docs
      .map(interviewOf)
      .filter((i): i is Interview => !!i && i.date >= from && i.date <= to)
      .sort((a, b) => a.date.localeCompare(b.date) || (a.time || "99:99").localeCompare(b.time || "99:99") || a.name.localeCompare(b.name));
    return { items };
  } catch (e) {
    return { items: [], dbError: e instanceof Error ? e.message : "Could not read interviews." };
  }
}

/**
 * When an interview starts (ms since epoch), from its day and HH:MM in the zone it was typed in
 * (`timeZone`, else the one saved with it, else India time); null without a time.
 */
export function interviewStartsAt(i: Pick<Interview, "date" | "time"> & { details?: Record<string, string> }, timeZone?: string): number | null {
  const d = interviewStart(i.date, i.time, timeZone ?? interviewZoneOf(i.details));
  return d ? d.getTime() : null;
}
