import "server-only";
import { escapeHtml, hasMailer, sendMail } from "@/lib/mailer";
import { getSiteSettings } from "@/lib/settings";
import { API_URL, SITE_URL } from "@/lib/site-origin";
import { integrationKey } from "@/lib/integration-keys";
import { decryptText } from "./crypto";
import { pickInterviewBase } from "./interview-base";
import { calendarStatus } from "./google-calendar";
import { buildIcs } from "./ics";
import { getAiSettings } from "./settings-store";
import { logNotification, type InterviewRecord } from "./store";
import { PermanentJobError } from "./jobs";
import { WHATSAPP_VIA_REMINDER, isEmailOnlyKind, renderTemplate, type NotificationKind, type TemplateVars } from "./templates";
import { companyZone, formatInZone, hoursBeforeText, recommendationLabel, reminderLabel, type ReminderOffset } from "./types";
import { WhatsAppError, sendWhatsAppTemplate, toWhatsAppNumber, whatsappConfigured } from "./whatsapp";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { isApplicationStatus } from "@/lib/applications-validation";
import { emailLogExists, getEmailRetry, recordEmail, setEmailRetry, type EmailKind, type LogEmailOptions } from "@/lib/email-logs-store";
import { notifyTryLink, retryDelayAfterAttempt } from "@/lib/email-retry";
import { integrityOf, integrityText } from "./integrity";
import { evaluationOutcomeLabel, outcomeOf } from "./scoring";
import { DECISION_EMAIL_KIND } from "./templates";
import type { AiDecision } from "./decision";

// Sends one interview notification on one channel, and logs the result in
// aiNotificationLogs. Server-only. Called by the "notify" background job, so a
// failure throws and the job retries (PermanentJobError when retrying can't help).

/** The public address interview links point to (INTERVIEW_BASE_URL overrides it for local testing). */
export const interviewBaseUrl = () => {
  const { base, ignored } = pickInterviewBase({
    override: integrationKey("INTERVIEW_BASE_URL"),
    siteUrl: SITE_URL,
    apiUrl: API_URL,
    renderHost: process.env.RENDER_EXTERNAL_HOSTNAME ?? "",
    nodeEnv: process.env.NODE_ENV,
  });
  if (ignored) console.warn(`[ai-interview] ${ignored}; using ${SITE_URL} instead.`);
  return base;
};

/** The candidate's link, rebuilt from the encrypted token. Null when there is none. */
export function interviewLink(i: Pick<InterviewRecord, "tokenEnc">): string | null {
  const token = i.tokenEnc ? decryptText(i.tokenEnc, "link") : null;
  return token ? `${interviewBaseUrl()}/interview/${token}` : null;
}

export const adminInterviewUrl = (id: string) => `${API_URL}/admin/ai-interviews/${id}`;

/** "in about 3 hours", "in 20 minutes", "now": for HR's "Send reminder now" (no fixed offset). */
function untilStart(i: InterviewRecord): string {
  if (!i.schedule) return "soon";
  const min = Math.round((i.schedule.startsAt.getTime() - Date.now()) / 60_000);
  if (min <= 5) return "now";
  if (min < 90) return `in ${min} minutes`;
  if (min < 48 * 60) return `in about ${Math.round(min / 60)} hours`;
  return `in ${Math.round(min / 1440)} days`;
}

/**
 * How long the link stays open, from the interview's own schedule: "24 hours",
 * or for a right-away link open for days, "3 days (until Sun, 22 Nov, 11:59 pm (IST))".
 */
function joinWindowText(i: InterviewRecord): string {
  const hours = i.schedule ? Math.round((i.schedule.closesAt.getTime() - i.schedule.startsAt.getTime()) / 3600_000) : i.config.joinWindowHours;
  if (hours <= 30 || !i.schedule) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} (until ${formatInZone(i.schedule.closesAt, i.candidate.timeZone)})`;
}

/** "in about 24 hours", "in 3 hours": time left before a right-away link closes. */
function untilClose(i: InterviewRecord): string {
  if (!i.schedule) return "soon";
  const min = Math.max(1, Math.round((i.schedule.closesAt.getTime() - Date.now()) / 60_000));
  if (min < 90) return `in ${min} minutes`;
  return `in about ${Math.round(min / 60)} hours`;
}

async function varsFor(i: InterviewRecord, extra: { offset?: ReminderOffset; reason?: string; closing?: boolean; hoursBefore?: number }): Promise<TemplateVars> {
  const settings = await getSiteSettings();
  const r = i.evaluation.result;
  const rec = i.hr.recommendationOverride ?? r?.recommendation;
  return {
    candidateName: i.candidate.name.replace(/\s+/g, " ").trim().slice(0, 60),
    jobTitle: i.position,
    companyName: settings.name,
    interviewDate: i.schedule ? formatInZone(i.schedule.startsAt, i.candidate.timeZone) : "",
    // The company time zone (Settings → time zone; India time by default).
    interviewDateIst: i.schedule ? formatInZone(i.schedule.startsAt, companyZone(i.config)) : "",
    duration: `${i.config.durationMinutes} minutes`,
    interviewLink: interviewLink(i) ?? "",
    joinWindow: joinWindowText(i),
    deadline: i.schedule ? formatInZone(i.schedule.closesAt, i.candidate.timeZone) : "",
    reminderWhen: extra.closing || extra.hoursBefore !== undefined ? `now (your link closes ${untilClose(i)})` : extra.offset === undefined ? untilStart(i) : extra.offset === 0 ? "now" : `in ${reminderLabel[extra.offset].replace(/ before$/, "")}`,
    hrEmail: settings.hr.email || settings.email,
    hrPhone: settings.hr.phone ? `or call ${settings.hr.phone}` : "",
    reason: extra.reason ? `Reason: ${extra.reason}` : "",
    score: r ? `${r.overall}/100` : "",
    recommendation: rec ? recommendationLabel[rec] : "",
    adminLink: adminInterviewUrl(i.id),
  };
}

/**
 * Plain text → simple branded HTML: paragraphs, line breaks, and our own links
 * made clickable. Only addresses on this site's hosts become links: a web
 * address typed by a candidate (in their name, say) stays plain text, so an
 * email can't carry a clickable link to somewhere else.
 */
export function toHtml(text: string, company: string): string {
  const ownHosts = new Set([SITE_URL, API_URL, interviewBaseUrl()].map((u) => { try { return new URL(u).host; } catch { return ""; } }).filter(Boolean));
  const linkify = (s: string) =>
    s.replace(/https?:\/\/[^\s<]+/g, (u) => {
      let host = "";
      try { host = new URL(u.replace(/&amp;/g, "&")).host; } catch {}
      return ownHosts.has(host) ? `<a href="${u}" style="color:#3100ff;word-break:break-all">${u}</a>` : u;
    });
  const body = text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${linkify(escapeHtml(p)).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return `<div style="background:#f5f6fb;padding:24px 12px;font-family:Arial,Helvetica,sans-serif">
<div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;border:1px solid #e5e7eb;font-size:15px;line-height:1.6;color:#1f2937">
<img src="${SITE_URL}/brand/ukvalley-logo.png" alt="${escapeHtml(company)}" height="36" style="display:block;margin:0 0 20px;height:36px">
${body}
<p style="margin:20px 0 0;color:#6b7280;font-size:13px">${escapeHtml(company)} · HR Team</p>
</div></div>`;
}

/** The calendar file for invitations, reschedules and cancellations. */
function icsFor(i: InterviewRecord, kind: NotificationKind, company: string, hrEmail: string, link: string) {
  // A new deadline (GrowthValley's "update") also updates the calendar event: same UID, higher sequence.
  if (!i.schedule || !["invite", "rescheduled", "cancelled", "deadline_changed"].includes(kind) || !hrEmail) return null;
  const end = new Date(i.schedule.startsAt.getTime() + i.config.durationMinutes * 60_000);
  return buildIcs({
    uid: `ai-interview-${i.id}@ukvalley`,
    sequence: i.schedule.version,
    method: kind === "cancelled" ? "CANCEL" : "REQUEST",
    start: i.schedule.startsAt,
    end,
    summary: `AI interview: ${i.position} (${company})`,
    description: kind === "cancelled" ? "This interview was cancelled." : `Your private interview link: ${link}\nOpen until ${formatInZone(i.schedule.closesAt, i.candidate.timeZone || companyZone(i.config))}.\nUse Chrome or Edge with a camera and microphone.`,
    url: link || SITE_URL,
    organizer: { name: `${company} HR`, email: hrEmail },
    attendee: { name: i.candidate.name, email: i.candidate.email },
  });
}

// --- Email logs (Admin → Email logs): every AI interview email, GrowthValley's kinds -----------------------

const EMAIL_LOG_KIND: Record<NotificationKind, EmailKind> = {
  invite: "ai_invite",
  reminder: "ai_reminder",
  continue: "ai_reminder",
  missed: "ai_reminder",
  rescheduled: "ai_update",
  cancelled: "ai_update",
  completed: "ai_completed",
  deadline_changed: "ai_update",
  hr_evaluation: "ai_hr_notice",
  decision_next_round: "ai_decision",
  decision_hold: "ai_decision",
  decision_reject: "ai_decision",
};

/** The application's status now (the Email logs show it next to each email); "new" when unknown. */
async function appStatusOf(applicationId: string) {
  if (!hasDatabaseUrl() || !applicationId) return "new" as const;
  try {
    const a = await getDb().collection<{ _id: string; status?: string }>("applications").findOne({ _id: applicationId }, { projection: { status: 1 } });
    return isApplicationStatus(a?.status) ? a.status : ("new" as const);
  } catch {
    return "new" as const;
  }
}

/** One line in Email logs for an AI interview email (sent or failed). Never throws. */
export async function logAiEmail(
  i: Pick<InterviewRecord, "id" | "applicationId" | "candidate" | "position"> | null,
  e: { kind: EmailKind; to: string; subject: string; result: "sent" | "failed"; error?: string; body?: string; sentBy?: string; details?: Record<string, string> },
  opts: LogEmailOptions = {}
): Promise<string | null> {
  try {
    return await recordEmail({
      kind: e.kind,
      to: e.to,
      subject: e.subject,
      result: e.result,
      ...(e.error ? { error: e.error } : {}),
      ...(e.body ? { body: e.body } : {}),
      sentBy: e.sentBy ?? "",
      ...(i
        ? { applicationId: i.applicationId, applicantName: i.candidate.name, applicantEmail: i.candidate.email, position: i.position, status: await appStatusOf(i.applicationId) }
        : {}),
      details: { ...(i ? { aiInterview: i.id } : {}), ...(e.details ?? {}) },
    }, opts);
  } catch {
    // recordEmail never throws; this is belt and braces.
    return null;
  }
}

/** The HR inbox (Site settings → HR email, else the site email). */
export async function hrInbox(): Promise<string> {
  const s = await getSiteSettings();
  return s.hr.email || s.email || "";
}

/**
 * An email to HR about an AI interview (GrowthValley's tellHr), logged in Email logs as
 * "AI interview notice (to HR)". Best effort: never throws. Returns "sent" | "failed" | "skipped".
 */
export async function tellHr(i: Pick<InterviewRecord, "id" | "applicationId" | "candidate" | "position"> | null, subject: string, lines: string[]): Promise<"sent" | "failed" | "skipped"> {
  const to = await hrInbox().catch(() => "");
  if (!to) return "skipped";
  const text = lines.join("\n");
  // No company mailbox: listed in Email logs as failed (QA #31: these used to vanish), and tried
  // again automatically (10 min, 1 h, 6 h) by the email log's minute check once one is set up.
  if (!(await hasMailer().catch(() => false))) {
    await logAiEmail(i, { kind: "ai_hr_notice", to, subject, result: "failed", error: "Email (SMTP) is not configured.", body: text }, { autoRetry: true });
    return "failed";
  }
  try {
    await sendMail({ to, subject: subject.slice(0, 250), text, html: `<pre style="font-family:Arial,sans-serif;white-space:pre-wrap">${escapeHtml(text)}</pre>` });
    await logAiEmail(i, { kind: "ai_hr_notice", to, subject, result: "sent", body: text });
    return "sent";
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[ai-interview] HR notice "${subject}" failed:`, error);
    // Tried again automatically (10 min, 1 h, 6 h) by the email log's minute check (email-retries.ts).
    await logAiEmail(i, { kind: "ai_hr_notice", to, subject, result: "failed", error, body: text }, { autoRetry: true });
    return "failed";
  }
}

/**
 * The extra lines of HR's "completed" email (GrowthValley's notifyHr): priority, automation,
 * integrity, answers and the score line. `priority`: the subject starts with "PRIORITY: ".
 */
export function hrCompletedDetails(i: InterviewRecord): { priority: boolean; lines: string[] } {
  const r = i.evaluation.result;
  const auto = i.automation;
  const priority = Boolean(r && auto?.priority);
  const integ = integrityOf(i.flags);
  const answered = i.answers.filter((a) => !a.skipped && a.text.trim()).length;
  const outcome = outcomeOf(r);
  const scoreLine = r
    ? `AI score: ${r.overall}/100 (${outcome === "pass" ? "above" : outcome === "fail" ? "below" : "not enough answers for"} the passing score of ${r.passingScore}) · ${recommendationLabel[r.recommendation]}`
    : `AI score: not available${i.evaluation.error ? ` (${i.evaluation.error})` : ""}. Open the interview and click "Evaluate again".`;
  return {
    priority,
    lines: [
      ...(priority ? [`Priority: the AI score is ${r!.overall}/100, at or above your "notify HR immediately" score of ${auto!.priorityScore ?? 85}.`] : []),
      ...(auto?.shortlisted ? ["Automation: HR decision set to Next round (the AI score met your auto-shortlist score). You can change it on the interview page."] : []),
      ...(integ.level === "serious" ? [`INTEGRITY: ${integrityText(integ)}. This candidate is not shortlisted automatically: check the warnings and the recording before deciding.`] : []),
      ...(auto?.review && integ.level !== "serious" ? ['Automation: marked "Needs review" (the AI score is below your review score, or there were too few answers). This never rejects anyone.'] : []),
      `Answers: ${answered} of ${i.questions.length} questions${i.mcq?.submittedAt && typeof i.mcq.score === "number" ? ` · test: ${i.mcq.score}%` : ""}${i.flags.length ? ` · ${i.flags.length} warning(s) to check (integrity: ${integ.label})` : ""}.`,
      scoreLine,
      ...(r && outcome ? [`Result: ${evaluationOutcomeLabel[outcome]}`] : []),
    ],
  };
}

/**
 * The decision email to the candidate (HR ticked "Email the candidate"), from the templates in
 * Settings. Sent at once, so the panel can say whether it went. Returns "sent" | "failed".
 */
export async function sendDecisionEmail(i: InterviewRecord, decision: AiDecision, by: string): Promise<"sent" | "failed"> {
  const kind = DECISION_EMAIL_KIND[decision];
  const { templates } = await getAiSettings();
  const vars = await varsFor(i, {});
  const settings = await getSiteSettings();
  const tpl = templates.email[kind];
  const subject = renderTemplate(tpl.subject, vars).replace(/\s+/g, " ").slice(0, 200);
  const text = renderTemplate(tpl.body, vars);
  const base = { interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, channel: "email" as const, kind, recipient: i.candidate.email };
  const fail = async (error: string) => {
    await logNotification({ ...base, status: "failed", error });
    await logAiEmail(i, { kind: "ai_decision", to: i.candidate.email, subject, result: "failed", error, body: text, sentBy: by, details: { decision } }, { autoRetry: true });
    return "failed" as const;
  };
  if (!(await hasMailer())) return fail("Email (SMTP) is not configured.");
  try {
    await sendMail({ to: i.candidate.email, subject, text, html: toHtml(text, settings.name), fromName: `${settings.name} HR Team`, replyTo: settings.hr.email || undefined });
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  await logNotification({ ...base, status: "sent" });
  await logAiEmail(i, { kind: "ai_decision", to: i.candidate.email, subject, result: "sent", body: text, sentBy: by, details: { decision } });
  return "sent";
}

export type NotifyJob = { kind: NotificationKind; channel: "email" | "whatsapp"; offset?: ReminderOffset; reason?: string; logId: string;
  /** a right-away interview not taken yet: "the link closes soon" reminder, due `offset` minutes before the link closes */
  closing?: boolean;
  /** an interview sent with "Days to complete": the reminder this many hours before the deadline (Settings → reminderHoursBeforeDeadline) */
  hoursBefore?: number;
  /** the background job's try (1 = first) and its tries in all: emails are tried again 10 min, 1 h and 6 h after a failure */
  attempt?: number;
  maxAttempts?: number;
  /** HR's "Send again" / "Run again": the Email logs line this copy repeats (tagged "sent again") */
  resendOf?: string };

export async function sendNotification(i: InterviewRecord, job: NotifyJob): Promise<void> {
  const { templates } = await getAiSettings();
  const vars = await varsFor(i, job);
  const base = { id: job.logId, interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, channel: job.channel, kind: job.kind, detail: job.hoursBefore !== undefined ? `${hoursBeforeText(job.hoursBefore)} before the deadline` : job.offset !== undefined ? (job.closing ? `${reminderLabel[job.offset]} the link closes` : reminderLabel[job.offset]) : undefined } as const;

  // Interview links only go out while the interview can be taken.
  const needsLink = job.kind === "invite" || job.kind === "reminder" || job.kind === "continue" || job.kind === "rescheduled" || job.kind === "missed" || job.kind === "deadline_changed";
  if (needsLink && !vars.interviewLink) {
    await logNotification({ ...base, recipient: i.candidate.email, status: "skipped", error: "The interview has no active link." });
    return;
  }

  if (job.channel === "email") {
    const settings = await getSiteSettings();
    const to = job.kind === "hr_evaluation" ? settings.hr.email || settings.email : i.candidate.email;
    // No company mailbox yet: no early exit. sendMail below fails with "Email is not configured…",
    // so the email is listed as failed in Email logs and tried again after 10 minutes, 1 hour and
    // 6 hours, and goes out once the mailbox is set up (QA: these failed once, silently).
    const tpl = templates.email[job.kind];
    let subject = renderTemplate(tpl.subject, vars).replace(/\s+/g, " ").slice(0, 200);
    let text = renderTemplate(tpl.body, vars);
    if (job.kind === "hr_evaluation") {
      // GrowthValley's HR email: PRIORITY, automation, INTEGRITY, answers and the score line.
      const d = hrCompletedDetails(i);
      if (d.priority) subject = `PRIORITY: ${subject}`.slice(0, 200);
      text = `${text}\n\n${d.lines.join("\n")}`;
    }
    const logKind = EMAIL_LOG_KIND[job.kind];
    // With Google Calendar connected, Google sends its own invitation: a second
    // calendar file would put the interview in the candidate's calendar twice.
    const google = i.config.channels.calendar ? await calendarStatus() : null;
    const googleSends = Boolean(google?.connected && !google.unreadable);
    const ics = job.kind === "hr_evaluation" || googleSends ? null : icsFor(i, job.kind, settings.name, settings.hr.email || settings.email, vars.interviewLink ?? "");
    // Automatic retries (GrowthValley's EmailLog.retry): the first try's line has the notification's
    // id and keeps the retry state; each later try is its own line pointing back to it (retryOf).
    const attempt = job.attempt ?? 1;
    const tries = job.maxAttempts ?? 1;
    const first = attempt <= 1 ? null : await getEmailRetry(job.logId);
    // A copy of this email went out meanwhile (HR's resend, invitations sent again): no second email.
    if (first?.done) {
      await logNotification({ ...base, recipient: to, status: "skipped", error: "Already sent by a later email." });
      return;
    }
    const logged = async (result: "sent" | "failed", error?: string) => {
      const now = new Date();
      const next = result === "failed" && attempt < tries ? new Date(now.getTime() + retryDelayAfterAttempt(attempt)) : null;
      // "Run again" requeues the same job (same line id): only a link when that line is in the log.
      const resendOf = attempt <= 1 && job.resendOf && (job.resendOf !== job.logId || (await emailLogExists(job.logId))) ? job.resendOf : null;
      const details = { type: job.kind, ...notifyTryLink(attempt, job.logId, resendOf) };
      const id = await logAiEmail(
        i,
        { kind: logKind, to, subject, result, ...(error ? { error } : {}), body: text, details },
        attempt > 1 ? {} : { id: job.logId, ...(result === "failed" ? { retry: { count: 0, nextAt: next ?? null, done: !next, byJob: true } } : {}) }
      );
      // HR's "Send again" (the job's tries start over) on a line already in the log: it keeps the state.
      if (attempt <= 1 && id && id !== job.logId && result === "failed") await setEmailRetry(job.logId, { count: 0, nextAt: next, done: !next, byJob: true });
      if (attempt > 1) {
        await setEmailRetry(job.logId, {
          count: attempt - 1, lastAt: now, byJob: true,
          ...(result === "sent" ? { nextAt: null, done: true, sentAt: now } : { nextAt: next, done: !next }),
        });
      }
    };
    try {
      await sendMail({
        to,
        subject,
        text,
        html: toHtml(text, settings.name),
        fromName: `${settings.name} HR Team`,
        replyTo: settings.hr.email || undefined,
        ...(ics
          ? { attachments: [{ filename: job.kind === "cancelled" ? "interview-cancelled.ics" : "interview.ics", content: Buffer.from(ics, "utf8"), contentType: `text/calendar; charset=utf-8; method=${job.kind === "cancelled" ? "CANCEL" : "REQUEST"}` }] }
          : {}),
      });
      await logNotification({ ...base, recipient: to, status: "sent" });
      await logged("sent");
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      await logNotification({ ...base, recipient: to, status: "failed", error });
      await logged("failed", error);
      throw e;
    }
    return;
  }

  // WhatsApp: only with the candidate's consent, and a template for this kind.
  const waKind = WHATSAPP_VIA_REMINDER.includes(job.kind) ? "reminder" : job.kind;
  if (isEmailOnlyKind(waKind)) return;
  const to = toWhatsAppNumber(i.candidate.phone);
  if (!i.candidate.whatsappOptIn) {
    await logNotification({ ...base, recipient: i.candidate.phone, status: "skipped", error: "The candidate did not agree to WhatsApp messages." });
    return;
  }
  if (!whatsappConfigured()) {
    await logNotification({ ...base, recipient: i.candidate.phone, status: "skipped", error: "WhatsApp is not configured." });
    return;
  }
  if (!to) {
    await logNotification({ ...base, recipient: i.candidate.phone, status: "failed", error: "The phone number can't receive WhatsApp messages." });
    return;
  }
  const tpl = templates.whatsapp[waKind];
  try {
    const providerId = await sendWhatsAppTemplate(to, tpl, tpl.params.map((p) => vars[p] ?? ""));
    await logNotification({ ...base, recipient: `+${to}`, status: "sent", providerId });
  } catch (e) {
    await logNotification({ ...base, recipient: `+${to}`, status: "failed", error: e instanceof Error ? e.message : String(e) });
    if (e instanceof WhatsAppError && e.permanent) throw new PermanentJobError(e.message);
    throw e;
  }
}
