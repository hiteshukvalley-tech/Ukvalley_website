import "server-only";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { INTERVIEW_STATUSES, isInterviewStatus } from "@/lib/applications-validation";
import type { Application } from "@/lib/applications-store";
import { renderApplicantEmail } from "@/lib/application-status-emails";
import { emailBrand } from "@/lib/application-emails";
import { currentInterview, interviewRows } from "@/lib/interview-calendar";
import { interviewersOf } from "@/lib/interview-team";
import { logEmail } from "@/lib/email-logs-store";
import { hasMailer, sendMail } from "@/lib/mailer";
import { getSiteSettings } from "@/lib/settings";
import { todayInIndia } from "@/lib/careers-shared";
import { interviewZoneOf, zoneName } from "@/lib/interview-zone";

// Automatic interview reminders by email (as GrowthValley's
// interviewReminderService), to the applicant and every interviewer:
//   "day"  about 24 hours before (only when the interview was set at least a day ahead),
//   "hour" about 1 hour before (only when it was set at least an hour ahead).
// Checked every 5 minutes; each reminder is sent once per interview time (a new
// time starts fresh). Cancelled interviews and applicants who moved on get none.
// Turn off with INTERVIEW_REMINDERS=off.

const CHECK_MS = 5 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const HR_NAME = "Ukvalley HR Team";
const COMPANY = "Ukvalley Technologies";

type Which = "day" | "hour";

/** "Tuesday, 24 November at 11:00 am (India time)" in the zone the interview was set in. */
const when = (d: Date, details?: Record<string, string>) =>
  `${d.toLocaleString("en-IN", { timeZone: interviewZoneOf(details), weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: true })} (${zoneName(interviewZoneOf(details), d)})`;

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Which reminder is due now for an interview starting at `start` and set at `setAt`, if any. Pure. */
export function dueReminder(start: Date, setAt: Date, now: Date, sent: { day?: boolean; hour?: boolean }): Which | null {
  const left = start.getTime() - now.getTime();
  const lead = start.getTime() - setAt.getTime();
  if (left > 0 && left <= HOUR && !sent.hour) return lead >= HOUR ? "hour" : null;
  if (left > HOUR && left <= DAY && !sent.day) return lead >= DAY ? "day" : null;
  return null;
}

/** Atomically marks the reminder sent (first), so a slow mail server never sends it twice. */
async function claim(id: string, key: string, which: Which, now: Date): Promise<boolean> {
  const col = getDb().collection<{ _id: string }>("applications");
  const same = await col.updateOne(
    { _id: id, "interviewReminders.key": key, [`interviewReminders.${which}`]: { $exists: false } },
    { $set: { [`interviewReminders.${which}`]: now } }
  );
  if (same.modifiedCount) return true;
  const fresh = await col.updateOne({ _id: id, "interviewReminders.key": { $ne: key } }, { $set: { interviewReminders: { key, [which]: now } } });
  return fresh.modifiedCount > 0;
}

/** Sends the reminders that are due now. Returns how many emails went out. */
export async function sendDueReminders(now = new Date()): Promise<number> {
  if (!hasDatabaseUrl() || !(await hasMailer())) return 0;
  const today = todayInIndia();
  const docs = await getDb()
    .collection<Application & { _id: string }>("applications")
    .find({
      status: { $in: [...INTERVIEW_STATUSES] },
      statusEmails: { $elemMatch: { status: { $in: [...INTERVIEW_STATUSES] }, "details.interviewDate": { $gte: addDays(today, -1), $lte: addDays(today, 2) } } },
    })
    .limit(500)
    .toArray();
  if (!docs.length) return 0;
  const settings = await getSiteSettings();
  const brand = { ...emailBrand(settings), logoUrl: `${emailBrand(settings).website}/brand/ukvalley-logo.png` };
  let count = 0;
  for (const { _id, ...rest } of docs) {
    const app = { ...rest, id: _id } as Application;
    if (!isInterviewStatus(app.status)) continue;
    const iv = currentInterview(app);
    if (!iv?.start || iv.cancelled) continue;
    const key = `${iv.details.interviewDate}T${iv.details.interviewTime}`;
    const r = app.interviewReminders?.key === key ? app.interviewReminders : undefined;
    const which = dueReminder(iv.start, new Date(iv.entry.sentAt), now, { day: !!r?.day, hour: !!r?.hour });
    if (!which || !(await claim(app.id, key, which, now))) continue;
    const soon = which === "hour" ? "in about 1 hour" : "tomorrow";
    const ivRows = { details: iv.details, start: iv.start };
    const venue = (iv.details.interviewVenue ?? "").trim();
    const button = /^https?:\/\//i.test(venue) ? { label: "Join Interview", href: venue } : undefined;
    const send = async (to: string, audience: "applicant" | "team", name: string) => {
      const subject =
        audience === "team" ? `Reminder: interview with ${app.name} ${soon} | ${app.position}` : `Reminder: your interview with ${COMPANY} ${soon} | ${app.position}`;
      const mail = renderApplicantEmail({
        status: "interview-scheduled",
        applicant: { id: app.id, name: app.name, position: app.position, appliedOn: app.createdAt },
        brand,
        email: {
          subject,
          message:
            audience === "team"
              ? `Hello,\n\nThis is a reminder that you are interviewing ${app.name} for the position of ${app.position} ${soon}, on ${when(iv.start!, iv.details)}.`
              : `Dear ${app.name},\n\nThis is a friendly reminder of your interview for the position of ${app.position} at ${COMPANY} ${soon}, on ${when(iv.start!, iv.details)}. Below are the details:`,
          closing: audience === "team" ? "" : "Please be ready a few minutes early. Reply to this email if you can no longer attend.",
        },
        detailsHeading: "Interview Details",
        rows:
          audience === "team"
            ? interviewRows(app, ivRows, { full: true })
            : interviewRows(app, ivRows).filter(([k]) => ["Position", "Round", "Date & Time", "Duration", "Mode", "Meeting link", "Venue", "Phone", "Agenda"].includes(k) || /^Interviewer/.test(k)),
        button,
        ...(audience === "team" ? { signature: null } : {}),
      });
      const entry = {
        kind: "reminder" as const, to, subject, applicationId: app.id, applicantName: app.name, applicantEmail: app.email,
        position: app.position, status: app.status, sentBy: "", body: `${which === "hour" ? "1 hour" : "1 day"} reminder to ${audience === "team" ? `interviewer ${name}` : "the applicant"}`,
      };
      try {
        await sendMail({ to, subject, text: mail.text, html: mail.html, fromName: HR_NAME, ...(settings.hr.email ? { replyTo: settings.hr.email } : {}) });
        await logEmail({ ...entry, result: "sent" });
        count += 1;
      } catch (e) {
        await logEmail({ ...entry, result: "failed", error: e instanceof Error ? e.message : String(e) });
      }
    };
    await send(app.email, "applicant", app.name);
    for (const p of interviewersOf(iv.details)) if (p.email) await send(p.email, "team", p.name);
  }
  return count;
}

const g = globalThis as typeof globalThis & { _interviewReminderTimer?: ReturnType<typeof setInterval> };

/** Starts the reminder check (every 5 minutes). Once per server process. */
export function startInterviewReminders() {
  if (String(process.env.INTERVIEW_REMINDERS ?? "").toLowerCase() === "off" || g._interviewReminderTimer) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const n = await sendDueReminders();
      if (n) console.info(`[interviews] ${n} reminder email(s) sent`);
    } catch (e) {
      console.error("[interviews] reminders failed:", e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  };
  g._interviewReminderTimer = setInterval(() => void tick(), CHECK_MS);
  g._interviewReminderTimer.unref?.();
  void tick();
}
