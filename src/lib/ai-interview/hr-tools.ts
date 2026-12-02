import "server-only";
import { randomUUID } from "node:crypto";
import { escapeHtml, hasMailer, sendMail } from "@/lib/mailer";
import { getSiteSettings } from "@/lib/settings";
import { enqueue } from "./jobs";
import { applyDecision, cancelInterview, queueDeadlineReminders, queueNotification, reissueLink, requestEvaluation, scheduleInterview, sendAiInterview, sendReminderNow, setDecision } from "./lifecycle";
import { adminInterviewUrl, interviewLink, logAiEmail, tellHr } from "./notify";
import { aiDecisionLabel, type AiDecision } from "./decision";
import { cancelJobs } from "./jobs";
import { reminderDueAt } from "./types";
import { freshStarts, startsAllowedOf, startsText } from "./starts";
import { audit, getInterview, logNotification, updateInterview, type InterviewRecord } from "./store";
import {
  BULK_MAX, EXTEND_HOURS, companyZone, endOfZoneDay, formatInZone, HR_MESSAGE_BODY_MAX, HR_MESSAGE_SUBJECT_MAX, OPEN_STATUSES, isWorkingSlot, nextWorkingSlot, workingSlots,
  type BulkAction, type SlotRules,
} from "./types";

// HR's quick actions on one interview, the bulk actions on many, and the
// candidate's own "pick another time". Server-only. Built on lifecycle.ts:
// every change goes through the same functions (and the same audit trail)
// as the rest of the module.

const must = async (id: string): Promise<InterviewRecord> => {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  return i;
};
const who = (i: InterviewRecord) => ({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name });
/** The interview's company time zone (its frozen settings), India time by default. */
const zoneOf = (i: InterviewRecord) => companyZone(i.config);
const rulesOf = (i: InterviewRecord): SlotRules => ({
  timeZone: zoneOf(i),
  startHour: i.config.workdayStartHour,
  endHour: i.config.workdayEndHour,
  skipSundays: i.config.skipSundays,
  durationMinutes: i.config.durationMinutes,
});

/** Schedules at the next free working slot (the same rule as new applications). */
export async function autoSchedule(id: string, by: string): Promise<InterviewRecord> {
  const i = await must(id);
  // Only interviews that need a time: moving a scheduled one would kill the link the candidate already has.
  if (!["unscheduled", "missed", "expired"].includes(i.status)) {
    throw new Error(i.status === "scheduled" || i.status === "interrupted" ? "Already has a time. Use Reschedule to move it." : "Only an interview that isn't scheduled, was missed or expired can be scheduled automatically.");
  }
  const at = nextWorkingSlot(new Date(), { ...rulesOf(i), delayHours: Math.min(i.config.scheduleDelayHours, 48) });
  const updated = await scheduleInterview(id, at, by);
  if (!updated) throw new Error("The interview could not be scheduled.");
  return updated;
}

/**
 * Keeps the link open longer. A missed or expired interview opens again (the
 * candidate can start or continue with the same link), and its recording is no
 * longer up for deletion.
 */
export async function extendLinkWindow(id: string, hours: number, by: string): Promise<InterviewRecord> {
  if (!(EXTEND_HOURS as readonly number[]).includes(hours)) throw new Error("Choose how many hours to add.");
  const i = await must(id);
  if (!i.schedule) throw new Error("Schedule the interview first.");
  if (!["scheduled", "accommodation", "interrupted", "in_progress", "missed", "expired"].includes(i.status)) {
    throw new Error("Only an interview that hasn't finished can be kept open longer.");
  }
  // From the current close time, or from now when it has already passed.
  const base = Math.max(i.schedule.closesAt.getTime(), Date.now());
  const closesAt = new Date(base + hours * 3600_000);
  const reopen: Record<string, unknown> = {};
  if (i.status === "missed") reopen.status = "scheduled";
  if (i.status === "expired") reopen.status = "interrupted";
  const updated = await updateInterview(
    id,
    { $set: { "schedule.closesAt": closesAt, ...reopen }, ...(reopen.status ? { $unset: { "recording.deleteAfter": "" } } : {}) },
    { status: i.status, "schedule.version": i.schedule.version }
  );
  if (!updated) throw new Error("The interview changed meanwhile. Reload the page and try again.");
  await enqueue(`close:${id}:v${i.schedule.version}:x${closesAt.getTime()}`, "close_window", id, closesAt, { version: i.schedule.version });
  await audit({ ...who(i), action: "link_extended", by, detail: `+${hours} h, open until ${formatInZone(closesAt, zoneOf(i))}${reopen.status ? ` (reopened from ${i.status})` : ""}` });
  return updated;
}

/** Gives the candidate one more start after they used up "Starts allowed" (a Ukvalley extra). */
export async function grantExtraResume(id: string, by: string): Promise<InterviewRecord> {
  const i = await must(id);
  if (i.resumes <= 0) throw new Error("The candidate hasn't used a second start yet.");
  if (!["interrupted", "in_progress", "scheduled"].includes(i.status)) throw new Error("Only an unfinished interview can be resumed.");
  const updated = await updateInterview(id, { $inc: { resumes: -1 } }, { resumes: { $gt: 0 } });
  if (!updated) throw new Error("The interview changed meanwhile. Reload the page and try again.");
  await audit({ ...who(i), action: "resume_granted", by, detail: `${startsText(updated)} used` });
  return updated;
}

/** Throws away the prepared questions and writes new ones (only before the candidate answers anything). */
export async function regenerateQuestions(id: string, by: string): Promise<void> {
  const i = await must(id);
  if (i.answers.length) throw new Error("The candidate has already answered: the questions can't change now.");
  if (["in_progress", "completed", "cancelled"].includes(i.status)) throw new Error("The questions can only change before the interview starts.");
  const updated = await updateInterview(id, { $set: { questions: [], mcq: null }, $unset: { planModel: "", "plan.generatedAt": "", "plan.difficulty": "", "plan.difficultyReason": "", "plan.fixedSet": "", "plan.mcqReused": "", "plan.resumeUsed": "" } }, { "answers.0": { $exists: false }, status: i.status });
  if (!updated) throw new Error("The interview changed meanwhile. Reload the page and try again.");
  await enqueue(`plan:${id}:regen:${Date.now()}`, "plan", id, new Date(), {}, 3);
  await audit({ ...who(i), action: "questions_regenerating", by, detail: "New questions are being written (the job's current settings)." });
}

/**
 * Sends the invitation again, with the current link (it may have gone to spam), or with
 * `newLink` a new link that stops the old one (GrowthValley's "Send a new link and stop the old one").
 */
export async function resendInvitation(id: string, by: string, opts: { newLink?: boolean } = {}): Promise<void> {
  const i = await must(id);
  if (!i.schedule || !["scheduled", "interrupted", "accommodation"].includes(i.status)) throw new Error("Only a scheduled interview has an invitation to send.");
  if (opts.newLink) {
    if (i.status === "accommodation") throw new Error("Answer the accommodation request first.");
    await reissueLink(id, by);
    return;
  }
  await queueNotification(i, "invite", {}, `:resend:${Date.now()}`);
  await audit({ ...who(i), action: "invitation_resent", by });
}

/** "YYYY-MM-DD" → 11:59 pm that day in the company time zone (India time by default), or null. */
export function deadlineOfDate(day: string, timeZone?: string): Date | null {
  return endOfZoneDay(String(day ?? ""), companyZone({ timeZone }));
}

/**
 * A new deadline (GrowthValley's "Change the deadline" / "Reopen"): the link works until
 * 11:59 pm on that day (company time zone). A missed or expired interview opens again. The reminders
 * before the close move with it. `notify` emails the candidate the new deadline.
 */
export async function changeDeadline(id: string, deadline: Date, by: string, opts: { notify?: boolean } = {}): Promise<InterviewRecord> {
  const i = await must(id);
  if (!i.schedule) throw new Error("Send or schedule the interview first.");
  if (!["scheduled", "accommodation", "interrupted", "in_progress", "missed", "expired"].includes(i.status)) {
    throw new Error("A completed or cancelled interview can't get a new deadline.");
  }
  if (Number.isNaN(deadline.getTime()) || deadline.getTime() <= Date.now() + 60_000) throw new Error("Choose today or a later day.");
  if (deadline.getTime() <= i.schedule.startsAt.getTime()) throw new Error("Choose a day after the interview time.");
  if (deadline.getTime() > Date.now() + 60 * 86400_000) throw new Error("Choose a day within the next 60 days.");
  const reopen: Record<string, unknown> = {};
  if (i.status === "missed") reopen.status = "scheduled";
  if (i.status === "expired") reopen.status = "interrupted";
  const version = i.schedule.version + 1;
  // A new version: the old close job and the old "link closes soon" reminders no longer apply.
  // GrowthValley: a new deadline gives fresh starts (the candidate may have used them up).
  const fresh = freshStarts();
  const updated = await updateInterview(
    id,
    { $set: { "schedule.closesAt": deadline, "schedule.version": version, ...fresh.set, ...reopen }, $unset: { ...fresh.unset, ...(reopen.status ? { "recording.deleteAfter": "" } : {}) } },
    { status: i.status, "schedule.version": i.schedule.version }
  );
  if (!updated) throw new Error("The interview changed meanwhile. Reload the page and try again.");
  await cancelJobs(id, ["reminder:", "close:"]);
  await enqueue(`close:${id}:v${version}`, "close_window", id, deadline, { version });
  const now = Date.now();
  const startsAt = updated.schedule!.startsAt;
  // A scheduled interview whose start is still ahead keeps its plain start reminders (cancelled above with the old version).
  for (const offset of updated.config.reminders) {
    const due = reminderDueAt(startsAt, offset);
    if (due.getTime() <= now) continue;
    await enqueue(`reminder:${id}:v${version}:${offset}:email`, "notify", id, due, { kind: "reminder", channel: "email", offset, version, logId: randomUUID() });
  }
  // Not started yet: GrowthValley's "N hours before the deadline" reminders (settings → reminderHoursBeforeDeadline).
  if (!updated.startedAt) await queueDeadlineReminders(updated, { invitedAt: startsAt, deadline, version });
  if (opts.notify !== false) {
    await queueNotification(updated, "deadline_changed", {}, `:${deadline.getTime()}`);
    // GrowthValley: telling the candidate also updates their calendar event (the new deadline in it).
    // Without Google Calendar the email carries the updated calendar file (notify.ts).
    if (updated.config.channels.calendar) await enqueue(`calendar:${id}:v${version}`, "calendar", id, new Date(), { action: "upsert", version });
  }
  await audit({ ...who(i), action: "deadline_changed", by, detail: `Open until ${formatInZone(deadline, zoneOf(i))}${reopen.status ? ` (reopened from ${i.status})` : ""}${opts.notify !== false ? ` · candidate told (email, calendar update${updated.config.channels.whatsapp && updated.candidate.whatsappOptIn ? ", WhatsApp" : ""})` : ""} · fresh starts` });
  return updated;
}

/** The company time zone from the current global settings (Settings → time zone). */
export async function currentCompanyZone(): Promise<string> {
  const { getAiSettings } = await import("./settings-store");
  return companyZone((await getAiSettings()).settings);
}

/** changeDeadline() with the last day as "YYYY-MM-DD", read in the interview's own time zone. */
export async function changeDeadlineOnDay(id: string, day: string, by: string, opts: { notify?: boolean } = {}): Promise<InterviewRecord> {
  const i = await must(id);
  const d = deadlineOfDate(day, zoneOf(i));
  if (!d) throw new Error("Choose the new last day.");
  return changeDeadline(id, d, by, opts);
}

/** The candidate's link, for HR to pass on another way (phone, chat). Logged. */
export async function revealCandidateLink(id: string, by: string): Promise<string> {
  const i = await must(id);
  if (!(OPEN_STATUSES as readonly string[]).includes(i.status)) throw new Error("This interview has no active link.");
  const link = interviewLink(i);
  if (!link) throw new Error("This interview has no active link. Schedule it to create one.");
  await audit({ ...who(i), action: "link_viewed", by });
  return link;
}

/** HR's own email to the candidate, from the HR mail server. Logged with the notifications. */
export async function messageCandidate(id: string, subject: string, body: string, by: string, opts: { button?: { label: string; href: string } } = {}): Promise<void> {
  const i = await must(id);
  const s = subject.trim().slice(0, HR_MESSAGE_SUBJECT_MAX);
  const b = body.replace(/\r\n/g, "\n").trim().slice(0, HR_MESSAGE_BODY_MAX);
  if (s.length < 3) throw new Error("Write a subject.");
  if (b.length < 5) throw new Error("Write the message.");
  if (!(await hasMailer())) {
    // Listed in Email logs too, so every attempt is there (QA #31).
    await logAiEmail(i, { kind: "manual", to: i.candidate.email, subject: s, result: "failed", error: "Email (SMTP) is not configured.", body: b, sentBy: by });
    throw new Error("Email isn't set up (Settings → Connected services → Company email).");
  }
  const settings = await getSiteSettings();
  const logId = randomUUID();
  const base = { id: logId, ...who(i), channel: "email" as const, kind: "hr_message" as const, recipient: i.candidate.email };
  try {
    await sendMail({
      to: i.candidate.email,
      subject: s,
      text: `${b}${opts.button ? `\n\n${opts.button.label}: ${opts.button.href}` : ""}\n\n${settings.name}`,
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#1f2937;white-space:pre-wrap">${escapeHtml(b)}</div>${opts.button ? `<p style="margin:20px 0"><a href="${escapeHtml(opts.button.href)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;text-decoration:none;padding:12px 20px;border-radius:8px">${escapeHtml(opts.button.label)}</a></p>` : ""}<p style="font-family:Arial,sans-serif;color:#6b7280;font-size:13px">${escapeHtml(settings.name)}</p>`,
      ...(settings.hr.email ? { replyTo: settings.hr.email } : {}),
    });
    await logNotification({ ...base, status: "sent", detail: s });
    await logAiEmail(i, { kind: "manual", to: i.candidate.email, subject: s, result: "sent", body: b, sentBy: by });
  } catch (e) {
    await logNotification({ ...base, status: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 300), detail: s });
    await logAiEmail(i, { kind: "manual", to: i.candidate.email, subject: s, result: "failed", error: e instanceof Error ? e.message : String(e), body: b, sentBy: by });
    throw new Error("The email couldn't be sent. Check Site settings → Email and try again.");
  }
  await audit({ ...who(i), action: "message_sent", by, detail: s });
}

// --- bulk -------------------------------------------------------------------------------------------

/** done: how many worked; skipped: the rest with the reason; results: every one (GrowthValley's BulkResults). */
export type BulkResult = {
  done: number;
  skipped: { id: string; name: string; reason: string }[];
  results: { id: string; name: string; ok: boolean; message: string }[];
};

export type BulkParams = {
  reason?: string;
  /** resend: a new link that stops the old one */
  newLink?: boolean;
  /** deadline: the new last day; deadline / cancel: tell the candidates */
  deadline?: Date;
  notify?: boolean;
  /** decision */
  decision?: AiDecision;
  note?: string;
  updateApplication?: boolean;
  notifyCandidate?: boolean;
};

/**
 * Runs one action on many interviews, one after another, each with the same function as the
 * single action. An interview the action doesn't apply to is skipped with the reason; the
 * others still run.
 */
export async function runBulk(ids: readonly string[], action: BulkAction, by: string, opts: BulkParams = {}): Promise<BulkResult> {
  const unique = [...new Set(ids.map(String))].slice(0, BULK_MAX);
  const result: BulkResult = { done: 0, skipped: [], results: [] };
  for (const id of unique) {
    const i = await getInterview(id);
    if (!i) {
      result.skipped.push({ id, name: id, reason: "No longer exists." });
      result.results.push({ id, name: "", ok: false, message: "AI interview not found (it may have been deleted)." });
      continue;
    }
    try {
      let message = "Done";
      switch (action) {
        case "remind":
          await sendReminderNow(id, by);
          message = "Reminder sent";
          break;
        case "resend_invite":
        case "resend":
          await resendInvitation(id, by, { newLink: action === "resend" && opts.newLink === true });
          message = opts.newLink && action === "resend" ? "New link sent (the old one no longer works)" : "Invitation sent again";
          break;
        case "auto_schedule":
          await autoSchedule(id, by);
          message = "Scheduled at the next free time";
          break;
        case "extend_24h":
          await extendLinkWindow(id, 24, by);
          message = "Link open 24 hours longer";
          break;
        case "deadline":
          if (!opts.deadline) throw new Error("Choose the new last day.");
          await changeDeadline(id, opts.deadline, by, { notify: opts.notify });
          message = `Deadline changed${opts.notify !== false ? ", candidate told" : ""}`;
          break;
        case "evaluate":
          await requestEvaluation(id, by);
          message = "Evaluation queued";
          break;
        case "score":
          if (i.status !== "completed") throw new Error("Only completed interviews can be scored again here.");
          await requestEvaluation(id, by);
          message = "Queued for scoring (within a few minutes)";
          break;
        case "decision": {
          if (!opts.decision) throw new Error("Choose a decision.");
          const r = await setDecision(id, { decision: opts.decision, note: opts.note, updateApplication: opts.updateApplication, notifyCandidate: opts.notifyCandidate }, by);
          message = `Decision saved: ${aiDecisionLabel[opts.decision]}${opts.updateApplication ? (r.applicationUpdated ? ", application updated" : ` (application not changed: ${r.applicationReason})`) : ""}${r.candidateEmail ? `, email to the candidate ${r.candidateEmail}` : ""}`;
          break;
        }
        case "shortlist":
        case "reject":
          if (i.status !== "completed") throw new Error("Not completed yet.");
          await applyDecision(id, action, opts.reason ?? "", by);
          message = action === "shortlist" ? "Decision saved: Next round" : "Decision saved: Not selected";
          break;
        case "cancel":
          await cancelInterview(id, by, opts.reason ?? "", { notify: opts.notify });
          message = `Cancelled${opts.notify !== false ? ", candidate told" : ""}`;
          break;
      }
      result.done++;
      result.results.push({ id, name: i.candidate.name, ok: true, message });
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Failed.";
      result.skipped.push({ id, name: i.candidate.name, reason });
      result.results.push({ id, name: i.candidate.name, ok: false, message: reason });
    }
  }
  return result;
}

/**
 * "Invite applicants" (GrowthValley's inviteBulk): an AI interview for each chosen application,
 * sent at once, open for `days` days (default: the setting). Per-applicant results.
 */
export async function bulkInvite(applicationIds: readonly string[], by: string, days?: number): Promise<BulkResult & { interviewIds: string[] }> {
  const unique = [...new Set(applicationIds.map(String))].slice(0, BULK_MAX);
  const out: BulkResult & { interviewIds: string[] } = { done: 0, skipped: [], results: [], interviewIds: [] };
  const { getApplications } = await import("@/lib/applications-store");
  const names = new Map((await getApplications(unique)).map((a) => [a.id, a.name]));
  for (const id of unique) {
    const name = names.get(id) ?? "";
    try {
      const i = await sendAiInterview(id, by, { days });
      out.done++;
      out.interviewIds.push(i.id);
      out.results.push({ id, name, ok: true, message: `Invitation sent, open until ${i.schedule ? formatInZone(i.schedule.closesAt, zoneOf(i)) : "the deadline"}` });
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Failed.";
      out.skipped.push({ id, name, reason });
      out.results.push({ id, name, ok: false, message: reason });
    }
  }
  return out;
}

// --- the candidate picks another time ---------------------------------------------------------------

/** How many more times this candidate may move the interview themselves (0 = not now). */
export function selfReschedulesLeft(i: InterviewRecord): number {
  const max = i.config.candidateReschedules ?? 0;
  if (max <= 0 || i.answers.length > 0 || !i.schedule) return 0;
  if (!["scheduled", "missed"].includes(i.status)) return 0;
  return Math.max(0, max - (i.selfReschedules ?? 0));
}

/** The times offered to the candidate: working slots from two hours from now, a few hours apart. */
export function selfRescheduleSlots(i: InterviewRecord, now = new Date()): Date[] {
  return selfReschedulesLeft(i) > 0 ? workingSlots(now, rulesOf(i), 8, { minLeadHours: 2, gapHours: 3, maxDays: 14 }) : [];
}

/** A reason the candidate's own reschedule was refused, written for the candidate (safe to show them). */
export class RescheduleError extends Error {}

/**
 * The candidate moves their own interview. The time must be a working slot at
 * least two hours away and within two weeks (the page offers those). Issues a
 * new link (emailed, and returned so the page can move to it).
 */
export async function candidateReschedule(i: InterviewRecord, startsAt: Date, now = new Date()): Promise<{ link: string }> {
  if (selfReschedulesLeft(i) <= 0) throw new RescheduleError("This interview can't be moved from here. Please reply to the invitation email.");
  const t = startsAt.getTime();
  if (Number.isNaN(t) || t < now.getTime() + 2 * 3600_000 - 60_000 || t > now.getTime() + 14 * 86400_000 || !isWorkingSlot(startsAt, rulesOf(i))) {
    throw new RescheduleError("Please choose one of the times shown.");
  }
  // Only a time the page offered (the list is recomputed; allow for a page left open a few minutes).
  // The chain of slots depends on when the page was loaded, so check the lists it could have shown in the last 3 hours.
  const offered = new Set<number>();
  for (let back = 0; back <= 6; back++) {
    for (const d of workingSlots(new Date(now.getTime() - back * 30 * 60_000), rulesOf(i), 8, { minLeadHours: 2, gapHours: 3, maxDays: 14 })) offered.add(d.getTime());
  }
  if (!offered.has(t)) throw new RescheduleError("Please choose one of the times shown.");
  // Count it first (atomic), so a double click can't move it twice past the limit.
  const counted = await updateInterview(i.id, { $inc: { selfReschedules: 1 } }, { selfReschedules: i.selfReschedules ?? { $exists: false }, status: i.status });
  if (!counted) throw new RescheduleError("The interview changed meanwhile. Please reload the page.");
  let updated: InterviewRecord | null = null;
  try {
    updated = await scheduleInterview(i.id, startsAt, "candidate");
  } catch (e) {
    await updateInterview(i.id, { $inc: { selfReschedules: -1 } });
    throw e;
  }
  const link = updated && interviewLink(updated);
  if (!link) {
    // Not moved after all: give the move back.
    if (!updated) await updateInterview(i.id, { $inc: { selfReschedules: -1 } }, { selfReschedules: { $gt: 0 } });
    throw new RescheduleError("Something went wrong. Please reload the page.");
  }
  // HR is told (GrowthValley's "extended the deadline" email).
  // The move is done: a failed HR email must not tell the candidate it failed.
  await tellHr(i, `AI interview: ${i.candidate.name} changed the interview time (${i.position})`, [
    `${i.candidate.name} (${i.candidate.email}) picked a new time for the AI interview for ${i.position}.`,
    `Time: ${i.schedule ? formatInZone(i.schedule.startsAt, zoneOf(i)) : "not set"} → ${formatInZone(startsAt, zoneOf(i))}${updated?.schedule ? ` (link open until ${formatInZone(updated.schedule.closesAt, zoneOf(i))})` : ""}.`,
    "",
    `Interview: ${adminInterviewUrl(i.id)}`,
  ]).catch((e) => console.error("[ai-interview] HR notice of a candidate reschedule failed:", e instanceof Error ? e.message : e));
  return { link };
}

// --- HR alerts the candidate's interview page raises (GrowthValley's tellHr) ---------------------------------

/** The candidate asked for another way to take the interview. */
export async function alertAccommodation(i: InterviewRecord, reason: string): Promise<void> {
  await tellHr(i, `AI interview: ${i.candidate.name} asks for another way to take it (${i.position})`, [
    `${i.candidate.name} (${i.candidate.email}) cannot take the AI interview for ${i.position} with camera and microphone and asked for another way.`,
    "",
    `Reason: ${reason}`,
    "",
    `Allow a written interview or arrange another assessment here: ${adminInterviewUrl(i.id)}`,
  ]);
}

/** The candidate has used every start allowed (HR is emailed once per interview; a new deadline gives fresh starts). */
export async function alertNoStartsLeft(i: InterviewRecord): Promise<void> {
  const first = await updateInterview(i.id, { $set: { resumeAlertAt: new Date() } }, { resumeAlertAt: { $exists: false } });
  if (!first) return;
  await tellHr(i, `AI interview: ${i.candidate.name} has no starts left (${i.position})`, [
    `${i.candidate.name} (${i.candidate.email}) tried to continue the AI interview for ${i.position}, but has used all ${startsAllowedOf(i.config)} start(s) allowed after interruptions.`,
    "Their answers so far are kept. To let them continue, give the interview a new deadline (this also gives fresh starts), or use \"Allow one more start\" on the interview page.",
    "",
    `Interview: ${adminInterviewUrl(i.id)}`,
  ]);
}

/** Default "days to complete" for a manual send (the setting, kept within 1–30). */
export const defaultDaysOf = (linkOpenDays: number) => Math.min(30, Math.max(1, Math.floor(linkOpenDays || 3)));
