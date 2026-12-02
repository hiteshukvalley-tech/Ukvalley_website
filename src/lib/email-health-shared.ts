// Email health (GrowthValley's emailHealthService): are the automatic emails
// (application notices to HR, thank-yous, Round 2 booking emails) going out?
// Client-safe: the status rules and the plain-words explanation, used by the
// panel note and the tests. Database reads are in email-health.ts.

/** From this many automatic emails failing in a row (none sent since), the note shows. */
export const FAILING_AFTER = 3;
export const HEALTH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type EmailHealthStatus = "ok" | "failing" | "waiting" | "off";

export type EmailHealth = {
  status: EmailHealthStatus;
  /** the HR mailbox (SMTP username) in use */
  mailbox: string;
  /** "panel": saved under Settings → Connected services → Company email (SMTP); "env": only the SMTP_* env vars */
  mailboxSource: "panel" | "env" | "none";
  mailboxChangedAt: string | null;
  failedCount: number;
  since: string | null;
  advice: string;
};

/** Where the company email is saved (GrowthValley's "Settings → Connected services → Company email (SMTP)"). */
export const COMPANY_EMAIL_PLACE = "Settings → Connected services → Company email (SMTP)";

/** The mail server's error in plain words, with what to do (GrowthValley's texts). */
export function explainMailError(error: string | undefined, mailbox = ""): string {
  const e = String(error || "");
  const box = mailbox ? ` (${mailbox})` : "";
  if (/535|BadCredentials|Username and Password not accepted|Invalid login: 5|authentication failed|EAUTH|Application-specific password required/i.test(e)) {
    return `The mail server refused the password of the company mailbox${box}. With Gmail / Google Workspace this means the App password no longer works (it stops when the account password is changed, 2-step verification is turned off or the app password is deleted). Create a new App password and save it in ${COMPANY_EMAIL_PLACE}.`;
  }
  if (/454|Too many login attempts/i.test(e)) {
    return `Gmail is blocking logins of the company mailbox${box} for a while after too many failed tries. Fix the password first (Settings → Connected services → Company email), then wait about an hour.`;
  }
  if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ECONNRESET|EAI_AGAIN|Greeting never received|Connection timeout/i.test(e)) {
    return `The server could not reach the mail server of the company mailbox${box}. Check the server name and port in ${COMPANY_EMAIL_PLACE}.`;
  }
  if (/not configured|no smtp|SMTP is not set/i.test(e)) return `The company mailbox is not set up. Add it in ${COMPANY_EMAIL_PLACE}.`;
  if (/quota|limit exceeded|5\.4\.5|Daily user sending limit/i.test(e)) {
    return `The company mailbox${box} reached its daily sending limit. Emails work again when the limit resets (Gmail: within 24 hours).`;
  }
  return `The mail server refused the email: ${e.slice(0, 200)}`;
}

/** Where the mailbox in use comes from, in the note's words (GrowthValley). */
export function mailboxSourceText(source: EmailHealth["mailboxSource"]): string {
  return source === "panel" ? " (saved under Connected services)" : " (from the server file, .env: nothing is saved under Connected services yet)";
}

/**
 * The status from the automatic emails since the last one sent: "failing" from
 * FAILING_AFTER failures in a row, "waiting" when the mailbox was changed after
 * the last failure (the next automatic email tells whether it works now).
 */
export function healthStatus(input: { configured: boolean; failedCount: number; lastFailedAt: Date | null; mailboxChangedAt: Date | null }): EmailHealthStatus {
  if (!input.configured) return "off";
  if (input.failedCount < FAILING_AFTER) return "ok";
  if (input.mailboxChangedAt && input.lastFailedAt && input.mailboxChangedAt > input.lastFailedAt) return "waiting";
  return "failing";
}
