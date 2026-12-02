import "server-only";
import { readResumeBytes, setInterviewCalendar, type Application, type InterviewCalendar, type StatusEmailRecord } from "@/lib/applications-store";
import { applicationRef, renderApplicantEmail, type EmailBrand } from "@/lib/application-status-emails";
import { isInterviewStatus } from "@/lib/applications-validation";
import { formatPostedDate } from "@/lib/careers-shared";
import { durationOf, durationText, interviewersOf, type Interviewer } from "@/lib/interview-team";
import { logEmail } from "@/lib/email-logs-store";
import { sendMail } from "@/lib/mailer";
import { API_URL } from "@/lib/site-origin";
import { buildInterviewIcs } from "@/lib/interview-ics";
import { interviewStart, interviewWhen, interviewZoneOf, zoneName } from "@/lib/interview-zone";
import { companyZone } from "@/lib/ai-interview/types";
import { getAiSettings } from "@/lib/ai-interview/settings-store";

/**
 * The company time zone (AI interviews → Settings → Time zone, India time when unset): the zone
 * HR types a manual interview's day and time in. Never throws.
 */
export async function companyInterviewZone(): Promise<string> {
  return companyZone((await getAiSettings().catch(() => null))?.settings);
}

// Interview calendar invites (as GrowthValley's interviewCalendarService):
// every interview is one calendar event with the same UID for the
// interviewers and the applicant, and each change raises SEQUENCE, so Google
// Calendar / Outlook move the existing event instead of adding a second one. A
// cancellation, or an interviewer taken off the interview, gets METHOD:CANCEL.
// The event carries reminders (1 day, 1 hour, 15 minutes before); the server
// also emails reminders itself (interview-reminders.ts).

const COMPANY = "Ukvalley Technologies";
const HR_NAME = "Ukvalley HR Team";
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- The interview as an event ----------

/** The applicant's current interview entry (the latest interview email with a date) and when it starts. */
export function currentInterview(app: Pick<Application, "statusEmails" | "interviewCancelled">): {
  entry: StatusEmailRecord; details: Record<string, string>; start: Date | null; cancelled: boolean;
} | null {
  const entry = [...(app.statusEmails ?? [])].reverse().find((e) => isInterviewStatus(e.status) && !!e.details?.interviewDate?.trim());
  if (!entry?.details) return null;
  const x = entry.details;
  // The day and time are read in the zone they were typed in (saved with the interview; India time before).
  const start = interviewStart(x.interviewDate, x.interviewTime ?? "", interviewZoneOf(x));
  const cancel = app.interviewCancelled;
  const cancelled = !!cancel && new Date(cancel.at).getTime() >= new Date(entry.sentAt).getTime();
  return { entry, details: x, start: start && !Number.isNaN(start.getTime()) ? start : null, cancelled };
}

const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(String(s ?? "").trim());
const linkLabel = (url: string) =>
  /meet\.google\.com/i.test(url) ? "Join Google Meet" : /zoom\.us/i.test(url) ? "Join Zoom Meeting" : /teams\.(microsoft|live)\.com/i.test(url) ? "Join Teams Meeting" : "Join Interview";
const placeLabel = (mode: string) => (mode === "Online" ? "Meeting link" : mode === "Phone" ? "Phone" : "Venue");
/** "Monday, 24 November 2026 at 11:00 am (India time)" in the interview's zone. */
const whenText = (d: Date, details?: Record<string, string>) => `${interviewWhen(d, interviewZoneOf(details))} (${zoneName(interviewZoneOf(details), d)})`;
const adminLink = (id: string) => `${API_URL}/admin/applications/${id}`;

/**
 * The interview and the candidate as label/value rows (interviewers' emails and
 * reminders). `full`: also the details from the application; `resume`:
 * "attached" | "missing" | "none".
 */
export function interviewRows(app: Application, iv: { details: Record<string, string>; start: Date }, opts: { full?: boolean; resume?: "attached" | "missing" | "none" } = {}): [string, string][] {
  const x = iv.details;
  const mode = (x.interviewMode ?? "").trim();
  const people = interviewersOf(x);
  const resumeRow =
    opts.resume === "attached" ? `${app.resume.name} (attached to this email)` : opts.resume === "missing" ? `${app.resume.name}: open it from the application in the admin panel` : opts.resume === "none" ? "Not uploaded" : null;
  const rows: [string, string][] = [
    ["Candidate", app.name],
    ["Application ID", applicationRef(app.id)],
    ["Position", app.position],
    ...(x.interviewRound ? [["Round", x.interviewRound] as [string, string]] : []),
    ["Date & Time", whenText(iv.start, x)],
    ["Duration", durationText(durationOf(x))],
    ["Mode", mode || "To be confirmed"],
    [placeLabel(mode), (x.interviewVenue ?? "").trim() || "To be confirmed"],
    ...(x.interviewAgenda ? [["Agenda", x.interviewAgenda] as [string, string]] : []),
    ["Candidate Email", app.email],
    ...(app.phone ? [["Candidate Phone", app.phone] as [string, string]] : []),
    ...(app.experience ? [["Experience", app.experience] as [string, string]] : []),
    ...(app.location ? [["Candidate Location", app.location] as [string, string]] : []),
    ...(app.portfolio ? [["Portfolio / LinkedIn", app.portfolio] as [string, string]] : []),
  ];
  if (opts.full) {
    const add = (k: string, v?: string) => v?.trim() && rows.push([k, v.trim()]);
    add("Applied On", formatPostedDate(app.createdAt.toISOString().slice(0, 10)));
    add("Current Company", app.currentCompany);
    add("Notice Period", app.noticePeriod);
    add("Current Salary", app.currentSalary);
    add("Expected Salary", app.expectedSalary);
    add("Their Experience", app.experienceSummary);
    add("Their Expectations", app.expectations);
    add("Key Skills", app.skills);
    add("Education", app.education);
    add("Expected Joining Date", app.joiningDate ? formatPostedDate(app.joiningDate) : "");
    add("Heard About Us Via", app.source);
    add("Cover Letter", app.coverLetter);
    if (resumeRow) rows.push(["Resume", resumeRow]);
  }
  people.forEach((p, i) => rows.push([people.length > 1 ? `Interviewer ${i + 1}` : "Interviewer", [p.name, p.email, p.phone].filter(Boolean).join("\n")]));
  return rows;
}

const calendarOf = (app: Application): InterviewCalendar =>
  app.interviewCalendar ?? { uid: `interview-${app.id}@ukvalley.com`, sequence: 0, invited: [] };

type Audience = "team" | "applicant";

function eventFor(app: Application, iv: { details: Record<string, string>; start: Date }, cal: InterviewCalendar, method: "REQUEST" | "CANCEL", audience: Audience, organizer: string, people: Interviewer[]) {
  const x = iv.details;
  const venue = (x.interviewVenue ?? "").trim();
  const join = isUrl(venue) ? [`${linkLabel(venue)}: ${venue}`, ""] : [];
  const mode = (x.interviewMode ?? "").trim();
  const description =
    audience === "team"
      ? [...join, ...interviewRows(app, iv, { full: true }).map(([k, v]) => `${k}: ${v.replace(/\n/g, ", ")}`), "", `Application: ${adminLink(app.id)}`].join("\n")
      : [...join, `Interview for the position of ${app.position} at ${COMPANY}.`, `Mode: ${mode || "To be confirmed"}`, `${placeLabel(mode)}: ${venue || "To be confirmed"}`, ...(x.interviewAgenda ? [`Agenda: ${x.interviewAgenda}`] : []), "", "Reply to the invitation email for any change."].join("\n");
  return buildInterviewIcs({
    method,
    uid: cal.uid,
    sequence: cal.sequence,
    start: iv.start,
    minutes: durationOf(x),
    summary: audience === "team" ? `Interview: ${app.name} | ${app.position}${x.interviewRound ? ` (${x.interviewRound})` : ""}` : `Interview with ${COMPANY}: ${app.position}`,
    description,
    location: venue || mode,
    ...(audience === "team" ? { url: adminLink(app.id) } : {}),
    organizer: { name: HR_NAME, email: organizer },
    attendees: audience === "team" ? people.map((p) => ({ name: p.name, email: p.email })) : [{ name: app.name, email: app.email }],
  });
}

const icsFile = (content: string, method: "REQUEST" | "CANCEL") => ({
  filename: method === "CANCEL" ? "cancel.ics" : "invite.ics",
  content: Buffer.from(content, "utf8"),
  contentType: `text/calendar; charset=utf-8; method=${method}`,
});

/**
 * The calendar file for the applicant's interview / cancel email (same event
 * as the interviewers'), or null without an interview time. Raises the
 * sequence and saves it, so calendars replace the earlier version.
 */
export async function applicantIcs(app: Application, method: "REQUEST" | "CANCEL", organizer: string) {
  const iv = currentInterview(app);
  if (!iv?.start || !organizer) return null;
  const cal = { ...calendarOf(app), sequence: calendarOf(app).sequence + 1 };
  await setInterviewCalendar(app.id, cal).catch(() => {});
  app.interviewCalendar = cal;
  return icsFile(eventFor(app, { details: iv.details, start: iv.start }, cal, method, "applicant", organizer, []), method);
}

// ---------- Emails to the interviewers ----------

type Change = "scheduled" | "rescheduled" | "updated" | "removed" | "cancelled";
const TEAM_TEXT: Record<Change, (a: Application) => [string, string]> = {
  scheduled: (a) => ["Interview Scheduled", `You have been added as an interviewer for ${a.name}, who applied for the position of ${a.position}. The interview is in your calendar; the details are below.`],
  rescheduled: (a) => ["Interview Rescheduled", `The interview with ${a.name} for the position of ${a.position} has been moved. Your calendar has been updated; the new details are below.`],
  updated: (a) => ["Interview Updated", `The details of the interview with ${a.name} for the position of ${a.position} have changed. Your calendar has been updated; the details are below.`],
  removed: (a) => ["Interview Update", `You are no longer an interviewer for ${a.name} (${a.position}). The interview has been removed from your calendar.`],
  cancelled: (a) => ["Interview Cancelled", `The interview with ${a.name} for the position of ${a.position} has been cancelled. It has been removed from your calendar.`],
};

// Refused because of the attachment (SMTP 552 / 554, "blocked", virus scan…).
const attachmentRefused = (error: string) => /\b55[24]\b|blocked|attachment|virus|security issue/i.test(error);

export type InviteResult = { email: string; name: string; change: Change; result: "sent" | "failed"; error?: string };
export type InviteSummary = { sent: number; failed: number; results: InviteResult[] };

type SendCtx = { brand: EmailBrand; organizer: string; sentBy: string; senderId?: string; reason?: string };

async function sendTeam(
  app: Application, iv: { details: Record<string, string>; start: Date }, cal: InterviewCalendar, person: Interviewer, change: Change, ctx: SendCtx,
  resume: { state: "attached" | "missing" | "none"; bytes?: Buffer }
): Promise<InviteResult> {
  const method = change === "removed" || change === "cancelled" ? "CANCEL" : "REQUEST";
  const keep = method === "REQUEST";
  const [, intro] = TEAM_TEXT[change](app);
  const venue = (iv.details.interviewVenue ?? "").trim();
  const meet = isUrl(venue) ? venue : "";
  const subject = `${TEAM_TEXT[change](app)[0]}: ${app.name} | ${app.position} | ${iv.start.toLocaleString("en-IN", { timeZone: interviewZoneOf(iv.details), day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true })}`;
  const attempt = async (withResume: boolean) => {
    const resumeState = withResume ? "attached" : resume.state === "attached" ? "missing" : resume.state;
    const mail = renderApplicantEmail({
      status: change === "rescheduled" ? "rescheduled" : "interview-scheduled",
      applicant: { id: app.id, name: app.name, position: app.position, appliedOn: app.createdAt },
      brand: ctx.brand,
      email: {
        subject,
        message: `Hello,\n\n${intro}${ctx.reason && change === "rescheduled" ? `\n\nReason: ${ctx.reason}` : ""}`,
        closing: keep
          ? `${meet ? `Join the interview with the ${linkLabel(meet).replace(/^Join /, "")} link: ${meet}\n\n` : ""}${withResume ? `The candidate's resume (${app.resume.name}) is attached to this email. ` : ""}Accept the calendar invitation to keep it in your calendar. You will also get a reminder email 1 day and 1 hour before the interview.`
          : "",
      },
      detailsHeading: keep ? "Interview & Candidate Details" : "",
      rows: keep
        ? [...interviewRows(app, iv, { full: true, resume: resumeState }), ["Application (admin panel)", adminLink(app.id)]]
        : [["Candidate", app.name], ["Position", app.position], ["Was scheduled for", whenText(iv.start, iv.details)]],
      button: keep && meet ? { label: linkLabel(meet), href: meet } : { label: "Open Application", href: adminLink(app.id) },
      signature: null,
    });
    const people = method === "CANCEL" && change === "removed" ? [person] : interviewersOf(iv.details);
    const ics = icsFile(eventFor(app, iv, cal, method, "team", ctx.organizer, people), method);
    const attachments = [ics, ...(withResume && resume.bytes ? [{ filename: app.resume.name, content: resume.bytes, contentType: app.resume.contentType ?? "application/pdf" }] : [])];
    await sendMail({ to: person.email, subject, text: mail.text, html: mail.html, fromName: HR_NAME, replyTo: ctx.organizer, attachments }, { senderId: ctx.senderId });
  };
  const log = (result: "sent" | "failed", error?: string) =>
    logEmail({
      kind: "interviewer-invite", to: person.email, subject, applicationId: app.id, applicantName: app.name, applicantEmail: app.email,
      position: app.position, status: app.status, result, ...(error ? { error } : {}), sentBy: ctx.sentBy, body: `${intro}\n\nInterviewer: ${person.name}`,
    });
  const withResume = keep && resume.state === "attached";
  try {
    await attempt(withResume);
    await log("sent");
    return { email: person.email, name: person.name, change, result: "sent" };
  } catch (e) {
    const err = reason(e);
    if (withResume && attachmentRefused(err)) {
      try {
        await attempt(false);
        await log("sent");
        return { email: person.email, name: person.name, change, result: "sent" };
      } catch (e2) {
        await log("failed", reason(e2));
        return { email: person.email, name: person.name, change, result: "failed", error: reason(e2) };
      }
    }
    await log("failed", err);
    return { email: person.email, name: person.name, change, result: "failed", error: err };
  }
}

async function resumeFor(app: Application): Promise<{ state: "attached" | "missing" | "none"; bytes?: Buffer }> {
  if (!app.resume?.fileId) return { state: "none" };
  const bytes = await readResumeBytes(app);
  return bytes ? { state: "attached", bytes } : { state: "missing" };
}

async function finish(app: Application, cal: InterviewCalendar, invited: Set<string>, results: InviteResult[]): Promise<InviteSummary> {
  const failed = results.filter((r) => r.result === "failed");
  const next: InterviewCalendar = {
    ...cal,
    invited: [...invited],
    lastSentAt: new Date(),
    lastResult: !failed.length ? "sent" : failed.length === results.length ? "failed" : "partial",
    ...(failed[0]?.error ? { lastError: failed[0].error.slice(0, 500) } : {}),
  };
  if (!failed.length) delete next.lastError;
  await setInterviewCalendar(app.id, next).catch(() => {});
  app.interviewCalendar = next;
  return { sent: results.length - failed.length, failed: failed.length, results };
}

const key = (p: Pick<Interviewer, "email">) => p.email.trim().toLowerCase();
const sameTime = (a: Date | null, b: Date | null) => !!a && !!b && a.getTime() === b.getTime();

/**
 * After the interview was saved: invite / update every interviewer, and send a
 * cancel to the ones taken off. `before`: the interview as it was (or null).
 * Returns null when nothing had to be sent.
 */
export async function syncInterviewers(
  app: Application,
  before: { details: Record<string, string>; start: Date | null; cancelled: boolean } | null,
  ctx: SendCtx & { notify: boolean }
): Promise<InviteSummary | null> {
  const now = currentInterview(app);
  if (!now?.start || now.cancelled || !ctx.notify || !ctx.organizer) return null;
  const iv = { details: now.details, start: now.start };
  const people = interviewersOf(now.details).filter((p) => p.email);
  const cal0 = calendarOf(app);
  const invited = new Set(cal0.invited);
  const moved = !!before?.start && !sameTime(before.start, now.start);
  const b = before?.details ?? {};
  const x = now.details;
  const details =
    !!before && ((b.interviewMode ?? "") !== (x.interviewMode ?? "") || (b.interviewVenue ?? "") !== (x.interviewVenue ?? "") ||
      durationOf(b) !== durationOf(x) || (b.interviewAgenda ?? "") !== (x.interviewAgenda ?? "") || (b.interviewRound ?? "") !== (x.interviewRound ?? ""));
  // As GrowthValley: a removed interviewer keeps their name (from the interview before) in the cancel.
  const known = new Map(interviewersOf(before?.details).filter((p) => p.email).map((p) => [key(p), p]));
  const removed = [...invited].filter((e) => !people.some((p) => key(p) === e)).map((email) => known.get(email) ?? { name: email, email, phone: "" });
  const toInvite = people.filter((p) => moved || details || before?.cancelled || !invited.has(key(p)));
  if (!toInvite.length && !removed.length) return null;
  const cal = { ...cal0, sequence: cal0.sequence + 1 };
  const resume = toInvite.length ? await resumeFor(app) : { state: "none" as const };
  const results: InviteResult[] = [];
  for (const p of toInvite) {
    const change: Change = !invited.has(key(p)) ? "scheduled" : moved ? "rescheduled" : "updated";
    const r = await sendTeam(app, iv, cal, p, change, ctx, resume);
    results.push(r);
    if (r.result === "sent") invited.add(key(p));
  }
  for (const p of removed) {
    const r = await sendTeam(app, iv, cal, p, "removed", ctx, resume);
    results.push(r);
    if (r.result === "sent") invited.delete(key(p));
  }
  return finish(app, cal, invited, results);
}

/** Interview cancelled: a cancel to every interviewer who holds the invite. */
export async function cancelForInterviewers(app: Application, ctx: SendCtx): Promise<InviteSummary | null> {
  const now = currentInterview(app);
  const cal0 = calendarOf(app);
  if (!now?.start || !cal0.invited.length || !ctx.organizer) return null;
  const cal = { ...cal0, sequence: cal0.sequence + 1 };
  const known = new Map(interviewersOf(now.details).map((p) => [key(p), p]));
  const invited = new Set(cal0.invited);
  const results: InviteResult[] = [];
  for (const email of cal0.invited) {
    const p = known.get(email) ?? { name: email, email, phone: "" };
    const r = await sendTeam(app, { details: now.details, start: now.start }, cal, p, "cancelled", ctx, { state: "none" });
    results.push(r);
    if (r.result === "sent") invited.delete(email);
  }
  return finish(app, cal, invited, results);
}

/**
 * As GrowthValley's inviteText: " Calendar update sent to 2 interviewers." /
 * " Calendar update sent to 1 interviewer, failed for 1 (reason)." ("" for none).
 */
export function inviteMessage(inv: InviteSummary | null): string {
  if (!inv) return "";
  const n = (k: number) => `${k} interviewer${k === 1 ? "" : "s"}`;
  if (!inv.failed) return ` Calendar update sent to ${n(inv.sent)}.`;
  const why = inv.results.find((r) => r.result === "failed")?.error;
  return ` Calendar update sent to ${n(inv.sent)}, failed for ${inv.failed}${why ? ` (${why})` : ""}.`;
}
