"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { canUseArea } from "@/lib/admin-access";
import { hasDatabaseUrl } from "@/lib/db/client";
import { cancelInterview, getApplication, rescheduleInterview, type Application } from "@/lib/applications-store";
import { isInterviewStatus } from "@/lib/applications-validation";
import { cleanExtras, statusEmailTemplate } from "@/lib/application-status-emails";
import { emailBrand, sendManualEmail, sendStatusEmail } from "@/lib/application-emails";
import { isIsoDate } from "@/lib/careers-shared";
import { interviewStartsAt, listInterviews } from "@/lib/interviews-store";
import { hasMailer } from "@/lib/mailer";
import { getSiteSettings } from "@/lib/settings";
import { applicantIcs, cancelForInterviewers, companyInterviewZone, currentInterview, inviteMessage, syncInterviewers } from "@/lib/interview-calendar";
import { INTERVIEW_ZONE_KEY, interviewStart, todayInZone } from "@/lib/interview-zone";
import { INTERVIEW_MODES, readInterviewTeam, validateInterviewers } from "@/lib/interview-team";
import { getProfile } from "@/lib/profiles-store";
import { hrTimeClash, releaseForApplication, syncFromApplication } from "@/lib/round2/service";

/** `warn`: saved, but the email or a calendar invite failed (shown as an error toast, as GrowthValley). */
export type InterviewActionResult = { ok: boolean; message?: string; errors?: Record<string, string>; warn?: boolean };

const NO_DB = "Database is not connected (MONGODB_URI missing).";
const dbMessage = (e: unknown) => (e instanceof Error ? e.message : "database error");
const MODES: readonly string[] = INTERVIEW_MODES;
const FIELD_MAX = 500;

function refresh(id: string) {
  revalidatePath("/admin");
  revalidatePath("/admin/interviews");
  revalidatePath(`/admin/applications/${id}`);
}

/** The details of the applicant's latest interview entry (round, interviewer, agenda…), or {}. */
function currentDetails(app: Application): Record<string, string> {
  const last = [...(app.statusEmails ?? [])].reverse().find((e) => isInterviewStatus(e.status) && e.details?.interviewDate);
  return { ...(last?.details ?? {}) };
}

/**
 * Reschedule: a new date and time (and optionally mode, venue, reason) for the
 * applicant's interview. The status becomes "Interview Rescheduled" and the
 * new details become the interview everywhere (a new day of today puts it in
 * Today's interviews). With `notify`, the applicant gets the "Interview
 * Rescheduled" email with the new details.
 */
export async function rescheduleInterviewAction(applicationId: string, formData: FormData): Promise<InterviewActionResult> {
  const id = String(applicationId);
  const user = await requireAdmin("applications");
  const text = (k: string) => String(formData.get(k) ?? "").replace(/\s+/g, " ").trim().slice(0, FIELD_MAX);
  const date = text("date");
  const time = text("time");
  const mode = text("mode");
  const venue = text("venue");
  const reason = text("reason");
  const notify = formData.get("notify") === "1";
  // The interviewers and length (the editor's hidden fields); calendar invites when ticked.
  const team = formData.has("interviewers") ? readInterviewTeam(formData) : null;
  const notifyTeam = formData.get("notifyTeam") !== "0";

  const errors: Record<string, string> = {};
  // The new day and time are in the company time zone (saved with the interview).
  const zone = await companyInterviewZone();
  const today = todayInZone(zone);
  if (!isIsoDate(date)) errors.date = "Pick the new interview date.";
  else if (date < today) errors.date = "The new date can't be in the past.";
  if (!/^\d{2}:\d{2}$/.test(time)) errors.time = "Pick the new interview time.";
  else if (isIsoDate(date) && (interviewStartsAt({ date, time }, zone) ?? 0) <= Date.now()) errors.time = "That time has already passed.";
  if (mode && !MODES.includes(mode)) errors.mode = `Interview mode must be one of: ${MODES.join(", ")}`;
  if (String(formData.get("venue") ?? "").trim().length > 300) errors.venue = "Meeting link or address must be at most 300 characters";
  if (team) Object.assign(errors, validateInterviewers(team.interviewers));
  if (notify && !(await hasMailer(user.id))) {
    errors.notify = "Email is not set up yet. Untick “Email the applicant”, or add SMTP in Settings.";
  }
  if (Object.keys(errors).length) return { ok: false, message: "Please fix the highlighted fields.", errors };
  if (!hasDatabaseUrl()) return { ok: false, message: NO_DB };

  const app = await getApplication(id).catch(() => null);
  if (!app) return { ok: false, message: "This application no longer exists." };

  // Keep the round, interviewers, length, agenda and Round 2 booking of the current interview; replace the schedule.
  const current = currentDetails(app);
  const before = currentInterview(app);
  if (team) {
    if (team.interviewers.length) current.interviewers = JSON.stringify(team.interviewers);
    else {
      delete current.interviewers;
      delete current.interviewerName;
      delete current.interviewerEmail;
      delete current.interviewerPhone;
    }
    current.interviewDuration = String(team.duration);
  }
  // Round 2 "one candidate at a time": the new time can't be one another candidate has.
  const minutes = Number(current.interviewDuration) || 60;
  const clash = await hrTimeClash(id, interviewStart(date, time, zone) ?? new Date(NaN), minutes).catch(() => null);
  if (clash) {
    const at = clash.at.toLocaleString("en-IN", { timeZone: clash.timezone || "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });
    return {
      ok: false,
      message: `${clash.name} already has an interview at ${at}. "Only one candidate at any time" is on in Round 2 booking settings: choose another time.`,
      errors: { date: `Clashes with ${clash.name}'s interview (${at}).` },
    };
  }
  const details = cleanExtras("rescheduled", {
    ...current,
    interviewDate: date,
    interviewTime: time,
    [INTERVIEW_ZONE_KEY]: zone,
    interviewMode: mode || current.interviewMode || "Online",
    interviewVenue: venue || current.interviewVenue || "",
    rescheduleReason: reason,
  });
  const kept = Object.fromEntries(Object.entries({ ...current, ...details }).filter(([, v]) => v));
  const settings = await getSiteSettings();
  const profile = await getProfile(user).catch(() => null);
  const by = profile?.name?.trim() || user.email;
  const template = statusEmailTemplate("rescheduled", { id: app.id, name: app.name, position: app.position, appliedOn: app.createdAt });
  // As GrowthValley's Daily interviews: HR's reason is added to the message.
  const email = reason ? { ...template, message: `${template.message}

Reason: ${reason}` } : template;

  let emailed = false;
  let emailError = "";
  if (notify) {
    try {
      // The new time goes into the applicant's calendar with the email (the same event, updated).
      const entry = { status: "rescheduled" as const, subject: email.subject, edited: false, sentBy: user.email, sentAt: new Date(), details: kept };
      const ics = await applicantIcs({ ...app, statusEmails: [...(app.statusEmails ?? []), entry], interviewCancelled: undefined }, "REQUEST", settings.hr.email).catch(() => null);
      await sendStatusEmail(app, {
        status: "rescheduled", email, extras: kept, brand: emailBrand(settings),
        replyTo: settings.hr.email || undefined, sentBy: user.email, senderId: user.id,
        ...(ics ? { attachments: [ics] } : {}),
      });
      emailed = true;
    } catch (e) {
      emailError = dbMessage(e);
    }
  }
  try {
    const found = await rescheduleInterview(id, {
      status: "rescheduled", subject: email.subject, edited: false, sentBy: user.email, sentAt: new Date(), details: kept, ...(emailed ? {} : { emailed: false }),
    }, by);
    if (!found) return { ok: false, message: "This application no longer exists." };
  } catch (e) {
    return { ok: false, message: `Could not save: ${dbMessage(e)}` };
  }
  // Calendar invites / updates to the interviewers (and a cancel to the ones taken off).
  const after = await getApplication(id).catch(() => null);
  const inv = after
    ? await syncInterviewers(after, before, { brand: emailBrand(settings), organizer: settings.hr.email, sentBy: user.email, senderId: user.id, reason, notify: notifyTeam }).catch(() => null)
    : null;
  const team2 = !inv ? "" : inv.failed ? ` The calendar update failed for ${inv.failed} interviewer(s).` : ` Calendar updated for ${inv.sent} interviewer${inv.sent === 1 ? "" : "s"}.`;
  await syncFromApplication(id, user.email);
  refresh(id);
  const when = date === today ? "today" : "on the new date";
  if (emailError) return { ok: true, warn: true, message: `Interview rescheduled ${when}, but the email could not be sent: ${emailError}.${team2}` };
  return { ok: true, warn: !!inv?.failed, message: `Interview rescheduled ${when}.${emailed ? ` ${app.name} has been emailed.` : ""}${team2}` };
}

/**
 * Cancel: marks the applicant's current interview cancelled (it stays in the
 * lists, struck out, until a new one is set). The application status is left
 * as it is. With `notify`, the applicant is emailed that it is cancelled.
 */
export async function cancelInterviewAction(applicationId: string, formData: FormData): Promise<InterviewActionResult> {
  const id = String(applicationId);
  const user = await requireAdmin("applications");
  const reason = String(formData.get("reason") ?? "").replace(/\s+/g, " ").trim().slice(0, FIELD_MAX);
  const notify = formData.get("notify") === "1";
  if (notify && !(await hasMailer(user.id))) {
    return { ok: false, message: "Email is not set up yet.", errors: { notify: "Untick “Email the applicant”, or add SMTP in Settings." } };
  }
  if (!hasDatabaseUrl()) return { ok: false, message: NO_DB };

  const app = await getApplication(id).catch(() => null);
  if (!app) return { ok: false, message: "This application no longer exists." };
  if (!currentDetails(app).interviewDate) return { ok: false, message: "This applicant has no interview to cancel." };
  if (currentInterview(app)?.cancelled) return { ok: false, message: "This interview is already cancelled." };

  try {
    await cancelInterview(id, { at: new Date(), by: user.email, ...(reason ? { reason } : {}) });
  } catch (e) {
    return { ok: false, message: `Could not cancel: ${dbMessage(e)}` };
  }
  const settings = await getSiteSettings();
  // The interviewers' calendars drop the event.
  const inv = await cancelForInterviewers(app, { brand: emailBrand(settings), organizer: settings.hr.email, sentBy: user.email, senderId: user.id, reason }).catch(() => null);
  // As GrowthValley: "Interview with … cancelled. Calendar update sent to 1 interviewer".
  const teamText = inviteMessage(inv).trim().replace(/\.$/, "");
  const said = (m: string) => [m.replace(/\.$/, ""), teamText].filter(Boolean).join(". ");
  // A Round 2 self-booking of this interview is closed too (its time becomes free again).
  const profile = await getProfile(user).catch(() => null);
  await releaseForApplication(id, profile?.name?.trim() || user.email, reason);
  await syncFromApplication(id, user.email);
  refresh(id);
  if (!notify) return { ok: true, message: said(`Interview with ${app.name} cancelled.`) };

  try {
    // Removes the interview from the applicant's calendar too.
    const ics = await applicantIcs(app, "CANCEL", settings.hr.email).catch(() => null);
    await sendManualEmail(
      {
        to: app.email,
        name: app.name,
        position: app.position,
        status: app.status,
        subject: `Interview Cancelled: ${app.position} | ${settings.name || "Ukvalley Technologies"}`,
        message: `Dear ${app.name},\n\nWe regret to inform you that your interview for the position of ${app.position} has been cancelled.${reason ? `\n\nReason: ${reason}` : ""}`,
        closing: "We apologise for the inconvenience. Our HR team will contact you if a new interview is scheduled.",
      },
      { app, brand: emailBrand(settings), replyTo: settings.hr.email || undefined, sentBy: user.email, senderId: user.id, ...(ics ? { attachments: [ics] } : {}) }
    );
  } catch (e) {
    return { ok: true, message: said(`Interview with ${app.name} cancelled, but the email could not be sent: ${dbMessage(e)}`) };
  }
  return { ok: true, message: said(`Interview with ${app.name} cancelled and ${app.email} has been emailed.`) };
}

export type UpcomingInterview = {
  applicationId: string;
  name: string;
  position: string;
  mode: string;
  venue: string;
  /** HH:MM */
  time: string;
  /** start, ms since epoch */
  startsAt: number;
};

/**
 * Today's interviews that have a time and are not cancelled (and the applicant not rejected), for the
 * 30-minutes-before reminder in the admin panel. Empty without access.
 */
export async function upcomingInterviewsAction(): Promise<UpcomingInterview[]> {
  const me = await requireAdmin();
  if (!canUseArea(me.role, me.access, "applications") || !hasDatabaseUrl()) return [];
  const today = todayInZone(await companyInterviewZone());
  // Polled from every panel page: a database hiccup returns nothing rather than an error.
  let items: Awaited<ReturnType<typeof listInterviews>>["items"];
  try {
    ({ items } = await listInterviews({ from: today, to: today }));
  } catch {
    return [];
  }
  return items.flatMap((i) => {
    const startsAt = interviewStartsAt(i);
    if (i.cancelled || i.status === "rejected" || startsAt === null) return [];
    return [{ applicationId: i.applicationId, name: i.name, position: i.position, mode: i.mode, venue: i.venue, time: i.time, startsAt }];
  });
}
