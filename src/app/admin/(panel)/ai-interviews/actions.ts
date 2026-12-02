"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { hasDatabaseUrl } from "@/lib/db/client";
import { isApplicationStatus } from "@/lib/applications-validation";
import {
  addComment, applyDecision, cancelInterview, createForApplication, deleteInterviewRecording, overrideRecommendation,
  releaseDevice, requestEvaluation, scheduleInterview, sendReminderNow, setMode,
} from "@/lib/ai-interview/lifecycle";
import { requeue, resendPayload } from "@/lib/ai-interview/jobs";
import { hrLimited } from "@/lib/ai-interview/hr-limits";
import { disconnect } from "@/lib/ai-interview/google-calendar";
import {
  deleteJobOverride, getAiSettings, readJobOverrideForm, readSettingsForm, readTemplatesForm, saveAiSettings, saveJobOverride,
  type FieldErrors,
} from "@/lib/ai-interview/settings-store";
import { audit, getInterview, getNotification, logNotification } from "@/lib/ai-interview/store";
import { companyZone, formatInZone, HR_COMMENT_MAX, isHrDecision, isRecommendation, parseZoneLocal, safeTimeZone } from "@/lib/ai-interview/types";

// Server actions for Admin → AI interviews. Every action checks the
// "ai-interviews" section itself (a team member without it can't call them
// directly), and every change to an interview lands in its audit trail.
// (Panel-wide actions such as settings or Google Calendar have no interview to log against.)

export type ActionResult = { ok: true; message: string } | { ok: false; message: string; errors?: FieldErrors };

const AREA = "ai-interviews";
const NO_DB: ActionResult = { ok: false, message: "The database is not configured (MONGODB_URI)." };
const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

function refresh(id?: string) {
  revalidatePath("/admin/ai-interviews", "layout");
  if (id) revalidatePath(`/admin/ai-interviews/${id}`);
}

/** "2026-11-24T11:00" from a datetime-local field, read as wall-clock time in `timeZone` (the company time zone). */
function readStart(raw: FormDataEntryValue | null, timeZone: string): Date | null {
  return parseZoneLocal(String(raw ?? "").trim(), timeZone);
}

/** The zone an interview's times are shown and entered in: its own frozen settings (as hr-tools.ts), or the global setting for a new one. */
async function zoneFor(id?: string): Promise<string> {
  const i = id ? await getInterview(id).catch(() => null) : null;
  if (i) return companyZone(i.config);
  return companyZone((await getAiSettings()).settings);
}

export async function rescheduleAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const id = String(f.get("id") ?? "");
  // The zone the form showed the time in (it sends it), else the interview's.
  const shown = String(f.get("tz") ?? "").trim();
  const start = readStart(f.get("startsAt"), shown ? safeTimeZone(shown, await zoneFor(id)) : await zoneFor(id));
  if (!start) return { ok: false, message: "Pick a valid date and time.", errors: { startsAt: "Pick a valid date and time." } };
  if (start.getTime() < Date.now() - 5 * 60_000) return { ok: false, message: "Pick a time in the future.", errors: { startsAt: "Pick a time in the future." } };
  try {
    await scheduleInterview(id, start, me.email);
    refresh(id);
    return { ok: true, message: "Interview scheduled. The candidate gets a new link." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function cancelAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const id = String(f.get("id") ?? "");
  try {
    await cancelInterview(id, me.email, String(f.get("reason") ?? "").slice(0, 300));
    refresh(id);
    return { ok: true, message: "Interview cancelled. The candidate has been told." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function reminderAction(id: string): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    await sendReminderNow(id, me.email);
    refresh(id);
    return { ok: true, message: "Reminder queued." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function createInterviewAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const applicationId = String(f.get("applicationId") ?? "");
  const start = f.get("startsAt") ? readStart(f.get("startsAt"), await zoneFor()) : null;
  if (f.get("startsAt") && !start) return { ok: false, message: "Pick a valid date and time." };
  if (start && start.getTime() < Date.now() - 5 * 60_000) return { ok: false, message: "Pick a time in the future." };
  try {
    const i = await createForApplication(applicationId, me.email, start, f.get("textMode") === "on" ? "text" : undefined);
    refresh(i.id);
    return { ok: true, message: start ? "AI interview scheduled and the invitation queued." : "AI interview created. Schedule it to send the invitation." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function decisionAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const id = String(f.get("id") ?? "");
  const kind = f.get("decision");
  const note = String(f.get("note") ?? "").slice(0, HR_COMMENT_MAX);
  if (!isHrDecision(kind)) return { ok: false, message: "Choose a decision." };
  if (kind === "comment" && !note.trim()) return { ok: false, message: "Write a comment." };
  const stage = String(f.get("stage") ?? "");
  if (kind === "move_stage" && !isApplicationStatus(stage)) return { ok: false, message: "Choose the stage." };
  try {
    if (kind === "comment") await addComment(id, note, me.email);
    else await applyDecision(id, kind, note, me.email, stage || undefined, { skipBookingLink: kind === "next_round" && f.get("scheduleBy") === "hr" });
    refresh(id);
    revalidatePath("/admin/applications", "layout");
    return { ok: true, message: kind === "comment" ? "Comment added." : "Decision saved." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function overrideAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const id = String(f.get("id") ?? "");
  const rec = f.get("recommendation");
  try {
    await overrideRecommendation(id, isRecommendation(rec) ? rec : null, String(f.get("reason") ?? ""), me.email);
    refresh(id);
    return { ok: true, message: isRecommendation(rec) ? "Recommendation overridden." : "Override removed." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function interviewToolAction(id: string, tool: "evaluate" | "release" | "text_mode" | "video_mode" | "delete_recording"): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    if (tool === "evaluate") {
      const limited = await hrLimited("evaluate", me.email);
      if (limited) return { ok: false, message: limited };
      await requestEvaluation(id, me.email);
    }
    else if (tool === "release") await releaseDevice(id, me.email);
    else if (tool === "text_mode") await setMode(id, "text", me.email);
    else if (tool === "video_mode") await setMode(id, "video", me.email);
    // Named explicitly: a server action's arguments come from the browser, so an unknown value must never reach a destructive branch.
    else if (tool === "delete_recording") await deleteInterviewRecording(id, me.email);
    else return { ok: false, message: "Unknown action." };
    refresh(id);
    const done = { evaluate: "The AI is scoring the answers. This takes up to a minute.", release: "Unlocked: the candidate can continue in another browser.", text_mode: "Written interview allowed.", video_mode: "Video interview set.", delete_recording: "Recording deleted." };
    return { ok: true, message: done[tool] };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Sends a failed notification again (its job runs again now). */
export async function retryNotificationAction(logId: string): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const log = await getNotification(logId);
    if (!log) return { ok: false, message: "That notification no longer exists." };
    const i = await getInterview(log.interviewId);
    if (!i) return { ok: false, message: "That interview no longer exists." };
    // The job key is not on the log line; requeue by searching the interview's jobs for this log id.
    const { listJobs } = await import("@/lib/ai-interview/jobs");
    const job = (await listJobs(i.id)).find((j) => j.payload.logId === logId || `cal-${j._id}` === logId);
    if (!job) return { ok: false, message: "This notification can't be sent again." };
    await requeue(job._id, resendPayload(job));
    await logNotification({ id: logId, interviewId: log.interviewId, applicationId: log.applicationId, candidateName: log.candidateName, channel: log.channel, kind: log.kind, recipient: log.recipient, status: "queued", attempts: 0 });
    await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "notification_retried", by: me.email, detail: `${log.channel} ${log.kind}` });
    revalidatePath("/admin/ai-interviews/notifications");
    return { ok: true, message: "Queued to send again." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Runs a failed background job again (Notifications → Failed background jobs). */
export async function retryJobAction(key: string): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const { getJob, runWaitingNow } = await import("@/lib/ai-interview/jobs");
  const job = await getJob(String(key));
  // "Retry now" on a job waiting for its next automatic try (QA #30), or "Run again" on one that stopped.
  const waiting = job?.state === "pending" && job.attempts >= 1;
  if (!job || (job.state !== "failed" && !waiting)) return { ok: false, message: "That job isn't waiting for a retry any more." };
  // File storage / clean-up jobs belong to no interview.
  const i = job.interviewId ? await getInterview(job.interviewId) : null;
  if (job.interviewId && !i) return { ok: false, message: "That interview no longer exists." };
  if (waiting) {
    if (!(await runWaitingNow(job._id))) return { ok: false, message: "That job isn't waiting for a retry any more." };
  } else await requeue(job._id, resendPayload(job));
  if (i) await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "job_retried", by: me.email, detail: job._id });
  revalidatePath("/admin/ai-interviews/notifications");
  return { ok: true, message: "Queued: it runs within a minute." };
}

// --- settings ---------------------------------------------------------------------------------------

export async function saveSettingsAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const { settings, templates } = await getAiSettings();
  const s = readSettingsForm(f, settings);
  const t = readTemplatesForm(f, templates);
  const errors = { ...s.errors, ...t.errors };
  if (Object.keys(errors).length) return { ok: false, message: "Please fix the highlighted fields.", errors };
  try {
    await saveAiSettings(s.value, t.value, me.email);
    refresh();
    return { ok: true, message: s.value.enabled ? "Saved. AI interviews are on for new applications." : "Saved. AI interviews are off." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function saveJobOverrideAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const slug = String(f.get("careerSlug") ?? "").trim();
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return { ok: false, message: "Choose a job opening." };
  if (f.get("remove") === "1") {
    try {
      await deleteJobOverride(slug);
    } catch (e) {
      return { ok: false, message: msg(e) };
    }
    refresh();
    return { ok: true, message: "This job now uses the general settings." };
  }
  const { settings } = await getAiSettings();
  const o = readJobOverrideForm(f, settings);
  if (Object.keys(o.errors).length) return { ok: false, message: "Please fix the highlighted fields.", errors: o.errors };
  try {
    await saveJobOverride(slug, o.value, me.email);
    refresh();
    return { ok: true, message: "Settings for this job saved." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function disconnectGoogleAction(): Promise<ActionResult> {
  await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    await disconnect();
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
  refresh();
  return { ok: true, message: "Google Calendar disconnected." };
}

/** Re-writes every interview's normalized model collections (questions, answers, scores…). */
export async function rebuildModelsAction(): Promise<ActionResult> {
  await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const { reconcileModels } = await import("@/lib/ai-interview/models-store");
    const { col } = await import("@/lib/ai-interview/store");
    // Mark everything as behind, then sync in batches (a few hundred interviews take seconds).
    await col().updateMany({}, { $unset: { modelsSyncedAt: "" } });
    let total = 0;
    for (let n = await reconcileModels(200); n > 0; n = await reconcileModels(200)) total += n;
    refresh();
    return { ok: true, message: `Data models rebuilt for ${total} interview${total === 1 ? "" : "s"}.` };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

// --- quick actions on one interview, bulk actions (hr-tools.ts) -------------------------------------

export type QuickTool = "resend_invite" | "grant_resume" | "regenerate" | "auto_schedule";

export async function quickToolAction(id: string, tool: QuickTool): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const tools = await import("@/lib/ai-interview/hr-tools");
    if (tool === "resend_invite") await tools.resendInvitation(String(id), me.email);
    else if (tool === "grant_resume") await tools.grantExtraResume(String(id), me.email);
    else if (tool === "regenerate") await tools.regenerateQuestions(String(id), me.email);
    else if (tool === "auto_schedule") await tools.autoSchedule(String(id), me.email);
    else return { ok: false, message: "Unknown action." };
    refresh(String(id));
    const done: Record<QuickTool, string> = {
      resend_invite: "Invitation queued again.",
      grant_resume: "The candidate can start one more time.",
      regenerate: "New questions are being written. Reload in a minute.",
      auto_schedule: "Scheduled at the next free time. The candidate gets the link.",
    };
    return { ok: true, message: done[tool] };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function extendLinkAction(id: string, hours: number): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const { extendLinkWindow } = await import("@/lib/ai-interview/hr-tools");
    const i = await extendLinkWindow(String(id), Number(hours), me.email);
    refresh(String(id));
    return { ok: true, message: `The link stays open until ${i.schedule ? formatInZone(i.schedule.closesAt, companyZone(i.config)) : "the deadline"}.` };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** The candidate's link, to copy. Every view is in the audit trail. */
export async function revealLinkAction(id: string): Promise<ActionResult & { link?: string }> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const { revealCandidateLink } = await import("@/lib/ai-interview/hr-tools");
    const link = await revealCandidateLink(String(id), me.email);
    refresh(String(id));
    return { ok: true, message: "Link copied.", link };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function messageCandidateAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const { messageCandidate } = await import("@/lib/ai-interview/hr-tools");
    const id = String(f.get("id") ?? "");
    await messageCandidate(id, String(f.get("subject") ?? ""), String(f.get("body") ?? ""), me.email);
    refresh(id);
    return { ok: true, message: "Email sent to the candidate." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export type BulkRow = { id: string; name: string; ok: boolean; message: string };
export type BulkActionResult = ActionResult & { skipped?: { name: string; reason: string }[]; results?: BulkRow[]; done?: number };

/** Bulk options from the panel's dialogs (GrowthValley's AiBulkBar). */
export type BulkOptions = {
  reason?: string;
  newLink?: boolean;
  /** YYYY-MM-DD: the new last day (11:59 pm, each interview's company time zone) */
  deadline?: string;
  notify?: boolean;
  decision?: string;
  note?: string;
  updateApplication?: boolean;
  notifyCandidate?: boolean;
  /** the time zone the panel showed the deadline in (the company zone) */
  tz?: string;
};

export async function bulkAction(ids: string[], action: string, opts: BulkOptions | string = {}): Promise<BulkActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const limited = await hrLimited("bulk", me.email);
  if (limited) return { ok: false, message: limited };
  const { isBulkAction, BULK_MAX } = await import("@/lib/ai-interview/types");
  if (!isBulkAction(action)) return { ok: false, message: "Choose an action." };
  const list = (Array.isArray(ids) ? ids : []).map(String).filter(Boolean);
  if (!list.length) return { ok: false, message: "Select at least one interview." };
  if (list.length > BULK_MAX) return { ok: false, message: `Select up to ${BULK_MAX} at a time.` };
  const o: BulkOptions = typeof opts === "string" ? { reason: opts } : (opts ?? {});
  const { runBulk, deadlineOfDate, currentCompanyZone } = await import("@/lib/ai-interview/hr-tools");
  const { isAiDecision } = await import("@/lib/ai-interview/decision");
  let deadline: Date | undefined;
  if (action === "deadline") {
    deadline = deadlineOfDate(String(o.deadline ?? ""), safeTimeZone(o.tz, await currentCompanyZone())) ?? undefined;
    if (!deadline) return { ok: false, message: "Choose the new last day." };
  }
  if (action === "decision" && !isAiDecision(o.decision)) return { ok: false, message: "Choose a decision." };
  const r = await runBulk(list, action, me.email, {
    reason: String(o.reason ?? "").slice(0, 500),
    newLink: o.newLink === true,
    deadline,
    notify: o.notify !== false,
    decision: isAiDecision(o.decision) ? o.decision : undefined,
    note: String(o.note ?? "").slice(0, 1000),
    updateApplication: o.updateApplication === true,
    notifyCandidate: o.notifyCandidate === true,
  });
  refresh();
  if (["shortlist", "reject", "decision"].includes(action)) revalidatePath("/admin/applications", "layout");
  const message = `${r.done} done${r.skipped.length ? `, ${r.skipped.length} skipped` : ""}.`;
  return { ok: r.done > 0 || !r.skipped.length, message, done: r.done, results: r.results, skipped: r.skipped.map(({ name, reason }) => ({ name, reason })) };
}

// --- HR decision, Next round, retake, resend, deadline, cancel (GrowthValley's HR panel) -----------------

export type DecisionOutcome = {
  applicationUpdated: boolean;
  applicationReason: string | null;
  applicationStatus: string | null;
  candidateEmail: "sent" | "failed" | "skipped" | null;
  requested: { updateApplication: boolean; notifyCandidate: boolean };
};
export type DecisionActionResult = ActionResult & { needsIntegrity?: boolean; outcome?: DecisionOutcome };

const isIntegrity = (e: unknown) => e instanceof Error && (e as { field?: string }).field === "confirmIntegrity";

/** Saves (or with decision null clears) HR's decision: hr.current. */
export async function setDecisionAction(
  id: string,
  input: { decision: string | null; note?: string; updateApplication?: boolean; notifyCandidate?: boolean; confirmIntegrity?: boolean }
): Promise<DecisionActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const { isAiDecision, aiDecisionLabel } = await import("@/lib/ai-interview/decision");
  const { setDecision } = await import("@/lib/ai-interview/lifecycle");
  const decision = input?.decision === null ? null : isAiDecision(input?.decision) ? input.decision : undefined;
  if (decision === undefined) return { ok: false, message: "Choose a decision." };
  const requested = { updateApplication: !!decision && input.updateApplication === true, notifyCandidate: !!decision && input.notifyCandidate === true };
  try {
    const r = await setDecision(String(id), { decision, note: String(input.note ?? "").slice(0, 1000), ...requested, confirmIntegrity: input.confirmIntegrity === true }, me.email);
    refresh(String(id));
    revalidatePath("/admin/applications", "layout");
    return {
      ok: true,
      message: decision ? `Decision saved: ${aiDecisionLabel[decision]}.` : "Decision cleared.",
      outcome: { applicationUpdated: r.applicationUpdated, applicationReason: r.applicationReason, applicationStatus: r.applicationStatus, candidateEmail: r.candidateEmail, requested },
    };
  } catch (e) {
    return { ok: false, message: msg(e), needsIntegrity: isIntegrity(e) };
  }
}

/** Round 2 self-booking: on (with interviewers), and whether the link goes out automatically. */
export async function round2BookingInfoAction(): Promise<{ enabled: boolean; autoSend: boolean }> {
  await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return { enabled: false, autoSend: false };
  try {
    const { getSettings } = await import("@/lib/round2/store");
    const s = await getSettings(true);
    return { enabled: !!s.enabled && (s.interviewers ?? []).length > 0, autoSend: !!s.autoSend };
  } catch {
    return { enabled: false, autoSend: false };
  }
}

/**
 * "Next round" (inbox, interview page): saves the decision and moves the application to
 * Shortlisted (from an early stage). scheduleBy "candidate": the Round 2 booking link (sent now
 * when it wasn't sent automatically); "hr": returns the application page to open, filled in.
 */
export async function nextRoundAction(
  id: string,
  input: { note?: string; notifyCandidate?: boolean; scheduleBy?: "hr" | "candidate"; confirmIntegrity?: boolean }
): Promise<DecisionActionResult & { href?: string; applicationId?: string | null; bookingLink?: string | null }> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const scheduleBy = input?.scheduleBy === "candidate" ? "candidate" : "hr";
  try {
    const { nextRound } = await import("@/lib/ai-interview/next-round");
    const d = await nextRound(String(id), { note: String(input?.note ?? "").slice(0, 1000), updateApplication: true, notifyCandidate: input?.notifyCandidate === true, scheduleBy, confirmIntegrity: input?.confirmIntegrity === true }, me.email);
    refresh(String(id));
    revalidatePath("/admin/applications", "layout");
    const mail = d.candidateEmail === "sent" ? " The candidate has been emailed." : d.candidateEmail === "failed" ? " The decision email could not be sent (see Email logs)." : "";
    const moved = !d.applicationUpdated && d.applicationReason ? ` Application not moved: ${d.applicationReason}` : "";
    const outcome: DecisionOutcome = { applicationUpdated: d.applicationUpdated, applicationReason: d.applicationReason, applicationStatus: d.applicationStatus, candidateEmail: d.candidateEmail, requested: { updateApplication: true, notifyCandidate: input?.notifyCandidate === true } };
    if (!d.applicationId) return { ok: true, outcome, message: `Decision saved: Next round.${mail} The application has been deleted, so there is no interview form to open.` };
    if (scheduleBy === "candidate") {
      // Not sent automatically (that option is off, or a link was already open): send it now.
      let link = d.bookingLink;
      if (!link) {
        const { inviteApplication } = await import("@/lib/round2/service");
        const inv = await inviteApplication(d.applicationId, me.email).catch((e: unknown) => ({ error: msg(e), email: undefined as "sent" | "failed" | undefined }));
        link = "error" in inv && inv.error ? `not sent: ${inv.error}` : inv.email ?? "sent";
      }
      const failed = /fail|not sent/.test(String(link));
      return {
        ok: !failed && d.candidateEmail !== "failed",
        outcome,
        bookingLink: link,
        applicationId: d.applicationId,
        message: `Next round: ${d.interview?.candidate.name ?? "the candidate"} is shortlisted and ${failed ? "the Round 2 booking link could NOT be emailed" : "gets the Round 2 booking link to choose a time"}.${mail}${moved}`,
      };
    }
    return {
      ok: d.candidateEmail !== "failed",
      outcome,
      applicationId: d.applicationId,
      href: `/admin/applications/${d.applicationId}?aiPrefill=${encodeURIComponent(String(id))}#ai-next-round`,
      message: `Decision saved: Next round.${mail}${moved} Now schedule the interview.`,
    };
  } catch (e) {
    return { ok: false, message: msg(e), needsIntegrity: isIntegrity(e) };
  }
}

/** "Create retake and send": the old interview is cancelled ("Retake") and kept; returns the new one's page. */
export async function retakeAction(id: string, days?: number | null): Promise<ActionResult & { href?: string }> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const limited = await hrLimited("send", me.email);
  if (limited) return { ok: false, message: limited };
  try {
    const { retakeInterview } = await import("@/lib/ai-interview/lifecycle");
    const n = await retakeInterview(String(id), me.email, days ? Number(days) : undefined);
    refresh(String(id));
    return { ok: true, message: "New interview created and invitation sent. The old one is kept for history.", href: `/admin/ai-interviews/${n.id}` };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Resend the invitation, optionally with a new link that stops the old one. */
export async function resendAction(id: string, newLink: boolean): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const limited = await hrLimited("send", me.email);
  if (limited) return { ok: false, message: limited };
  try {
    const { resendInvitation } = await import("@/lib/ai-interview/hr-tools");
    await resendInvitation(String(id), me.email, { newLink: newLink === true });
    refresh(String(id));
    return { ok: true, message: newLink ? "Invitation sent again with a new link. The old one no longer works." : "Invitation sent again." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** A new last day (YYYY-MM-DD, until 11:59 pm in the interview's time zone); reopens a missed or expired interview. */
export async function deadlineAction(id: string, day: string, notify: boolean): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const limited = await hrLimited("send", me.email);
  if (limited) return { ok: false, message: limited };
  try {
    const { changeDeadlineOnDay } = await import("@/lib/ai-interview/hr-tools");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day ?? ""))) return { ok: false, message: "Choose the last day." };
    await changeDeadlineOnDay(String(id), String(day), me.email, { notify: notify !== false });
    refresh(String(id));
    return { ok: true, message: `Deadline changed${notify !== false ? ", candidate told" : ""}.` };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Cancel with an internal reason; `notify` emails the candidate (and removes the calendar event). */
export async function cancelWithReasonAction(id: string, reason: string, notify: boolean): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const limited = await hrLimited("send", me.email);
  if (limited) return { ok: false, message: limited };
  try {
    await cancelInterview(String(id), me.email, String(reason ?? "").slice(0, 500), { notify: notify !== false });
    refresh(String(id));
    return { ok: true, message: notify !== false ? "AI interview cancelled, candidate told." : "AI interview cancelled." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** "Send AI interview" on an application: created and sent at once, open for `days` days. */
export async function sendAiInterviewAction(applicationId: string, days?: number | null, textMode = false): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const limited = await hrLimited("send", me.email);
  if (limited) return { ok: false, message: limited };
  try {
    const { sendAiInterview } = await import("@/lib/ai-interview/lifecycle");
    const i = await sendAiInterview(String(applicationId), me.email, { days: days ? Number(days) : undefined, mode: textMode ? "text" : undefined });
    refresh(i.id);
    revalidatePath(`/admin/applications/${applicationId}`);
    return { ok: true, message: `AI interview sent. The link is open until ${i.schedule ? formatInZone(i.schedule.closesAt, companyZone(i.config)) : "the deadline"}.` };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

// --- "Invite applicants" (GrowthValley's AiInviteModal) --------------------------------------------------

export type InviteListResult = {
  ok: boolean;
  message?: string;
  positions: { position: string; total: number }[];
  items: { id: string; name: string; email: string; experienceType: "fresher" | "experienced"; status: string; createdAt: string; previous: { label: string; overall: number | null } | null }[];
  total: number;
  truncated: boolean;
  ai: { enabled: boolean; disabledForJob: boolean; aiReady: boolean; linkOpenDays: number } | null;
};

export async function inviteCandidatesAction(position: string, statuses: string[]): Promise<InviteListResult> {
  await requireAdmin(AREA);
  const empty: InviteListResult = { ok: false, positions: [], items: [], total: 0, truncated: false, ai: null };
  if (!hasDatabaseUrl()) return { ...empty, message: NO_DB.message };
  try {
    const { inviteCandidates } = await import("@/lib/ai-interview/store");
    const { getAiSettings, getJobOverride, settingsForJob } = await import("@/lib/ai-interview/settings-store");
    const { aiConfigured } = await import("@/lib/ai-interview/ai");
    const { classifyExperience, statusLabelOf } = await import("@/lib/ai-interview/types");
    const { ensureIntegrationKeys } = await import("@/lib/integration-keys");
    await ensureIntegrationKeys();
    const r = await inviteCandidates({ position: String(position ?? "").slice(0, 150), statuses: (Array.isArray(statuses) ? statuses : []).map(String).slice(0, 20) });
    const positions = r.positions.map(({ position, total }) => ({ position, total }));
    if (!String(position ?? "").trim()) return { ...empty, ok: true, positions };
    const [cfg, global, override] = await Promise.all([settingsForJob(r.careerSlug), getAiSettings(), getJobOverride(r.careerSlug)]);
    return {
      ok: true,
      positions,
      total: r.total,
      truncated: r.truncated,
      ai: { enabled: cfg.enabled, disabledForJob: global.settings.enabled && override?.enabled === false, aiReady: aiConfigured(), linkOpenDays: cfg.linkOpenDays },
      items: r.items.map((a) => ({
        id: a.id, name: a.name, email: a.email, status: a.status, createdAt: new Date(a.createdAt).toISOString(),
        experienceType: classifyExperience(a.experience, cfg.fresherBelowYears),
        previous: a.previous ? { label: statusLabelOf({ status: a.previous.status, withdrawnAt: a.previous.withdrawn ? new Date() : null }), overall: a.previous.overall } : null,
      })),
    };
  } catch (e) {
    return { ...empty, message: msg(e) };
  }
}

export async function bulkInviteAction(applicationIds: string[], days?: number | null): Promise<BulkActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const limited = await hrLimited("bulk", me.email);
  if (limited) return { ok: false, message: limited };
  const list = (Array.isArray(applicationIds) ? applicationIds : []).map(String).filter(Boolean);
  if (!list.length) return { ok: false, message: "Select at least one applicant." };
  if (list.length > 100) return { ok: false, message: "Select up to 100 at a time." };
  const { bulkInvite } = await import("@/lib/ai-interview/hr-tools");
  const r = await bulkInvite(list, me.email, days ? Number(days) : undefined);
  refresh();
  revalidatePath("/admin/applications", "layout");
  return { ok: r.done > 0 || !r.skipped.length, message: `${r.done} invited${r.skipped.length ? `, ${r.skipped.length} skipped` : ""}.`, done: r.done, results: r.results };
}

// --- share with a hiring manager, Ask AI, own notes (GrowthValley v3) --------------------------------------

export async function createShareAction(id: string, hours: number, includeRecording: boolean): Promise<ActionResult & { url?: string; expiresAt?: string }> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const { createShare } = await import("@/lib/ai-interview/sharing");
    const r = await createShare(String(id), { hours: Number(hours), includeRecording: includeRecording === true }, me.email);
    refresh(id);
    return { ok: true, message: "Link created. Copy it now: it is shown only once.", url: r.url, expiresAt: r.expiresAt.toISOString() };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function revokeShareAction(id: string, shareId: string): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const { revokeShare } = await import("@/lib/ai-interview/sharing");
    await revokeShare(String(id), String(shareId), me.email);
    refresh(id);
    return { ok: true, message: "Link revoked. It no longer works." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function askAiAction(id: string, question: string): Promise<ActionResult & { entry?: { question: string; answer: string; citations: number[]; by: string; at: string } }> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const { askAboutCandidate } = await import("@/lib/ai-interview/ask");
    const e = await askAboutCandidate(String(id), String(question ?? ""), me.email);
    return { ok: true, message: "Answered.", entry: { ...e, at: e.at.toISOString() } };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function deleteCommentAction(id: string, at: string): Promise<ActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const when = new Date(String(at));
  if (Number.isNaN(when.getTime())) return { ok: false, message: "That note no longer exists." };
  try {
    const { deleteOwnComment } = await import("@/lib/ai-interview/lifecycle");
    await deleteOwnComment(String(id), when, me.email);
    refresh(id);
    return { ok: true, message: "Note deleted." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}
