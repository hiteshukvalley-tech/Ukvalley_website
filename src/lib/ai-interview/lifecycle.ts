import "server-only";
import { ensureIntegrationKeys } from "@/lib/integration-keys";
import { randomUUID } from "node:crypto";
import { getApplication, openResume, statusStage, updateApplication, type Application } from "@/lib/applications-store";
import { getDb } from "@/lib/db/client";
import { isApplicationStatus, type ApplicationStatus } from "@/lib/applications-validation";
import { builtInRecords, getCareerForAdmin } from "@/lib/careers-store";
import { formatExperience } from "@/lib/careers-shared";
import { rangeOf, type SalaryJob } from "@/lib/salary-fit";
import { hashToken, newToken, encryptText } from "./crypto";
import { evaluateInterview, followUp, planInterview, type InterviewContext } from "./ai";
import { calendarEventId, cancelEvent, CalendarNotConnected, upsertEvent } from "./google-calendar";
import { cancelJobs, enqueue, listJobs, registerJobHandler, PermanentJobError, type Job } from "./jobs";
import { adminInterviewUrl, interviewLink, sendDecisionEmail, sendNotification, tellHr, type NotifyJob } from "./notify";
import { aiDecisionLabel, applicationMove, decisionBlocked, type AiDecision } from "./decision";
import { evaluationOutcomeLabel, scoreInterview, type ScoreRow } from "./scoring";
import { applicationStatusLabel } from "@/lib/applications-validation";
import { deleteRecording } from "./recordings";
import { settingsForJob } from "./settings-store";
import { compareSpoken, rewrittenNote, type AnswerSource } from "./answer-check";
import { integrityOf, integrityText } from "./integrity";
import { writtenRefusal } from "./hr-detail";
import { reusableTest } from "./fixed-test";
import { followUpBudget, interviewEndsAt, mayFollowUp, MCQ_GRACE_MS, startsLeftOf, testTimedOut } from "./rules";
import {
  audit, col, createInterview, getInterview, latestForApplication, logNotification, sentToRecipientSince, updateInterview,
  type AutomationDone, type EvaluationResult, type InterviewAnswer, type InterviewQuestion, type InterviewRecord, type McqQuestion,
} from "./store";
import {
  ANSWER_MAX, DEFAULT_AUTOMATION, FLAGS_MAX, automationOutcome, classifyExperience, criteriaRowsOf, sectionRowsOf, companyZone, deadlineReminderHours,
  deadlineReminderSendable, endOfDayAfter, formatInZone, inactiveMinutesOf, languageOf, nextWorkingSlot,
  reminderDueAt, safeTimeZone, type HrDecision, type InterviewMode, type Recommendation, type ReminderOffset, type SectionKey,
} from "./types";
import { WHATSAPP_VIA_REMINDER, isEmailOnlyKind, type NotificationKind } from "./templates";

// The AI interview workflow: from an application to an evaluated interview.
// Server-only. Every step writes to the audit trail. Long or failure-prone
// work (emails, WhatsApp, calendar, the AI plan and evaluation) runs as a
// background job (jobs.ts), so a slow provider never blocks a request.

const SYSTEM = "system";

/** The later of two times. */
const laterOf = (a: Date, b: Date) => (a.getTime() >= b.getTime() ? a : b);

// --- creating and scheduling ------------------------------------------------------------------

/**
 * Called after someone applies (careers/apply). Creates the interview and,
 * when automatic scheduling is on, schedules it and sends the invitation.
 * Does nothing when AI interviews are off for this job. Never throws.
 */
export async function onApplicationCreated(app: Application): Promise<void> {
  try {
    await ensureIntegrationKeys();
    const config = await settingsForJob(app.careerSlug);
    if (!config.enabled) return;
    const interview = await createFromApplication(app, SYSTEM, 1);
    if (!config.autoSchedule) return;
    if (config.startRightAway) {
      // The interview starts a couple of minutes after applying, any time of
      // day, and the invitation goes out at that moment: the link in it opens
      // the interview at once, never "too early". Questions are prepared
      // straight away (and on start, if still missing).
      const startsAt = new Date(Date.now() + Math.max(0, config.inviteDelayMinutes) * 60_000);
      startsAt.setSeconds(0, 0);
      if (startsAt.getTime() < Date.now()) startsAt.setTime(startsAt.getTime() + 60_000);
      // Open for `linkOpenDays` days, until 11:59 pm on the last one in the company time zone (as on GrowthValley).
      await scheduleInterview(interview.id, startsAt, SYSTEM, { inviteAt: startsAt, closesAt: endOfDayAfter(startsAt, config.linkOpenDays, companyZone(config)) });
      return;
    }
    await scheduleInterview(interview.id, nextWorkingSlot(new Date(), {
      delayHours: config.scheduleDelayHours,
      startHour: config.workdayStartHour,
      endHour: config.workdayEndHour,
      skipSundays: config.skipSundays,
      durationMinutes: config.durationMinutes,
      timeZone: companyZone(config),
    }), SYSTEM);
  } catch (e) {
    console.error("[ai-interview] could not start the interview workflow:", e instanceof Error ? e.message : e);
  }
}

async function createFromApplication(app: Application, by: string, attempt: number, mode?: InterviewMode): Promise<InterviewRecord> {
  const config = await settingsForJob(app.careerSlug);
  const interview = await createInterview({
    applicationId: app.id,
    careerSlug: app.careerSlug,
    attempt,
    mode,
    position: app.position,
    experienceType: classifyExperience(app.experience, config.fresherBelowYears),
    config,
    createdBy: by,
    candidate: {
      name: app.name,
      email: app.email,
      phone: app.phone,
      location: app.location,
      experience: app.experience,
      currentCompany: app.currentCompany ?? "",
      skills: app.skills ?? "",
      education: app.education ?? "",
      whatsappOptIn: app.whatsappOptIn === true,
      timeZone: safeTimeZone(app.timeZone),
    },
  });
  await audit({ interviewId: interview.id, applicationId: app.id, candidateName: app.name, action: "created", by, detail: `${interview.experienceType} interview, attempt ${attempt}` });
  return interview;
}

/** HR creates an interview for an application that has none (or asks for another one). */
export async function createForApplication(applicationId: string, by: string, startsAt: Date | null, mode?: InterviewMode): Promise<InterviewRecord> {
  const app = await getApplication(applicationId);
  if (!app) throw new Error("That application no longer exists.");
  const prev = await latestForApplication(applicationId);
  if (prev && ["scheduled", "in_progress", "interrupted", "accommodation", "unscheduled"].includes(prev.status)) {
    throw new Error("This applicant already has an open AI interview. Reschedule or cancel it instead.");
  }
  const interview = await createFromApplication(app, by, (prev?.attempt ?? 0) + 1, mode);
  if (startsAt) return (await scheduleInterview(interview.id, startsAt, by)) ?? interview;
  return interview;
}

/** "Days to complete" choices (GrowthValley). */
export const DAYS_TO_COMPLETE = [1, 2, 3, 5, 7, 10, 14] as const;

/**
 * Sends the interview now (GrowthValley's deadline model, next to the scheduled slots): the
 * link opens at once and closes at 11:59 pm (company time zone) `days` days later (default: the
 * interview's "days to take it" setting).
 */
export async function sendNow(id: string, by: string, days?: number): Promise<InterviewRecord | null> {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  const d = Number.isInteger(days) && days! >= 1 && days! <= 30 ? days! : Math.max(1, i.config.linkOpenDays || 3);
  const startsAt = new Date();
  startsAt.setSeconds(0, 0);
  return scheduleInterview(id, startsAt, by, { inviteAt: startsAt, closesAt: endOfDayAfter(startsAt, d, companyZone(i.config)) });
}

/**
 * HR "Send AI interview" on an application (or the bulk "Invite applicants"): creates the
 * interview and sends the invitation at once, open for `days` days. Refused when AI interviews
 * are off (globally or for the job) or the applicant already has an open interview.
 */
export async function sendAiInterview(applicationId: string, by: string, opts: { days?: number; mode?: InterviewMode } = {}): Promise<InterviewRecord> {
  const app = await getApplication(applicationId);
  if (!app) throw new Error("That application no longer exists.");
  const config = await settingsForJob(app.careerSlug);
  if (!config.enabled) throw new Error("AI interviews are switched off (for this job, or in AI interview settings).");
  const created = await createForApplication(applicationId, by, null, opts.mode);
  return (await sendNow(created.id, by, opts.days)) ?? created;
}

/**
 * A new interview for the same application, e.g. after a technical problem (GrowthValley's
 * retake): the old one is cancelled with the reason "Retake" (answers, score and recording are
 * kept), the new one gets a new link and invitation, and the two are linked (retakeOf / retakenBy).
 */
export async function retakeInterview(id: string, by: string, days?: number): Promise<InterviewRecord> {
  const old = await getInterview(id);
  if (!old) throw new Error("That interview no longer exists.");
  if (old.withdrawnAt) throw new Error("The candidate withdrew their consent, so this interview cannot be retaken.");
  if (old.retakenBy) throw new Error("This interview has already been retaken.");
  if (!["completed", "expired"].includes(old.status)) throw new Error("Only a completed or expired interview can be retaken. Use Resend or Deadline for an open one.");
  const app = await getApplication(old.applicationId);
  if (!app) throw new Error("That application no longer exists.");
  const newId = randomUUID();
  // Claimed first (atomic): of two clicks at once only one creates an interview and emails the candidate.
  const claimed = await updateInterview(
    id,
    { $set: { status: "cancelled", retakenBy: newId, device: null, cancel: { at: new Date(), by, reason: "Retake", notified: false } } },
    { status: { $in: ["completed", "expired"] }, retakenBy: { $exists: false } }
  );
  if (!claimed) throw new Error("This interview has already been retaken.");
  await cancelJobs(id, ["reminder:", "close:", "plan:"]);
  let created: InterviewRecord;
  try {
    const config = await settingsForJob(app.careerSlug);
    const latest = await latestForApplication(old.applicationId);
    created = await createInterview({
      id: newId,
      retakeOf: old.id,
      applicationId: app.id,
      careerSlug: app.careerSlug,
      attempt: Math.max(old.attempt, latest?.attempt ?? 0) + 1,
      mode: old.mode,
      position: app.position,
      experienceType: classifyExperience(app.experience, config.fresherBelowYears),
      config,
      createdBy: by,
      candidate: old.candidate,
    });
  } catch (e) {
    // Not created: the old interview goes back to how it was.
    await updateInterview(id, { $set: { status: old.status }, $unset: { retakenBy: "", cancel: "" } }, { retakenBy: newId });
    throw e;
  }
  await audit({ interviewId: id, applicationId: old.applicationId, candidateName: old.candidate.name, action: "retake", by, detail: "Replaced by a new interview (retake); answers and score kept here" });
  await audit({ interviewId: newId, applicationId: old.applicationId, candidateName: old.candidate.name, action: "created", by, detail: `Retake of attempt ${old.attempt}` });
  return (await sendNow(newId, by, days)) ?? created;
}

/**
 * A new link for an open interview (GrowthValley's "Send a new link and stop the old one"):
 * the same start and close times, a new link in a new invitation.
 */
export async function reissueLink(id: string, by: string): Promise<InterviewRecord | null> {
  const i = await getInterview(id);
  if (!i?.schedule) throw new Error("Only a scheduled interview has a link.");
  if (!["scheduled", "interrupted"].includes(i.status)) throw new Error(i.status === "in_progress" ? "The candidate is taking this interview right now." : "Only an open interview has a link to replace.");
  const updated = await scheduleInterview(id, i.schedule.startsAt, by, { closesAt: i.schedule.closesAt, kind: "invite" });
  if (updated) await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "link_replaced", by, detail: "New link sent; the old one no longer works" });
  return updated;
}

/**
 * Sets (or changes) the interview time. Issues a new link (the old one stops
 * working), releases the device lock, replaces the reminders, updates the
 * calendar and notifies the candidate. An interrupted interview continues
 * where it stopped.
 */
export async function scheduleInterview(
  id: string,
  startsAt: Date,
  by: string,
  /** inviteAt: send the invitation at this time instead of now (reminders due by then are skipped); closesAt: when the link closes, instead of joinWindowHours after the start; kind: the email to send (default: invite, or "new time" for a reschedule) */
  opts: { inviteAt?: Date; closesAt?: Date; kind?: NotificationKind } = {}
): Promise<InterviewRecord | null> {
  const current = await getInterview(id);
  if (!current) throw new Error("That interview no longer exists.");
  if (["completed", "cancelled"].includes(current.status)) throw new Error("A completed or cancelled interview can't be scheduled. Request another assessment instead.");
  // An open accommodation request must be answered first, or a new time would send a video interview and drop the request.
  if (current.status === "accommodation") throw new Error("The candidate asked for another way to interview. Answer the request first (allow a written interview, or keep video), then pick a time.");
  // A new time issues a new link, which would cut off a candidate mid-interview.
  if (current.status === "in_progress") throw new Error("The candidate is taking this interview right now. Reschedule it after it ends or is interrupted.");
  const reschedule = current.schedule !== null;
  const version = (current.schedule?.version ?? 0) + 1;
  // Without a deadline given, the link stays open for "Link stays open" hours after the start, but
  // never closes before 11:59 PM on the last of the "Days to complete" (company time zone), as the
  // settings promise (QA: invited 11:05 am, link closed 24 hours later to the minute).
  const closesAt =
    opts.closesAt && opts.closesAt > startsAt
      ? opts.closesAt
      : laterOf(new Date(startsAt.getTime() + current.config.joinWindowHours * 3600_000), endOfDayAfter(startsAt, current.config.linkOpenDays || 1, companyZone(current.config)));
  const token = newToken();
  const resumes = current.answers.length > 0;
  const status = resumes ? "interrupted" : "scheduled";
  const updated = await updateInterview(id, {
    $set: {
      schedule: { startsAt, closesAt, version },
      tokenHash: hashToken(token),
      tokenEnc: encryptText(token, "link"),
      device: null,
      status,
    },
    // The interview continues: its recording is no longer up for deletion.
    $unset: { "recording.deleteAfter": "" },
  }, { status: { $nin: ["in_progress", "completed", "cancelled", "accommodation"] } });
  if (!updated) {
    const now = await getInterview(id);
    if (now?.status === "in_progress") throw new Error("The candidate is taking this interview right now. Reschedule it after it ends or is interrupted.");
    return null;
  }
  await cancelJobs(id, ["reminder:", "close:", "plan:"]);

  const kind: NotificationKind = opts.kind ?? (reschedule ? "rescheduled" : "invite");
  await queueNotification(updated, kind, {}, "", opts.inviteAt);
  const now = Date.now();
  const inviteAt = opts.inviteAt?.getTime();
  for (const offset of updated.config.reminders) {
    const due = reminderDueAt(startsAt, offset);
    // Skip reminders whose time has passed (except "at the start", which is sent when due).
    if (due.getTime() < now - 60_000) continue;
    // A delayed invitation already says "starts now": no reminder at (or before) the same moment.
    if (inviteAt !== undefined && due.getTime() <= inviteAt + 60_000) continue;
    for (const channel of channelsFor(updated)) {
      await enqueue(`reminder:${id}:v${version}:${offset}:${channel}`, "notify", id, due, { kind: "reminder", channel, offset, version, logId: randomUUID() });
    }
  }
  // A right-away link ("Days to complete") starts when the invitation goes out, so every
  // reminder "before the start" is already past. Remind a candidate who hasn't started yet
  // N hours before the deadline instead (GrowthValley's reminders.hoursBefore).
  if (opts.inviteAt !== undefined) await queueDeadlineReminders(updated, { invitedAt: opts.inviteAt, deadline: closesAt, version });
  if (updated.config.channels.calendar) await enqueue(`calendar:${id}:v${version}`, "calendar", id, new Date(), { action: "upsert", version });
  await enqueue(`close:${id}:v${version}`, "close_window", id, closesAt, { version });
  // Prepare the questions in advance, so the interview starts at once.
  if (!updated.questions.length) await enqueue(`plan:${id}:v${version}`, "plan", id, new Date(Math.max(now, startsAt.getTime() - 6 * 3600_000)), {}, 3);
  await audit({
    interviewId: id, applicationId: updated.applicationId, candidateName: updated.candidate.name,
    // Read by HR in the audit trail: the company time zone, not raw UTC timestamps.
    action: reschedule ? "rescheduled" : "scheduled", by, detail: `${formatInZone(startsAt, companyZone(updated.config))} (link open until ${formatInZone(closesAt, companyZone(updated.config))})`,
  });
  return updated;
}

/**
 * GrowthValley's deadline reminders for an interview sent with "Days to complete": one email
 * (and WhatsApp) `h` hours before the deadline for each h in Settings → reminderHoursBeforeDeadline
 * (default 24 and 1), only when the invitation came early enough for it to make sense
 * (max(1.25 × h, h + 2) hours before the deadline) and only while the interview isn't started
 * (onNotify drops it otherwise). Replaces nothing: callers cancel the old "reminder:" jobs first.
 */
export async function queueDeadlineReminders(i: InterviewRecord, opts: { invitedAt: Date; deadline: Date; version: number }) {
  const now = Date.now();
  for (const h of deadlineReminderHours(i.config.reminderHoursBeforeDeadline)) {
    const due = new Date(opts.deadline.getTime() - h * 3600_000);
    if (due.getTime() < now - 60_000 || due.getTime() <= opts.invitedAt.getTime() + 60_000) continue;
    if (!deadlineReminderSendable(h, opts.invitedAt, opts.deadline)) continue;
    for (const channel of channelsFor(i)) {
      await enqueue(`reminder:${i.id}:v${opts.version}:dl${h}:${channel}`, "notify", i.id, due, { kind: "reminder", channel, hoursBefore: h, closing: true, version: opts.version, logId: randomUUID() });
    }
  }
}

const channelsFor = (i: InterviewRecord): ("email" | "whatsapp")[] => [
  ...(i.config.channels.email ? (["email"] as const) : []),
  ...(i.config.channels.whatsapp && i.candidate.whatsappOptIn ? (["whatsapp"] as const) : []),
];

export async function queueNotification(i: InterviewRecord, kind: NotificationKind, extra: { reason?: string; offset?: ReminderOffset }, keySuffix = "", at?: Date) {
  const version = i.schedule?.version ?? 0;
  const channels = kind === "hr_evaluation" ? (["email"] as const) : isEmailOnlyKind(kind) && !WHATSAPP_VIA_REMINDER.includes(kind) ? channelsFor(i).filter((c) => c === "email") : channelsFor(i);
  for (const channel of channels) {
    const key = `notify:${i.id}:${kind}:v${version}:${channel}${keySuffix}`;
    await enqueue(key, "notify", i.id, at ?? new Date(), { kind, channel, ...extra, version, logId: randomUUID() });
  }
}

/**
 * HR cancels an interview (also one under way): the link stops working at once. The reason is
 * internal (GrowthValley); `notify` (default on) emails the candidate and removes the calendar event.
 */
export async function cancelInterview(id: string, by: string, reason: string, opts: { notify?: boolean } = {}): Promise<InterviewRecord | null> {
  const before = await getInterview(id);
  if (!before) return null;
  const notify = opts.notify !== false;
  const note = reason.trim().slice(0, 500);
  const updated = await updateInterview(
    id,
    { $set: { status: "cancelled", device: null, cancel: { at: new Date(), by, reason: note, notified: notify && !!before.schedule } } },
    { status: { $in: ["unscheduled", "scheduled", "accommodation", "in_progress", "interrupted", "missed", "expired"] } }
  );
  if (!updated) throw new Error("Only an interview that is not completed or cancelled can be cancelled.");
  // Every pending job except a recording purge already set (expired or missed earlier).
  await cancelJobs(id, ["notify:", "reminder:", "calendar:", "close:", "plan:", "evaluate:"]);
  await scheduleRecordingPurge(updated);
  if (before.schedule && notify) await queueNotification(updated, "cancelled", {});
  if (before.calendar.eventId && (notify || before.calendar.status === "created")) await enqueue(`calendar:${id}:cancel`, "calendar", id, new Date(), { action: "cancel" });
  await audit({ interviewId: id, applicationId: updated.applicationId, candidateName: updated.candidate.name, action: "cancelled", by, detail: `${note || "No reason given"}${notify && before.schedule ? " · candidate emailed" : " · candidate not emailed"}` });
  return updated;
}

/** HR "Send reminder now". */
export async function sendReminderNow(id: string, by: string) {
  const i = await getInterview(id);
  if (!i || !i.schedule || !["scheduled", "interrupted", "accommodation"].includes(i.status)) throw new Error("Reminders go only to scheduled interviews.");
  await queueNotification(i, "reminder", {}, `:manual:${Date.now()}`);
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "reminder_sent", by });
}

/** HR lets the candidate continue on another device (after a lost cookie, a new laptop…). */
export async function releaseDevice(id: string, by: string) {
  const i = await updateInterview(id, { $set: { device: null } });
  if (i) await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "device_released", by });
}

/** Accommodation: the candidate answers in writing, without camera or microphone. */
export async function setMode(id: string, mode: InterviewMode, by: string, note = "") {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  // GrowthValley: a written (text-only) interview only while the link is open; a closed one would get an
  // email with a dead link.
  if (mode === "text") {
    const refusal = writtenRefusal(i);
    if (refusal) throw new Error(refusal);
  }
  const set: Record<string, unknown> = { mode };
  if (i.status === "accommodation") {
    // The link already closed while HR was deciding: it shows as missed/unfinished, waiting for a new time.
    const closed = !i.schedule || i.schedule.closesAt.getTime() <= Date.now();
    set.status = closed ? (i.answers.length ? "expired" : "missed") : i.answers.length ? "interrupted" : "scheduled";
    set["accommodation.resolvedAt"] = new Date();
    set["accommodation.resolution"] = mode === "text" ? `Written interview allowed. ${note}`.trim() : note || "Video interview kept.";
    set["accommodation.decision"] = mode === "text" ? "text_allowed" : "declined";
    set["accommodation.decidedBy"] = by;
    if (note) set["accommodation.hrNote"] = note;
  }
  const updated = await updateInterview(id, { $set: set });
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: mode === "text" ? "text_mode_allowed" : "video_mode_set", by, detail: note });
  return updated;
}

// --- context for the AI -------------------------------------------------------------------------------

async function readResume(applicationId: string): Promise<Buffer | null> {
  try {
    const r = await openResume(applicationId);
    if (!r) return null;
    const parts: Uint8Array[] = [];
    const reader = r.stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
    return Buffer.concat(parts);
  } catch {
    return null;
  }
}

export async function contextFor(i: InterviewRecord): Promise<InterviewContext> {
  const [career, app, resumePdf] = await Promise.all([
    i.careerSlug ? getCareerForAdmin(i.careerSlug).then((c) => c ?? builtInRecords.find((b) => b.slug === i.careerSlug) ?? null) : null,
    getApplication(i.applicationId),
    readResume(i.applicationId),
  ]);
  return {
    position: i.position,
    experienceType: i.experienceType,
    job: career
      ? {
          summary: career.summary,
          responsibilities: career.responsibilities,
          requirements: career.requirements,
          qualifications: career.qualifications ?? [],
          experienceText: formatExperience(career.experienceMin, career.experienceMax),
        }
      : null,
    candidate: {
      experience: i.candidate.experience,
      currentCompany: i.candidate.currentCompany,
      skills: i.candidate.skills,
      education: i.candidate.education,
      coverLetter: app?.coverLetter ?? "",
    },
    resumePdf,
    config: i.config,
    candidateFirstName: i.candidate.name.trim().split(/\s+/)[0] ?? "",
    salary: (() => {
      const range = career ? rangeOf(career as SalaryJob) : null;
      const expected = typeof app?.expectedSalaryAmount === "number" ? app.expectedSalaryAmount : null;
      // Only in the same unit as the job's range (the amount is stored in the role's unit when it applied).
      const same = !range || !app?.expectedSalaryPeriod || app.expectedSalaryPeriod === range.period;
      return { expected: same ? expected : null, range: range ? { min: range.min, max: range.max } : null };
    })(),
  };
}

/** Generates the questions and the test once; a second call (or a race) keeps the first plan. */
export async function ensurePlan(id: string): Promise<InterviewRecord> {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  if (i.questions.length) return i;
  // A job with an approved fixed question set (Settings per job): every candidate gets those
  // questions, in order, and the AI is not asked for questions (only the greeting, closing and
  // test: GrowthValley's fixed set); follow-ups stay personal. The test is written once and
  // reused: a later candidate with the same set, language and test size gets the same test.
  const set = await (await import("./question-set-store")).fixedSetFor(i.careerSlug).catch(() => null);
  const fixed = set?.questions ?? null;
  const shared = set ? await sharedFixedTest(i, set.version) : null;
  const ctx = await contextFor(i);
  const plan = await planInterview(ctx, { fixed, reuseMcq: shared?.map((m) => ({ question: m.question, options: m.options, correctIndex: m.correctIndex, topic: m.topic })) ?? null });
  const questions: InterviewQuestion[] = plan.questions.map((q) => ({ ...q, id: shortId() }));
  // The shared test keeps its question ids, so every candidate's answers line up.
  const mcq = plan.mcq.length ? { questions: plan.mcqReused && shared ? shared.map((m) => ({ ...m, options: [...m.options] })) : plan.mcq.map((m) => ({ ...m, id: shortId() })) } : null;
  const planInfo = {
    "plan.generatedAt": new Date(),
    "plan.language": languageOf(i.config.language),
    // GrowthValley's plan.resumeUsed: the resume PDF was read for the questions.
    "plan.resumeUsed": !!ctx.resumePdf,
    ...(plan.difficulty ? { "plan.difficulty": plan.difficulty, "plan.difficultyReason": plan.difficultyReason ?? null } : {}),
    ...(set ? { "plan.fixedSet": set.version, "plan.mcqReused": !!plan.mcqReused } : {}),
  };
  const updated = await updateInterview(
    id,
    {
      $set: { questions, mcq, planModel: plan.model, greeting: plan.greeting, closing: plan.closing, ...planInfo },
      $unset: { "plan.failedAt": "", "plan.error": "", ...(set ? {} : { "plan.fixedSet": "", "plan.mcqReused": "" }) },
    },
    { "questions.0": { $exists: false } }
  );
  if (updated) {
    await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "questions_generated", by: SYSTEM, detail: `${questions.length} questions${fixed?.length ? " (fixed question set)" : ""}, ${mcq?.questions.length ?? 0} test questions${plan.mcqReused ? " (same test as other candidates)" : ""} (${plan.model})` });
    return updated;
  }
  return (await getInterview(id))!;
}

const shortId = () => randomUUID().replace(/-/g, "").slice(0, 10);

/**
 * The test of the latest other interview of this job with the same fixed set, language and test
 * size (GrowthValley's reusableMcq), or null: then the AI writes it (once; the next candidate reuses it).
 */
async function sharedFixedTest(i: InterviewRecord, version: string): Promise<McqQuestion[] | null> {
  const count = i.config.mcqEnabled ? i.config.mcqCount : 0;
  if (!count || !i.careerSlug) return null;
  try {
    const other = await col()
      .find(
        { careerSlug: i.careerSlug, _id: { $ne: i.id }, "plan.fixedSet": version, "plan.language": languageOf(i.config.language), [`mcq.questions.${count - 1}`]: { $exists: true } },
        { projection: { "mcq.questions": 1 } }
      )
      .sort({ "plan.generatedAt": -1 })
      .limit(1)
      .next();
    return reusableTest(other?.mcq?.questions, count);
  } catch {
    return null;
  }
}

/** A failed attempt to prepare the questions may be retried after this. */
export const PLAN_RETRY_MS = 30_000;
/** A preparation still marked as running after this is treated as lost (server restarted). */
const PLAN_STUCK_MS = 5 * 60_000;

/** Whether the questions should be (re)prepared now: none yet, not running, and not just failed. */
export function planDue(i: Pick<InterviewRecord, "questions" | "plan">, now = Date.now()): boolean {
  if (i.questions.length) return false;
  const p = i.plan ?? {};
  const started = p.startedAt ? new Date(p.startedAt).getTime() : 0;
  const failed = p.failedAt ? new Date(p.failedAt).getTime() : 0;
  const running = started > failed && now - started < PLAN_STUCK_MS;
  if (running) return false;
  return !failed || now - failed > PLAN_RETRY_MS;
}

/**
 * Prepares the questions for an interview the candidate already started (the
 * waiting screen polls meanwhile). Claimed atomically, so overlapping polls run
 * it once. On failure the time is noted (the page says "One moment, please"
 * and it is tried again) and HR is emailed once. Never throws.
 */
export async function preparePlanInBackground(id: string): Promise<void> {
  const now = new Date();
  const cur = await getInterview(id);
  if (!cur || !planDue(cur, now.getTime())) return;
  const claimed = await updateInterview(id, { $set: { "plan.startedAt": now } }, { "questions.0": { $exists: false }, $or: [{ "plan.startedAt": { $exists: false } }, { "plan.startedAt": cur.plan?.startedAt ?? null }] });
  if (!claimed) return;
  try {
    await ensurePlan(id);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[ai-interview] plan failed:", message);
    const failed = await updateInterview(id, { $set: { "plan.failedAt": new Date(), "plan.error": message.slice(0, 300) }, $inc: { "plan.failures": 1 } });
    await audit({ interviewId: id, applicationId: cur.applicationId, candidateName: cur.candidate.name, action: "plan_failed", by: SYSTEM, detail: message });
    // HR is told once per interview (the page keeps retrying by itself).
    const first = failed && !failed.plan?.hrEmailedAt ? await updateInterview(id, { $set: { "plan.hrEmailedAt": new Date() } }, { "plan.hrEmailedAt": { $exists: false } }) : null;
    if (first) {
      await tellHr(first, `AI interview problem: questions not prepared for ${first.candidate.name} (${first.position})`, [
        `${first.candidate.name} (${first.position}) started the AI interview, but the AI could not prepare the questions: ${message}`,
        "",
        "The interview page keeps trying automatically while the candidate waits. Check the Claude API key and credit in Admin, API keys.",
        "",
        `Interview: ${adminInterviewUrl(first.id)}`,
      ]);
    }
  }
}

// --- the candidate's session ------------------------------------------------------------------------------

/** The question to answer now: the first one without an answer. */
export function currentQuestion(i: Pick<InterviewRecord, "questions" | "answers">): InterviewQuestion | null {
  const answered = new Set(i.answers.map((a) => a.questionId));
  return i.questions.find((q) => !answered.has(q.id)) ?? null;
}

/** Every question answered and the test (if any) submitted: only "finish" is left. */
export function nothingLeft(i: Pick<InterviewRecord, "questions" | "answers" | "mcq">): boolean {
  return i.questions.length > 0 && !currentQuestion(i) && (!i.mcq || Boolean(i.mcq.submittedAt));
}

/**
 * When the link really closes for this interview. The scheduled close applies
 * to starting it; an interview already under way keeps a grace period (its
 * length plus the test plus 30 minutes from the first start), so a candidate
 * who started near the end of the window isn't cut off mid-question.
 */
export function effectiveClosesAt(i: Pick<InterviewRecord, "schedule" | "startedAt" | "status" | "config">): Date | null {
  if (!i.schedule) return null;
  const running = i.status === "in_progress" || i.status === "interrupted";
  if (!running || !i.startedAt) return i.schedule.closesAt;
  const grace = i.startedAt.getTime() + (i.config.durationMinutes + i.config.mcqMinutes + 30) * 60_000;
  return new Date(Math.max(i.schedule.closesAt.getTime(), grace));
}

export type AnswerInput = {
  questionId: string;
  text: string;
  /** how it was given (spoken, typed, or both) and what speech-to-text heard */
  source: AnswerSource;
  spoken?: string;
  startedAt: Date;
  skipped: boolean;
  offsetMs?: number;
  segment?: number;
};

const INPUT_OF: Record<AnswerSource, InterviewAnswer["input"]> = { speech: "speech", mixed: "speech_edited", typed: "typed" };

/** The main-question number (1…) of a question; a follow-up has its main question's number. */
export function mainNumberOf(questions: Pick<InterviewQuestion, "id" | "followUpOf">[], id: string): number {
  let n = 0;
  for (const q of questions) {
    if (!q.followUpOf) n++;
    if (q.id === id) return Math.max(1, n);
  }
  return Math.max(1, n);
}

/**
 * Saves the answer to the current question and returns the interview after it
 * (with a follow-up question added when the AI asks one). Ignores an answer to
 * any other question, so a double submit or a stale tab can't skip ahead.
 * Follow-ups as on GrowthValley: one per main question, at most half the main
 * questions (and HR's own limit), only within 85% of the interview's length.
 * While the AI decides, the interview is marked, so a reload waits for it.
 */
export async function submitAnswer(i: InterviewRecord, a: AnswerInput): Promise<InterviewRecord> {
  const q = currentQuestion(i);
  if (!q || q.id !== a.questionId) return i;
  const now = new Date();
  const text = a.skipped ? "" : a.text.trim().slice(0, ANSWER_MAX);
  const spoken = a.skipped ? "" : String(a.spoken ?? "").trim().slice(0, ANSWER_MAX);
  const followUp_ = mayFollowUp({
    skipped: a.skipped,
    isFollowUp: Boolean(q.followUpOf),
    answer: text,
    startedAt: i.startedAt,
    now,
    durationMinutes: i.config.durationMinutes,
    mainQuestions: i.questions.filter((x) => !x.followUpOf).length,
    followUpsSoFar: i.questions.filter((x) => x.followUpOf).length,
    followUpsHere: i.questions.filter((x) => x.followUpOf === q.id).length,
    maxFollowUps: i.config.maxFollowUps,
  });
  // Spoken vs final text: what speech-to-text heard is kept, with the share typed or rewritten after it.
  const speechWorked = i.mode === "video" && i.answers.some((x) => x.input === "speech" || x.input === "speech_edited");
  const check = a.skipped ? null : compareSpoken(spoken, text, a.source, { speechWorked });
  const answer: InterviewAnswer = {
    questionId: q.id,
    text,
    input: a.skipped ? "typed" : INPUT_OF[a.source],
    startedAt: a.startedAt,
    endedAt: now,
    ...(a.offsetMs !== undefined ? { offsetMs: a.offsetMs } : {}),
    ...(a.offsetMs !== undefined && a.segment !== undefined ? { segment: a.segment } : {}),
    ...(a.skipped ? { skipped: true } : {}),
    ...(spoken ? { spoken } : {}),
    ...(check && !check.typedOnly ? { typedShare: check.typedShare } : {}),
  };
  const push: Record<string, unknown> = { answers: answer };
  if (check?.rewritten && i.flags.length < FLAGS_MAX) {
    push.flags = { kind: "answer_rewritten", at: now, detail: rewrittenNote(check, mainNumberOf(i.questions, q.id), Boolean(q.followUpOf)).slice(0, 200) };
  }
  const saved = await updateInterview(
    i.id,
    { $push: push, $set: { lastActivityAt: now, ...(followUp_ ? { followUpPendingAt: now } : {}) } },
    { status: "in_progress", "answers.questionId": { $ne: q.id } }
  );
  if (!saved) return (await getInterview(i.id)) ?? i;
  if (!followUp_) return saved;

  try {
    const remaining = followUpBudget(saved.questions.filter((x) => !x.followUpOf).length, saved.config.maxFollowUps) - saved.questions.filter((x) => x.followUpOf).length;
    const fu = await followUp(await contextFor(saved), q, answer, remaining);
    if (fu) {
      const at = saved.questions.findIndex((x) => x.id === q.id) + 1;
      const fq: InterviewQuestion = { id: shortId(), section: q.section, text: fu, intent: `Follow-up to: ${q.text}`, followUpOf: q.id };
      const withFollowUp = await updateInterview(
        saved.id,
        { $push: { questions: { $each: [fq], $position: at } }, $inc: { followUpsUsed: 1 }, $unset: { followUpPendingAt: "" } },
        { status: "in_progress", "questions.followUpOf": { $ne: q.id } }
      );
      if (withFollowUp) return withFollowUp;
    }
  } catch (e) {
    console.error("[ai-interview] follow-up failed:", e instanceof Error ? e.message : e);
  }
  return (await updateInterview(saved.id, { $unset: { followUpPendingAt: "" } })) ?? saved;
}

/**
 * Everything is answered (and the test, if any, submitted): the interview is
 * completed straight away, with no separate "Submit" step (as on GrowthValley).
 * Returns the interview as it is now.
 */
export async function completeIfDone(i: InterviewRecord, by = "candidate"): Promise<InterviewRecord> {
  if (!["in_progress", "interrupted"].includes(i.status) || !nothingLeft(i)) return i;
  return (await completeInterview(i, by)) ?? (await getInterview(i.id)) ?? i;
}

/**
 * Ends an interview at its hard time limit (once, whoever comes first: a
 * request of the page or the background check). An open test is closed with
 * the choices saved so far. It ends even with no answers. Returns the interview.
 */
export async function finishForTime(i: InterviewRecord): Promise<InterviewRecord> {
  let cur = i;
  if (cur.mcq && cur.mcq.startedAt && !cur.mcq.submittedAt) cur = await submitTest(cur, {}, "system");
  const done = await completeInterview(cur, "time_limit");
  if (done) {
    await updateInterview(i.id, { $set: { endedBy: "time_limit" } });
    return (await getInterview(i.id)) ?? done;
  }
  return (await getInterview(i.id)) ?? cur;
}

/** The interview's hard time limit is past (in progress or paused). */
export function pastTimeLimit(i: InterviewRecord, now = new Date()): boolean {
  if (!["in_progress", "interrupted"].includes(i.status)) return false;
  const end = interviewEndsAt(i.config, i);
  return !!end && end <= now;
}

/**
 * One choice of the test, saved as soon as it is clicked (so a reload or a
 * lost connection keeps it). The page sends a question's clicks one after the
 * other, so the newest click wins. Accepted until 60 s after the deadline.
 */
export async function saveTestChoice(i: InterviewRecord, questionId: string, choice: number): Promise<"saved" | "closed" | "unknown"> {
  const m = i.mcq;
  if (!m?.startedAt || m.submittedAt || (m.deadline && Date.now() > m.deadline.getTime() + MCQ_GRACE_MS)) return "closed";
  const q = m.questions.find((x) => x.id === questionId);
  if (!q || !/^[a-z0-9]{1,40}$/i.test(questionId) || !Number.isInteger(choice) || choice < 0 || choice >= q.options.length) return "unknown";
  const ok = await updateInterview(i.id, { $set: { [`mcq.answers.${questionId}`]: choice, lastActivityAt: new Date() } }, { "mcq.submittedAt": { $exists: false } });
  return ok ? "saved" : "closed";
}

/** Starts the timed test. Calling it again returns the same deadline. */
export async function startTest(i: InterviewRecord): Promise<InterviewRecord> {
  if (!i.mcq || i.mcq.startedAt) return i;
  const now = new Date();
  const deadline = new Date(now.getTime() + i.config.mcqMinutes * 60_000);
  return (await updateInterview(i.id, { $set: { "mcq.startedAt": now, "mcq.deadline": deadline } }, { "mcq.startedAt": { $exists: false } })) ?? ((await getInterview(i.id)) as InterviewRecord);
}

/**
 * Scores the test: the choices saved per click, plus the ones sent with the
 * submit while it is open (they are the latest). Sent choices arriving more
 * than 60 s after the deadline are ignored; saved ones are never lost.
 * `auto`: the page's own submit at 0:00, believed only when the server's clock
 * agrees; "system": closed by the server.
 */
export async function submitTest(i: InterviewRecord, chosen: Record<string, number | null>, auto: boolean | "system"): Promise<InterviewRecord> {
  if (!i.mcq || i.mcq.submittedAt) return i;
  const late = i.mcq.deadline ? Date.now() > i.mcq.deadline.getTime() + MCQ_GRACE_MS : false;
  const saved = i.mcq.answers ?? {};
  const answers: Record<string, number | null> = {};
  let correct = 0;
  for (const q of i.mcq.questions) {
    const sent = late ? undefined : chosen[q.id];
    const v = typeof sent === "number" ? sent : saved[q.id];
    const ok = typeof v === "number" && Number.isInteger(v) && v >= 0 && v < q.options.length;
    answers[q.id] = ok ? v : null;
    if (ok && v === q.correctIndex) correct++;
  }
  const score = i.mcq.questions.length ? Math.round((correct / i.mcq.questions.length) * 1000) / 10 : 0;
  return (
    (await updateInterview(
      i.id,
      { $set: { "mcq.answers": answers, "mcq.score": score, "mcq.submittedAt": new Date(), "mcq.autoSubmitted": testTimedOut(i.mcq.deadline, auto) || late } },
      { "mcq.submittedAt": { $exists: false } }
    )) ?? ((await getInterview(i.id)) as InterviewRecord)
  );
}

/**
 * Sets the recording's deletion date (retention period from now) and queues
 * the purge, for an interview that ended any way other than completing it:
 * cancelled, expired or missed. Does nothing without a recording, when the
 * retention period is "keep", or when a date is already set. A reschedule
 * clears the date again (scheduleInterview), and the old purge job then finds
 * no date and leaves the recording alone.
 */
async function scheduleRecordingPurge(i: InterviewRecord): Promise<void> {
  if (i.config.retentionDays <= 0 || i.recording.deletedAt || i.recording.deleteAfter || i.recording.chunks <= 0) return;
  const deleteAfter = new Date(Date.now() + i.config.retentionDays * 86400_000);
  const set = await updateInterview(i.id, { $set: { "recording.deleteAfter": deleteAfter } }, { "recording.deleteAfter": { $exists: false } });
  if (set) await enqueue(`purge:${i.id}:${deleteAfter.getTime()}`, "purge_recordings", i.id, deleteAfter, {}, 5);
}

/** Ends the interview: evaluation, the candidate's thank-you, and the recording's deletion date. */
export async function completeInterview(i: InterviewRecord, by = "candidate", opts: { trigger?: "auto" | "hr" } = {}): Promise<InterviewRecord | null> {
  const deleteAfter = i.config.retentionDays > 0 ? new Date(Date.now() + i.config.retentionDays * 86400_000) : undefined;
  const trigger = opts.trigger ?? "auto";
  const done = await updateInterview(
    i.id,
    { $set: { status: "completed", completedAt: new Date(), "evaluation.state": "pending", "evaluation.trigger": trigger, "evaluation.retry": false, ...(deleteAfter ? { "recording.deleteAfter": deleteAfter } : {}) } },
    { status: { $in: ["in_progress", "interrupted", "expired"] } }
  );
  if (!done) return null;
  await cancelJobs(i.id, ["reminder:", "close:"]);
  // GrowthValley: up to 3 automatic tries; a run HR asked for is tried once.
  await enqueue(`evaluate:${i.id}:${done.evaluation.attempts}`, "evaluate", i.id, new Date(), {}, trigger === "hr" ? 1 : 3);
  if ((by === "candidate" || by === "time_limit") && done.config.candidateCompletionEmail !== false) await queueNotification(done, "completed", {});
  if (deleteAfter) await enqueue(`purge:${i.id}:${deleteAfter.getTime()}`, "purge_recordings", i.id, deleteAfter, {}, 5);
  await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "completed", by, detail: `${done.answers.length} answers` });
  return done;
}

/** Statuses from which a candidate may withdraw consent (also after the interview). */
const WITHDRAWABLE = ["scheduled", "accommodation", "in_progress", "interrupted", "completed", "expired", "missed"];

/**
 * The candidate withdraws consent (interview page, also after the interview):
 * the interview is cancelled, everything the consent covered is deleted (the
 * recording, answers, test, warnings, AI report and shared links) and HR is
 * emailed. The application itself stays.
 */
export async function withdrawConsent(i: InterviewRecord, reason: string): Promise<InterviewRecord | null> {
  if (i.withdrawnAt || !WITHDRAWABLE.includes(i.status)) return null;
  const after = i.status === "completed" || i.status === "expired";
  const note = reason.trim().slice(0, 500);
  const updated = await updateInterview(
    i.id,
    {
      $set: {
        status: "cancelled", withdrawnAt: new Date(), withdrawReason: note, device: null,
        questions: [], answers: [], mcq: null, flags: [], askLog: [], shares: [],
        evaluation: { state: "none", attempts: i.evaluation.attempts },
      },
      $unset: { greeting: "", closing: "", needsReview: "", followUpPendingAt: "", "consent.items": "" },
    },
    { status: i.status }
  );
  if (!updated) return null;
  await cancelJobs(i.id, ["notify:", "reminder:", "calendar:", "close:", "plan:", "evaluate:"]);
  if (i.recording.chunks > 0 && !i.recording.deletedAt) await deleteInterviewRecording(i.id, "candidate").catch(() => {});
  if (i.calendar.eventId && i.calendar.status === "created") await enqueue(`calendar:${i.id}:cancel`, "calendar", i.id, new Date(), { action: "cancel" });
  await audit({
    interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "consent_withdrawn", by: "candidate",
    detail: `${note || "No reason given"}${after ? " · transcript, test answers and AI report deleted" : i.answers.length ? " · answers given so far deleted" : ""}`,
  });
  await tellHr(i, `AI interview: ${i.candidate.name} withdrew consent (${i.position})`, [
    `${i.candidate.name} (${i.candidate.email}) withdrew their consent for the AI interview for ${i.position}${note ? `: ${note}` : "."}`,
    after ? "The interview had already been taken: its recording, transcript, test answers and AI report have been deleted." : "The interview is closed; any recording and any answers given so far have been deleted.",
    "",
    `Details: ${adminInterviewUrl(i.id)}`,
  ]);
  return updated;
}

/**
 * The background checks of the interview room (every minute, jobs.ts): a test
 * whose time ran out but was never submitted (closed tab, lost connection) is
 * closed with the choices saved so far, and interviews past their hard time
 * limit are ended. Both are then completed and scored. Returns the counts.
 */
export async function runRoomChecks(now = new Date()): Promise<{ tests: number; timeLimit: number }> {
  let tests = 0;
  let timeLimit = 0;
  const open = await col()
    .find({ status: { $in: ["in_progress", "interrupted"] }, "mcq.startedAt": { $exists: true }, "mcq.submittedAt": { $exists: false }, "mcq.deadline": { $lt: new Date(now.getTime() - MCQ_GRACE_MS) } }, { projection: { _id: 1 } })
    .limit(50)
    .toArray();
  for (const { _id } of open) {
    const i = await getInterview(_id);
    if (!i?.mcq || i.mcq.submittedAt) continue;
    const scored = await submitTest(i, {}, "system");
    if (await completeInterview(scored, SYSTEM)) tests++;
  }
  // The longest limit is the duration + grace; only interviews started some minutes ago can be due.
  const rows = await col()
    .find({ status: { $in: ["in_progress", "interrupted"] }, "config.hardTimeLimit": true, startedAt: { $lt: new Date(now.getTime() - 5 * 60_000) } }, { projection: { _id: 1 } })
    .limit(100)
    .toArray();
  for (const { _id } of rows) {
    const i = await getInterview(_id);
    if (!i || !pastTimeLimit(i, now)) continue;
    const done = await finishForTime(i);
    if (done.status === "completed") timeLimit++;
  }
  return { tests, timeLimit };
}

/** Whether a started interview may still be continued after a break: a start left ("Starts allowed", GrowthValley's attempts < maxAttempts). */
export function startsLeft(i: Pick<InterviewRecord, "resumes" | "startedAt" | "config">): boolean {
  return startsLeftOf(i) > 0;
}

/**
 * GrowthValley's "Continue your interview" reminder: a candidate who started and then has
 * been inactive for `inactiveMinutes` (Settings, default 30) gets one email (and WhatsApp,
 * with the reminder template) while the link is still open. Handled once per interview
 * (claimed atomically); with no starts left it is not sent and the audit trail says so.
 * Run by the job worker about once a minute. Returns how many were queued.
 */
export async function runContinueReminders(now = new Date()): Promise<number> {
  const t = now.getTime();
  const rows = await col()
    .find(
      { status: { $in: ["in_progress", "interrupted"] }, "schedule.closesAt": { $gt: now }, lastActivityAt: { $lt: new Date(t - 15 * 60_000) }, continueSentAt: { $exists: false }, "config.continueReminder": { $ne: false } },
      { projection: { _id: 1 } }
    )
    .limit(200)
    .toArray();
  let queued = 0;
  for (const { _id } of rows) {
    const i = await getInterview(_id);
    if (!i?.lastActivityAt || !i.schedule || i.config.continueReminder === false) continue;
    if (t - i.lastActivityAt.getTime() < inactiveMinutesOf(i.config) * 60_000) continue;
    const marked = await updateInterview(i.id, { $set: { continueSentAt: now } }, { continueSentAt: { $exists: false }, status: { $in: ["in_progress", "interrupted"] } });
    if (!marked) continue;
    const who = { interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, by: SYSTEM };
    if (!startsLeft(marked)) {
      await audit({ ...who, action: "continue_reminder_skipped", detail: '"Continue your interview" not sent: no starts left (give a new deadline to allow more)' });
      continue;
    }
    await queueNotification(marked, "continue", {}, `:${t}`);
    await audit({ ...who, action: "continue_reminder", detail: `"Continue your interview" (inactive since ${formatInZone(i.lastActivityAt, companyZone(i.config))})` });
    queued++;
  }
  return queued;
}

// --- evaluation -------------------------------------------------------------------------------------------------

/** An evaluation marked running longer than this is treated as crashed (the job may claim it again). */
// Longer than one evaluation can take: the Claude client allows 9 minutes per
// try and retries 3 times (ai.ts), so a slow but healthy run (~36 min worst
// case) is never claimed a second time. A run whose process died is retried
// after this, by the job's next attempt or HR's "Evaluate again".
const EVALUATION_STALE_MS = 40 * 60_000;

export async function runEvaluation(id: string, job?: Pick<Job, "attempts" | "maxAttempts">): Promise<void> {
  // Claimed atomically: two evaluate jobs (a retry and HR's "Evaluate again") never run at the same time.
  const now = new Date();
  const i = await updateInterview(
    id,
    { $set: { "evaluation.state": "running", "evaluation.runningSince": now }, $unset: { "evaluation.retry": "" }, $inc: { "evaluation.attempts": 1 } },
    { status: "completed", $or: [{ "evaluation.state": { $ne: "running" } }, { "evaluation.runningSince": { $lt: new Date(now.getTime() - EVALUATION_STALE_MS) } }, { "evaluation.runningSince": { $exists: false } }] }
  );
  if (!i) {
    const cur = await getInterview(id);
    if (cur?.status === "completed") throw new PermanentJobError("Another evaluation of this interview is already running.");
    throw new PermanentJobError("Only completed interviews are evaluated.");
  }
  try {
    const ctx = await contextFor(i);
    // A test that was part of the interview but never submitted (the interview
    // ended early) counts as 0, so skipping it can never raise the overall score.
    const testSkipped = Boolean(i.mcq && i.mcq.questions.length && !i.mcq.submittedAt);
    const test = i.mcq?.submittedAt && typeof i.mcq.score === "number"
      ? { score: i.mcq.score, detail: `${i.mcq.questions.length} questions${i.mcq.autoSubmitted ? ", submitted automatically when the time ran out" : ""}.` }
      : testSkipped
        ? { score: 0, detail: "Not taken: the interview ended before the test." }
        : null;
    const technicalNotes = i.flags
      .filter((f) => f.kind === "camera_lost" || f.kind === "mic_lost" || f.kind === "resumed" || f.kind === "offline")
      .map((f) => `${f.kind.replace("_", " ")} at ${f.at.toISOString()}`);
    if (!ctx.resumePdf) technicalNotes.push("The resume could not be read.");
    // Nothing answered: no AI call (and no cost); every area scores 0 (GrowthValley).
    const answered = i.answers.filter((a) => !a.skipped && a.text.trim()).length;
    const raw = answered ? await evaluateInterview(ctx, { questions: i.questions, answers: i.answers, test, technicalNotes }) : noAnswerEvaluation(i);

    // The overall score, pass / fail and the recommendation are worked out here, not by the AI
    // (scoring.ts): criteria the interview did not cover are left out and the rest re-weighted.
    // "Scoring" rows of this interview (built-in and HR's own areas; older interviews: the built-in ones).
    const scoring = criteriaRowsOf(i.config);
    const rows: ScoreRow[] = scoring.map(({ key: k, weight }) => ({ weight, assessed: raw.criteria[k]?.assessed !== false, score: raw.criteria[k]?.score ?? 0 }));
    if (test && i.config.mcqWeight > 0) rows.push({ weight: i.config.mcqWeight, assessed: true, score: test.score / 10 });
    const scored = scoreInterview(rows, i.config.passingScore);
    const overall = scored.overall;
    const sections: Partial<Record<SectionKey, number>> = {};
    // Per section, in the interview's own section order (and any other section its questions use, e.g. a fixed set's).
    for (const s of new Set([...sectionRowsOf(i.config).map((r) => r.key), ...i.questions.map((q) => q.section)])) {
      const qs = raw.questions.filter((r) => i.questions.find((q) => q.id === r.questionId)?.section === s);
      if (qs.length) sections[s] = Math.round((qs.reduce((t, r) => t + r.score, 0) / qs.length) * 100) / 10;
    }
    const caveats = [...raw.caveats];
    if (testSkipped) {
      caveats.push(i.config.mcqWeight > 0
        ? "The test was not taken (the interview ended before it): it counts as 0 in the overall score."
        : "The test was not taken (the interview ended before it). The test has no weight in the overall score.");
    }
    if (scored.result === "insufficient") caveats.push(`Too few answers: the interview covered ${scored.coverage}% of the scoring criteria, so it is not rated above or below passing.`);
    const result: EvaluationResult = {
      overall,
      // Stored 0–100 (the AI's 0–10 × 10), as before; `assessed` says whether the interview covered it.
      criteria: Object.fromEntries(scoring.map(({ key: k }) => [k, { score: (raw.criteria[k]?.score ?? 0) * 10, evidence: raw.criteria[k]?.evidence ?? "", assessed: raw.criteria[k]?.assessed !== false }])) as EvaluationResult["criteria"],
      sections,
      questions: raw.questions,
      technicalAssessment: raw.technicalAssessment,
      communicationAssessment: raw.communicationAssessment,
      problemSolvingAssessment: raw.problemSolvingAssessment,
      strengths: raw.strengths,
      weaknesses: raw.weaknesses,
      skillGaps: raw.skillGaps,
      training: raw.training,
      summary: raw.summary,
      aiRecommendation: raw.recommendation,
      recommendation: scored.recommendation,
      recommendationReason: raw.recommendationReason,
      caveats,
      ...(test ? { testScore: test.score } : {}),
      passingScore: i.config.passingScore,
      result: scored.result,
      coverage: scored.coverage,
      nextRoundTopics: raw.nextRoundTopics,
    };
    // Evaluation history: the previous result is kept (last 5), so HR can see how a re-evaluation changed the scores.
    const previous = i.evaluation.result
      ? { $push: { "evaluation.history": { $each: [{ at: i.evaluation.at ?? new Date(), model: i.evaluation.model ?? "", overall: i.evaluation.result.overall, recommendation: i.evaluation.result.recommendation }], $slice: -5 } } }
      : {};
    const saved = await updateInterview(id, {
      $set: { "evaluation.state": "done", "evaluation.result": result, "evaluation.model": raw.model, "evaluation.at": new Date() },
      $unset: { "evaluation.error": "", "evaluation.runningSince": "" },
      ...previous,
    });
    await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "evaluated", by: SYSTEM, detail: `${overall}/100 · ${evaluationOutcomeLabel[scored.result]} · ${result.recommendation} (${raw.model})` });
    // The automation rules first: HR's email mentions what they did.
    if (saved) await runAutomation(saved);
    // HR is told once that the interview was completed, with the score (a re-evaluation doesn't email again).
    if (saved && i.config.notifyHrOnEvaluation) {
      const first = await updateInterview(id, { $set: { hrNotifiedAt: new Date() } }, { hrNotifiedAt: { $exists: false } });
      if (first) await queueNotification(first, "hr_evaluation", {}, ":completed");
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // GrowthValley: a run the system started (the interview ended) is tried again automatically
    // (the job's next try, a few minutes later); HR's "Score again" is not.
    const retry = !!job && !(e instanceof PermanentJobError) && job.attempts < job.maxAttempts && i.evaluation.trigger !== "hr";
    await updateInterview(id, { $set: { "evaluation.state": "failed", "evaluation.error": message.slice(0, 500), "evaluation.retry": retry } });
    await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "evaluation_failed", by: SYSTEM, detail: `${message}${retry ? " (tried again automatically)" : ""}` });
    throw e;
  }
}

/** The evaluation of an interview with no answers at all: no AI call, every area 0. */
function noAnswerEvaluation(i: InterviewRecord): Awaited<ReturnType<typeof evaluateInterview>> {
  return {
    criteria: Object.fromEntries(criteriaRowsOf(i.config).map(({ key: k }) => [k, { assessed: true, score: 0, evidence: "No answer was given." }])) as Awaited<ReturnType<typeof evaluateInterview>>["criteria"],

    questions: i.questions.filter((q) => !q.followUpOf).map((q) => ({ questionId: q.id, score: 0, comment: "Not answered.", evidence: "" })),
    technicalAssessment: "", communicationAssessment: "", problemSolvingAssessment: "",
    strengths: [], weaknesses: ["No answers were given."], skillGaps: [], training: [],
    summary: "The candidate did not answer any question, so there is nothing to assess.",
    recommendation: "not_recommended",
    recommendationReason: "No answers were given.",
    caveats: [],
    nextRoundTopics: [],
    model: "none (no answers)",
  };
}

/**
 * The automation rules (settings → Automation), once per interview when its first score is
 * ready (GrowthValley's applyAutomation):
 *   shortlist: score ≥ X and HR hasn't decided → decision "Next round" by "Automation"; the
 *              application moves to Shortlisted only from New / Under review;
 *   review:    score < Y, or too few answers to judge → "Needs review" (never a rejection);
 *   priority:  score ≥ Z → "PRIORITY" in HR's email and the daily digest.
 * Serious integrity warnings never shortlist (they mark "Needs review"). A failure here is
 * logged and never fails the evaluation.
 */
async function runAutomation(i: InterviewRecord): Promise<void> {
  try {
    const r = i.evaluation.result;
    if (!r) return;
    const rules = { ...DEFAULT_AUTOMATION, ...(i.config.automation ?? {}) };
    const insufficient = r.result === "insufficient";
    const out = automationOutcome(rules, r.overall, { insufficient });
    const integ = integrityOf(i.flags);
    const serious = integ.level === "serious";
    if (!rules.shortlistOn && !rules.reviewOn && !rules.priorityOn && !serious) return;
    // Claimed once: a second evaluation (or server) doesn't repeat it.
    const at = new Date();
    const claimed = await updateInterview(i.id, { $set: { automationAt: at } }, { automationAt: { $exists: false } });
    if (!claimed) return;
    const done: AutomationDone = { at, score: insufficient ? null : r.overall, shortlisted: false, review: false, priority: false, integrity: integ.level, notes: [] };
    if (out.shortlist && serious) {
      done.review = true;
      done.notes.push(`Auto-shortlist blocked: ${integrityText(integ)}. HR must review the warnings and the recording`);
    } else if (out.shortlist && claimed.status === "completed") {
      if (claimed.hr.current) {
        done.notes.push("Auto-shortlist skipped: HR had already decided");
      } else {
        const res = await setDecision(
          i.id,
          { decision: "next_round", note: `Automatic: AI score ${r.overall}/100 is at least ${rules.shortlistScore}.`, updateApplication: true, onlyFrom: ["new", "reviewing"], confirmIntegrity: true },
          "Automation"
        );
        done.shortlisted = true;
        done.notes.push(`Auto-shortlist (score ${r.overall} ≥ ${rules.shortlistScore}): HR decision set to Next round${res.applicationUpdated ? ", application set to Shortlisted Candidate" : " (application status left as it was)"}`);
        if (res.bookingLink) done.notes.push(`Round 2 booking link sent (${res.bookingLink})`);
      }
    }
    if (serious) done.review = true;
    if (out.needsReview) {
      done.review = true;
      done.notes.push(insufficient ? "Marked for review (too few answers to judge)" : `Marked for review (score ${r.overall} < ${rules.reviewScore})`);
    }
    if (out.priority) {
      done.priority = true;
      done.priorityScore = rules.priorityScore;
      done.notes.push(`Priority: HR notified first (score ${r.overall} ≥ ${rules.priorityScore})`);
    }
    if (!done.notes.length) done.notes.push(`No rule applied (score ${insufficient ? "–" : r.overall})`);
    await updateInterview(i.id, { $set: { automation: done, ...(done.review ? { needsReview: true } : {}) } });
    await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "automation", by: "Automation", detail: done.notes.join(" · ") });
  } catch (e) {
    console.error("[ai-interview] automation failed:", e instanceof Error ? e.message : e);
  }
}

/** HR "Evaluate again" (after a failure, or with what a partial interview has). */
export async function requestEvaluation(id: string, by: string) {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  if (i.status !== "completed") {
    // Never close an interview the candidate is taking right now.
    if (i.status === "in_progress") throw new Error("The candidate is taking this interview right now. Evaluate it after it ends or is interrupted.");
    if (!["interrupted", "expired"].includes(i.status)) {
      throw new Error(i.status === "cancelled" ? "A cancelled interview isn't evaluated. Request another assessment instead." : "Only an interview that was taken (fully or in part) can be evaluated.");
    }
    if (!i.answers.length) throw new Error("There are no answers to evaluate yet.");
    // A partial interview (interrupted or expired): close it as it is, then evaluate.
    const done = await completeInterview(i, by, { trigger: "hr" });
    if (!done) throw new Error("The interview changed meanwhile. Reload the page and try again.");
    return;
  }
  if (i.evaluation.state === "running") throw new Error("The evaluation is already running.");
  // One queued at a time (a double click, or bulk on interviews already waiting).
  const queued = (await listJobs(id)).some((j) => j.kind === "evaluate" && (j.state === "pending" || j.state === "running"));
  if (queued) throw new Error("An evaluation is already queued.");
  await updateInterview(id, { $set: { "evaluation.state": "pending", "evaluation.trigger": "hr", "evaluation.retry": false } });
  await enqueue(`evaluate:${id}:${i.evaluation.attempts}:${Date.now()}`, "evaluate", id, new Date(), {}, 1);
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "evaluation_requested", by });
}

// --- HR review --------------------------------------------------------------------------------------------------

/** A "Next round" on an interview with serious integrity warnings needs HR's explicit confirmation (the API answers 409). */
export class IntegrityConfirmError extends Error {
  readonly field = "confirmIntegrity";
}

export type DecisionInput = {
  decision: AiDecision | null;
  note?: string;
  /** also set the application status (only from an early stage: applicationMove) */
  updateApplication?: boolean;
  /** email the candidate the decision (templates decision_*) */
  notifyCandidate?: boolean;
  /** "I'll schedule it": no Round 2 booking link, even when it is sent automatically */
  skipBookingLink?: boolean;
  /** HR checked the warnings of an interview with serious integrity concerns */
  confirmIntegrity?: boolean;
  /** the name in the decision log and the audit trail (the older API's "shortlist") */
  logKind?: HrDecision;
  /** the automation moves the application only from these statuses */
  onlyFrom?: readonly string[];
};

export type DecisionResult = {
  interview: InterviewRecord | null;
  applicationUpdated: boolean;
  applicationReason: string | null;
  applicationStatus: string | null;
  candidateEmail: "sent" | "failed" | "skipped" | null;
  bookingLink: string | null;
};

/**
 * HR's decision on an interview (GrowthValley's setDecision), or null to clear it. It becomes
 * `hr.current` (the review inbox shows interviews without one), is added to the decision log,
 * settles "Needs review", and optionally moves the application (never back from a later stage,
 * and only if nobody moved it meanwhile) and emails the candidate.
 */
export async function setDecision(id: string, input: DecisionInput, by: string): Promise<DecisionResult> {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  const { decision } = input;
  const note = (input.note ?? "").trim().slice(0, 1000);
  const current = i.hr.current;
  // Serious integrity concerns (integrity.ts): "Next round" only after HR confirms they checked.
  const integ = integrityOf(i.flags);
  if (decision === "next_round" && integ.level === "serious" && !input.confirmIntegrity && current?.decision !== "next_round") {
    throw new IntegrityConfirmError(`This interview has serious integrity concerns (${integrityText(integ)}). Check the warnings and the recording, then confirm to move the candidate forward.`);
  }
  if (decision) {
    const blocked = decisionBlocked(i);
    if (blocked) throw new Error(blocked);
  }
  const app = await getApplication(i.applicationId);
  let applicationUpdated = false;
  let applicationReason: string | null = null;
  let applicationStatus: string | null = app?.status ?? null;
  // The status the earlier decision set is kept while the application is still at it.
  let applied: { appliedStatus?: string; appliedFrom?: string } =
    current?.appliedStatus && app?.status === current.appliedStatus ? { appliedStatus: current.appliedStatus, ...(current.appliedFrom ? { appliedFrom: current.appliedFrom } : {}) } : {};
  if (input.updateApplication) {
    const move = applicationMove({ decision, appStatus: app ? app.status : null, applied: current?.appliedStatus });
    applicationReason = move.reason;
    if (move.update && input.onlyFrom && app && !input.onlyFrom.includes(app.status)) {
      applicationReason = `The application is at "${applicationStatusLabel[app.status]}", so its status was left as it is.`;
    } else if (move.update && app) {
      // Only if nobody moved it meanwhile.
      const res = await getDb().collection("applications").updateOne({ _id: app.id, status: app.status } as never, [statusStage(move.update, by, "ai")] as never);
      if (res.modifiedCount) {
        applicationUpdated = true;
        applied = { appliedStatus: move.update, appliedFrom: app.status };
        applicationStatus = move.update;
        // An open Round 2 booking follows (e.g. "Not selected" closes the booking link).
        await import("@/lib/round2/service").then((m) => m.syncFromApplication(i.applicationId, by)).catch(() => {});
      } else applicationReason = "The application status was changed by someone else just now, so it was left as it is.";
    }
  }
  let candidateEmail: DecisionResult["candidateEmail"] = null;
  if (input.notifyCandidate) candidateEmail = decision ? await sendDecisionEmail(i, decision, by) : "skipped";
  // Next round: the Round 2 booking link goes out when "Send the booking link automatically" is on.
  let bookingLink: string | null = null;
  if (decision === "next_round" && current?.decision !== "next_round" && !input.skipBookingLink) {
    const sent = await import("@/lib/round2/service").then((m) => m.autoInvite(i.applicationId)).catch(() => null);
    if (sent?.booking && !sent.skipped) bookingLink = sent.email ?? "sent";
  }
  const at = new Date();
  const kind: HrDecision = input.logKind ?? decision ?? "comment";
  const appNote = input.updateApplication
    ? applicationUpdated ? ` · application set to ${applicationStatusLabel[applicationStatus as keyof typeof applicationStatusLabel] ?? applicationStatus}` : ` · application not changed: ${applicationReason}`
    : "";
  const mailNote = `${candidateEmail && candidateEmail !== "skipped" ? ` · decision email to the candidate: ${candidateEmail}` : ""}${bookingLink ? ` · Round 2 booking link: ${bookingLink}` : ""}`;
  const updated = await updateInterview(
    id,
    decision
      ? {
          $set: { "hr.current": { decision, note, by, at, notifyCandidate: !!input.notifyCandidate, ...applied } },
          $push: { "hr.decisions": { kind, by, at, note, ...(applicationUpdated ? { stage: applicationStatus } : {}) } },
          // A decision also settles "Needs review" (set by an automation rule).
          $unset: { needsReview: "" },
        }
      : { $set: { "hr.current": null }, $unset: { needsReview: "" } }
  );
  await audit({
    interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name,
    action: decision ? `decision:${kind}` : "decision:cleared", by,
    detail: `${decision ? aiDecisionLabel[decision] : "Cleared"}${note ? `: ${note}` : ""}${appNote}${mailNote}`.slice(0, 1000),
  });
  if (bookingLink) await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "round2_link_sent", by: "system", detail: `email ${bookingLink}` });
  return { interview: updated, applicationUpdated, applicationReason, applicationStatus, candidateEmail, bookingLink };
}

const LEGACY_TO_DECISION: Partial<Record<HrDecision, AiDecision>> = { shortlist: "next_round", next_round: "next_round", hold: "hold", reject: "reject" };

/**
 * The older decision call (REST API, bulk): Shortlist / Next round / On hold / Reject become the
 * decision (setDecision, application moved only from an early stage); "move_stage" moves the
 * application to a stage HR chose; "reassess" creates another interview.
 */
export async function applyDecision(
  id: string,
  decision: HrDecision,
  note: string,
  by: string,
  stage?: string,
  opts: { skipBookingLink?: boolean; confirmIntegrity?: boolean; notifyCandidate?: boolean; updateApplication?: boolean } = {}
): Promise<DecisionResult | null> {
  const mapped = LEGACY_TO_DECISION[decision];
  if (mapped) {
    return setDecision(id, { decision: mapped, note, updateApplication: opts.updateApplication ?? true, notifyCandidate: opts.notifyCandidate, skipBookingLink: opts.skipBookingLink, confirmIntegrity: opts.confirmIntegrity, logKind: decision }, by);
  }
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  let status: ApplicationStatus | undefined;
  if (decision === "move_stage") {
    if (!isApplicationStatus(stage)) throw new Error("Choose the stage to move the applicant to.");
    status = stage;
    // HR chose this stage explicitly: it is set as asked.
    const ok = await updateApplication(i.applicationId, { status }, { by, via: "ai" });
    if (!ok) throw new Error("The application no longer exists, so the decision wasn't saved.");
    await import("@/lib/round2/service").then((m) => m.syncFromApplication(i.applicationId, by)).catch(() => {});
  }
  if (decision === "reassess") await createForApplication(i.applicationId, by, null);
  if (decision === "comment") {
    await addComment(id, note, by);
    return null;
  }
  await updateInterview(id, { $push: { "hr.decisions": { kind: decision, by, at: new Date(), note: note.trim().slice(0, 3000), ...(status ? { stage: status } : {}) } } });
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: `decision:${decision}`, by, detail: [status && `stage ${status}`, note].filter(Boolean).join(" · ") });
  return null;
}

export async function overrideRecommendation(id: string, rec: Recommendation | null, reason: string, by: string) {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  if (rec && reason.trim().length < 5) throw new Error("Give a reason for the override.");
  await updateInterview(id, rec ? { $set: { "hr.recommendationOverride": rec, "hr.overrideReason": reason.trim().slice(0, 1000) } } : { $unset: { "hr.recommendationOverride": "", "hr.overrideReason": "" } });
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: rec ? "recommendation_overridden" : "override_removed", by, detail: rec ? `${i.evaluation.result?.recommendation ?? "none"} → ${rec}: ${reason}` : undefined });
}

export async function addComment(id: string, text: string, by: string) {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  await updateInterview(id, { $push: { "hr.comments": { by, at: new Date(), text: text.trim().slice(0, 3000) } } });
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "comment", by });
}

/** Deletes the recording now (data request, or HR's choice). The transcript and scores stay. */
/** Deletes one of HR's own comments (matched by author and time); others' comments can't be deleted. */
export async function deleteOwnComment(id: string, at: Date, by: string) {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  const mine = i.hr.comments.find((c) => c.by === by && new Date(c.at).getTime() === at.getTime());
  if (!mine) throw new Error("Only your own notes can be deleted.");
  await updateInterview(id, { $pull: { "hr.comments": { by, at: mine.at } } });
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "comment_deleted", by });
}

export async function deleteInterviewRecording(id: string, by: string, reason?: string) {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  // Mark it first, so uploads stop; then delete, and sweep once more for a chunk that was mid-upload.
  // `reason`: shown with the deletion (the automatic file clean-up, file-cleanup.ts).
  await updateInterview(id, { $set: { "recording.deletedAt": new Date(), ...(reason ? { "recording.deleteReason": reason.slice(0, 200) } : {}) } });
  let n = await deleteRecording(id);
  await new Promise((r) => setTimeout(r, 1500));
  n += await deleteRecording(id);
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "recording_deleted", by, detail: reason ? `${reason} (${n} chunks)` : `${n} chunks` });
}

// --- job handlers --------------------------------------------------------------------------------------------------

/** How late a "missed interview" follow-up may still go out, and how often one candidate may get one. */
const MISSED_FOLLOW_UP_MAX_DELAY_MS = 24 * 60 * 60 * 1000;

async function onNotify(job: Job) {
  const i = await getInterview(job.interviewId);
  if (!i) return;
  const p = job.payload as unknown as NotifyJob & { version?: number };
  // A reminder for an old time, or for an interview that is no longer waiting, is dropped.
  // The same for an invitation or a "new time" message: one queued before a
  // cancel or another reschedule (or retried after one) must not go out with a dead link.
  if (p.kind === "reminder" || p.kind === "invite" || p.kind === "rescheduled") {
    if (!i.schedule || (typeof p.version === "number" && p.version !== i.schedule.version)) return;
    if (!["scheduled", "interrupted", "accommodation"].includes(i.status)) return;
    // GrowthValley reminds before the deadline only while the interview isn't started ("invited").
    if (p.kind === "reminder" && typeof p.hoursBefore === "number" && (i.status !== "scheduled" || i.answers.length > 0)) return;
  }
  // "Continue your interview": only while it is still open and unfinished.
  if (p.kind === "continue" && (!["in_progress", "interrupted"].includes(i.status) || !i.schedule || i.schedule.closesAt.getTime() <= Date.now())) return;
  // The "pick a new time" email only while the interview is still missed (HR may have rescheduled or cancelled it).
  if (p.kind === "missed" && i.status !== "missed") return;
  if (p.kind === "missed" && p.channel === "email") {
    const skip = (why: string) =>
      logNotification({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, channel: "email", kind: "missed", recipient: i.candidate.email, status: "skipped", error: why });
    // QA N9: the job worker was down for days, so three links that closed on 21–22 Nov all sent
    // "pick a new time" on 30 Nov. A follow-up more than a day late is no use to the candidate.
    const closedAt = i.schedule?.closesAt?.getTime() ?? 0;
    if (closedAt && Date.now() - closedAt > MISSED_FOLLOW_UP_MAX_DELAY_MS) {
      await skip("Not sent: the link closed more than a day ago, so the follow-up would arrive too late.");
      return;
    }
    // One candidate with several interviews (one per job applied for) gets one such email a day, not one per interview.
    if (await sentToRecipientSince(i.candidate.email, "missed", new Date(Date.now() - MISSED_FOLLOW_UP_MAX_DELAY_MS), i.id)) {
      await skip("Not sent: this candidate already got a missed-interview email for another interview in the last 24 hours.");
      return;
    }
  }
  // The job's try: a failed email is tried again 10 min, 1 h and 6 h later, shown in Email logs.
  await sendNotification(i, { ...p, attempt: job.attempts, maxAttempts: job.maxAttempts });
}

async function onCalendar(job: Job) {
  const i = await getInterview(job.interviewId);
  if (!i) return;
  const action = job.payload.action as "upsert" | "cancel";
  const eventId = i.calendar.eventId ?? calendarEventId(i.id);
  const log = { id: `cal-${job._id}`, interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, channel: "calendar" as const, recipient: i.candidate.email };
  try {
    if (action === "cancel") {
      await cancelEvent(eventId);
      await updateInterview(i.id, { $set: { "calendar.status": "cancelled" } });
      await logNotification({ ...log, kind: "calendar_cancel", status: "sent", providerId: eventId });
      return;
    }
    if (!i.schedule || job.payload.version !== i.schedule.version || i.status === "cancelled") return;
    const link = interviewLink(i) ?? "";
    const r = await upsertEvent({
      eventId,
      summary: `AI interview: ${i.position}, ${i.candidate.name}`,
      description: `First-round AI interview for ${i.position}.\n\nCandidate's private link (only for ${i.candidate.name}): ${link}\nOpen until ${formatInZone(i.schedule.closesAt, i.candidate.timeZone || companyZone(i.config))}.\n\nUse Chrome or Edge with a camera and microphone. Duration about ${i.config.durationMinutes} minutes.\n\nHR: ${adminInterviewUrl(i.id)}`,
      start: i.schedule.startsAt,
      end: new Date(i.schedule.startsAt.getTime() + i.config.durationMinutes * 60_000),
      timeZone: i.candidate.timeZone,
      attendee: { email: i.candidate.email, name: i.candidate.name },
      location: "Online (link in the description)",
    });
    await updateInterview(i.id, { $set: { calendar: { status: "created", eventId: r.eventId, htmlLink: r.htmlLink, version: i.schedule.version } } });
    await logNotification({ ...log, kind: i.schedule.version > 1 ? "calendar_update" : "calendar_create", status: "sent", providerId: r.eventId });
    // Cancelled while the event was being written: take it off the calendar again.
    const after = await getInterview(i.id);
    if (after?.status === "cancelled") await enqueue(`calendar:${i.id}:cancel:late`, "calendar", i.id, new Date(), { action: "cancel" });
  } catch (e) {
    if (e instanceof CalendarNotConnected) {
      await updateInterview(i.id, { $set: { "calendar.status": "not_connected" } });
      await logNotification({ ...log, kind: action === "cancel" ? "calendar_cancel" : "calendar_create", status: "skipped", error: "Google Calendar is not connected (the email carries a calendar file)." });
      return;
    }
    const message = e instanceof Error ? e.message : String(e);
    await updateInterview(i.id, { $set: { "calendar.status": "failed", "calendar.error": message.slice(0, 300) } });
    await logNotification({ ...log, kind: action === "cancel" ? "calendar_cancel" : "calendar_create", status: "failed", error: message });
    throw e;
  }
}

async function onCloseWindow(job: Job) {
  const i = await getInterview(job.interviewId);
  if (!i || !i.schedule || i.schedule.version !== job.payload.version) return;
  // The link was kept open longer (HR "extend"): a newer close job handles it.
  if (i.schedule.closesAt.getTime() > Date.now() + 1000) return;
  // A grace-period job: the interview may have been extended or finished since.
  if (job.payload.grace && (effectiveClosesAt(i)?.getTime() ?? 0) > Date.now() + 1000) return;
  if (i.status === "scheduled") {
    const missed = await updateInterview(i.id, { $set: { status: "missed" } }, { status: "scheduled" });
    if (missed) await scheduleRecordingPurge(missed);
    await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "missed", by: SYSTEM, detail: "The link closed without the interview being started." });
    // No-show follow-up: when the candidate may pick a new time themselves, tell them so (the same link opens the picker).
    if (missed && (missed.config.candidateReschedules ?? 0) > (missed.selfReschedules ?? 0) && missed.answers.length === 0) {
      await queueNotification(missed, "missed", {});
    }
  } else if (i.status === "in_progress" || i.status === "interrupted") {
    // Started near the end of the window: give the running interview its grace period.
    const grace = effectiveClosesAt(i);
    if (grace && grace.getTime() > Date.now() + 1000) {
      await enqueue(`close:${i.id}:v${i.schedule.version}:g${grace.getTime()}`, "close_window", i.id, grace, { version: i.schedule.version, grace: true });
      return;
    }
    // Everything was answered but the page closed before "Submit": complete it, so it is evaluated.
    if (nothingLeft(i)) {
      await completeInterview(i, SYSTEM);
      return;
    }
    const expired = await updateInterview(i.id, { $set: { status: "expired" } }, { status: { $in: ["in_progress", "interrupted"] } });
    if (expired) await scheduleRecordingPurge(expired);
    // HR is told once (GrowthValley's "timed out part-way" email).
    const first = expired && expired.answers.length ? await updateInterview(i.id, { $set: { hrNotifiedAt: new Date() } }, { hrNotifiedAt: { $exists: false } }) : null;
    if (first) {
      const integ = integrityOf(first.flags);
      await tellHr(first, `AI interview timed out part-way: ${first.candidate.name} (${first.position})`, [
        `${first.candidate.name} started the AI interview for ${first.position} but did not finish it before the deadline (timed out part-way).`,
        ...(integ.level === "serious" ? [`INTEGRITY: ${integrityText(integ)}. Check the warnings and the recording before deciding.`] : []),
        `Answers: ${first.answers.filter((a) => !a.skipped).length} of ${first.questions.length} questions${first.flags.length ? ` · ${first.flags.length} warning(s) to check (integrity: ${integ.label})` : ""}.`,
        'AI score: not scored yet. Open the interview and click "Evaluate what was answered", or give a new deadline so the candidate can finish.',
        "",
        `Transcript and recording: ${adminInterviewUrl(first.id)}`,
      ]);
    }
    await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "expired", by: SYSTEM, detail: `${i.answers.length} of ${i.questions.length} questions answered. Reschedule to let the candidate continue, or evaluate what was answered.` });
  } else if (i.status === "accommodation") {
    // The candidate asked for another way to interview and HR hasn't answered.
    // The request still stands (it stays under "Accommodation" for HR), but the
    // link has closed: HR must allow a written interview and reschedule, or cancel.
    await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "accommodation_unanswered", by: SYSTEM, detail: "The link closed while the accommodation request was waiting. Allow a written interview and reschedule, or cancel." });
    await tellHr(i, `AI interview: unanswered accommodation request from ${i.candidate.name} (${i.position})`, [
      `${i.candidate.name} (${i.position}) asked for an alternative to the video interview, and the interview link has now closed without an answer.`,
      "",
      `Open the interview to allow a written interview and pick a new time, or cancel it: ${adminInterviewUrl(i.id)}`,
    ]);
  }
}

async function onPlan(job: Job) {
  const i = await getInterview(job.interviewId);
  if (!i || i.questions.length || ["cancelled", "completed"].includes(i.status)) return;
  // Started meanwhile: the waiting screen prepares it (preparePlanInBackground).
  if (i.status === "in_progress") return;
  await ensurePlan(i.id);
}

async function onPurge(job: Job) {
  const i = await getInterview(job.interviewId);
  if (!i || i.recording.deletedAt) return;
  // No date (cleared by a reschedule) or a later one (a newer purge job will run): keep it.
  if (!i.recording.deleteAfter || i.recording.deleteAfter.getTime() > Date.now()) return;
  await deleteInterviewRecording(i.id, SYSTEM);
}

registerJobHandler("notify", onNotify);
registerJobHandler("calendar", onCalendar);
registerJobHandler("close_window", onCloseWindow);
registerJobHandler("evaluate", (job) => runEvaluation(job.interviewId, job));
registerJobHandler("purge_recordings", onPurge);
registerJobHandler("plan", onPlan);
