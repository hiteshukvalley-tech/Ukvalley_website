import "server-only";
import { escapeHtml, sendMail } from "@/lib/mailer";
import { claimEmailRetry, dueEmailRetries, setEmailRetry, type EmailLog } from "@/lib/email-logs-store";
import { MAX_RETRIES, nextRetryAt } from "@/lib/email-retry";
import { getSiteSettings } from "@/lib/settings";

// Automatic retries of the failed AI interview emails that are not sent by the "notify" background
// job (GrowthValley's runEmailRetries): HR notices, the decision email and the daily digest. Run by
// the job worker's minute check (ai-interview/jobs.ts). Each due line is claimed first (atomic),
// then sent again; the result moves its schedule on (10 min, 1 h, 6 h) or ends it (sent, gave up,
// or no longer sensible, e.g. HR changed the decision). Every try is its own line (retryOf).
// Server-only.

/** Not sensible any more: the retries end without sending. */
class Stop extends Error {}

/** Sends one logged email again, as it was (HR notices, digest) or after checking it still fits (decision). */
async function sendAgain(log: EmailLog, attempt: number): Promise<"sent" | "failed"> {
  const { logAiEmail, toHtml } = await import("@/lib/ai-interview/notify");
  const text = log.body ?? "";
  if (!text.trim() || !log.to) throw new Stop("Nothing to send again.");
  const interviewId = log.details?.aiInterview ?? "";
  const { getInterview } = await import("@/lib/ai-interview/store");
  const iv = interviewId ? await getInterview(interviewId) : null;
  if (!iv && log.kind !== "ai_digest") throw new Stop("The interview no longer exists.");
  const settings = await getSiteSettings();
  let html = `<pre style="font-family:Arial,sans-serif;white-space:pre-wrap">${escapeHtml(text)}</pre>`;
  let extra: { fromName?: string; replyTo?: string } = {};
  if (log.kind === "ai_decision") {
    // An outcome email for a decision HR has since changed (e.g. "Not selected" → "Next round") is not sent again.
    if (!iv || (log.details?.decision && log.details.decision !== iv.hr.current?.decision)) throw new Stop("HR changed the decision since this email.");
    html = toHtml(text, settings.name);
    extra = { fromName: `${settings.name} HR Team`, ...(settings.hr.email ? { replyTo: settings.hr.email } : {}) };
  }
  const details = { ...(log.details ?? {}), retryOf: log.id, attempt: String(attempt) };
  try {
    await sendMail({ to: log.to, subject: log.subject, text, html, ...extra });
  } catch (e) {
    await logAiEmail(iv, { kind: log.kind, to: log.to, subject: log.subject, result: "failed", error: e instanceof Error ? e.message : String(e), body: text, sentBy: log.sentBy, details });
    return "failed";
  }
  await logAiEmail(iv, { kind: log.kind, to: log.to, subject: log.subject, result: "sent", body: text, sentBy: log.sentBy, details });
  return "sent";
}

/** The minute check: sends the due failed emails again. Returns { tried, sent }. Never throws. */
export async function runEmailRetries(now = new Date()): Promise<{ tried: number; sent: number }> {
  let tried = 0;
  let sent = 0;
  let due: EmailLog[] = [];
  try {
    due = await dueEmailRetries(now);
  } catch (e) {
    console.error("[email-retries] could not read the due emails:", e instanceof Error ? e.message : e);
    return { tried, sent };
  }
  for (const log of due) {
    if (!log.retry || !(await claimEmailRetry(log, now).catch(() => false))) continue;
    const count = log.retry.count + 1;
    const end = (extra: { sentAt?: Date } = {}) => setEmailRetry(log.id, { ...log.retry!, count, lastAt: now, nextAt: null, done: true, ...extra });
    try {
      const result = await sendAgain(log, count);
      tried += 1;
      if (result === "sent") {
        sent += 1;
        await end({ sentAt: now });
      } else {
        const next = count < MAX_RETRIES ? nextRetryAt(count, now) : null;
        await setEmailRetry(log.id, { ...log.retry, count, lastAt: now, nextAt: next, done: !next });
      }
    } catch (e) {
      // Not sensible any more (closed interview, changed decision…) or it can't be rebuilt: no more tries.
      if (!(e instanceof Stop)) console.error(`[email-retries] ${log.id}:`, e instanceof Error ? e.message : e);
      await end();
    }
  }
  if (tried) console.log(`[email-retries] ${tried} failed email(s) tried again, ${sent} sent`);
  return { tried, sent };
}
