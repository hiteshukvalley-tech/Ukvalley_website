// Automatic retries of failed AI interview emails (GrowthValley's utils/emailRetry.js): up to 3 more
// tries, 10 minutes, 1 hour and 6 hours after the previous failed one. Client-safe, pure helpers:
//   • emails sent by the "notify" background job (invitations, reminders, updates…) are tried again
//     by the job itself, on this schedule (jobs.ts);
//   • the others (HR notices, decision emails, the daily digest) are sent again from the email log
//     by the worker's minute check (email-retries.ts).
// Each try is its own line in Email logs (details.retryOf = the first failed line); the first line
// keeps the state ({ count, nextAt, done, sentAt }), shown as "Retrying" with the next time.

export const RETRY_DELAYS_MS = [10 * 60 * 1000, 60 * 60 * 1000, 6 * 60 * 60 * 1000] as const;
export const MAX_RETRIES = RETRY_DELAYS_MS.length;

/** The note under every list of AI interview emails, as on GrowthValley. */
export const RETRY_NOTE = "Failed emails are retried automatically after 10 minutes, 1 hour and 6 hours.";

/** The retry state kept on the first failed line of an email. */
export type EmailRetry = {
  /** automatic tries made so far (0 to MAX_RETRIES) */
  count: number;
  /** when the next try is due; null when there is none */
  nextAt: Date | null;
  /** the last automatic try */
  lastAt?: Date | null;
  /** no more tries (sent, gave up, or not sensible any more) */
  done: boolean;
  /** when a later try went out */
  sentAt?: Date | null;
  /** tried again by the "notify" background job (not by the email log's minute check) */
  byJob?: boolean;
};

/** When try number `count + 1` is due after `count` retries (the last failure at `from`), or null when no more. */
export function nextRetryAt(count: number, from: number | Date = Date.now()): Date | null {
  if (!Number.isInteger(count) || count < 0 || count >= MAX_RETRIES) return null;
  return new Date(new Date(from).getTime() + RETRY_DELAYS_MS[count]);
}

/** The pause before job try number `attempt + 1` after try `attempt` (1-based) failed. */
export const retryDelayAfterAttempt = (attempt: number) => RETRY_DELAYS_MS[Math.min(Math.max(attempt, 1) - 1, MAX_RETRIES - 1)];

/**
 * Whether a failed email gets automatic retries: AI interview emails (kind "ai_…"), with an address,
 * that are not a retry or HR's own "Send again" themselves (no second retry chain).
 */
export function retryable(e: { kind?: string; channel?: string; to?: string; details?: Record<string, string | undefined> | null }): boolean {
  const d = e.details ?? {};
  return typeof e.kind === "string" && e.kind.startsWith("ai_") && (e.channel ?? "email") === "email" && !!e.to && !d.retryOf && !d.resendOf && !d.noRetry;
}

/** The status badge of a log line: "sent", "retrying" (failed, another try is coming) or "failed". */
export function emailRetryStatus(e: { result: "sent" | "failed"; retry?: Pick<EmailRetry, "done"> | null }): "sent" | "retrying" | "failed" {
  if (e.result === "sent") return "sent";
  return e.retry && !e.retry.done ? "retrying" : "failed";
}

/** GrowthValley's line under a failed email: the next try, or how the retries ended. */
export function retryText(r: Pick<EmailRetry, "count" | "nextAt" | "done" | "sentAt"> | null | undefined, fmt: (d: Date) => string): string {
  if (!r) return "";
  if (r.sentAt) return `Sent on a later try (${fmt(new Date(r.sentAt))})`;
  if (r.done) return `Automatic retries stopped after ${r.count} tr${r.count === 1 ? "y" : "ies"}`;
  return `Automatic retry ${r.count + 1} of ${MAX_RETRIES}${r.nextAt ? ` at ${fmt(new Date(r.nextAt))}` : ""}`;
}

/**
 * The link of one try of a "notify" job email to the line it repeats: a later automatic try points
 * to the first line (retryOf + attempt, the retry number); the first try of HR's "Send again" /
 * "Run again" copy points to the line it sends again (resendOf, tagged "sent again").
 */
export function notifyTryLink(attempt: number, logId: string, resendOf?: string | null): Record<string, string> {
  if (attempt > 1) return { retryOf: logId, attempt: String(attempt - 1) };
  return resendOf ? { resendOf: String(resendOf) } : {};
}

/** The small tag on a line that is itself a retry or HR's resend. */
export function retryTag(details: Record<string, string> | undefined | null): "" | "automatic retry" | "sent again" {
  if (details?.retryOf) return "automatic retry";
  if (details?.resendOf) return "sent again";
  return "";
}
