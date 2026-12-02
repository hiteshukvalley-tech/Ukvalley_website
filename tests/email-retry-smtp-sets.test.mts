// Unit tests for the GrowthValley features ported here: automatic email retries (10 min, 1 h, 6 h),
// the company email (SMTP) as a Connected services key set, GrowthValley's email-health texts, the
// ring on a #linked settings section and the return link after a session ended. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MAX_RETRIES, RETRY_DELAYS_MS, RETRY_NOTE, emailRetryStatus, nextRetryAt, retryDelayAfterAttempt, retryTag, retryText, retryable,
} from "../src/lib/email-retry.ts";
import {
  SET_GROUPS, SET_KEY_NAMES, sameTarget, setDetails, setReady, setValuesFromForm, smtpSecurityOf,
} from "../src/lib/integration-keys-sets-shared.ts";
import { COMPANY_EMAIL_PLACE, explainMailError, mailboxSourceText } from "../src/lib/email-health-shared.ts";
import { ADMIN_PATH_HEADER, loginUrlFor, returnPathOf } from "../src/lib/login-return.ts";
import { safeNext } from "../src/lib/panel-access.ts";
import { HIGHLIGHT_CLASSES, HIGHLIGHT_MS, hashTarget } from "../src/lib/hash-highlight.ts";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("email retries: 10 minutes, 1 hour and 6 hours, then no more", () => {
  assert.deepEqual([...RETRY_DELAYS_MS], [600_000, 3_600_000, 21_600_000]);
  assert.equal(MAX_RETRIES, 3);
  const t = Date.UTC(2026, 10, 30, 10, 0);
  assert.equal(nextRetryAt(0, t)!.getTime(), t + 600_000);
  assert.equal(nextRetryAt(1, t)!.getTime(), t + 3_600_000);
  assert.equal(nextRetryAt(2, t)!.getTime(), t + 21_600_000);
  assert.equal(nextRetryAt(3, t), null);
  assert.equal(nextRetryAt(-1, t), null);
  assert.equal(nextRetryAt(1.5, t), null);
  // The job's tries: after try 1 fails → 10 min, after try 2 → 1 h, after try 3 → 6 h.
  assert.deepEqual([1, 2, 3].map(retryDelayAfterAttempt), [...RETRY_DELAYS_MS]);
  assert.match(RETRY_NOTE, /10 minutes, 1 hour and 6 hours/);
});

test("email retries: only AI interview emails with an address, never a retry or a resend", () => {
  assert.equal(retryable({ kind: "ai_invite", to: "a@b.com" }), true);
  assert.equal(retryable({ kind: "ai_hr_notice", to: "hr@b.com", details: { aiInterview: "x" } }), true);
  assert.equal(retryable({ kind: "status", to: "a@b.com" }), false);
  assert.equal(retryable({ kind: "ai_invite", to: "" }), false);
  assert.equal(retryable({ kind: "ai_invite", to: "a@b.com", channel: "whatsapp" }), false);
  assert.equal(retryable({ kind: "ai_invite", to: "a@b.com", details: { retryOf: "1" } }), false);
  assert.equal(retryable({ kind: "ai_invite", to: "a@b.com", details: { resendOf: "1" } }), false);
  assert.equal(retryable({ kind: "ai_invite", to: "a@b.com", details: { noRetry: "1" } }), false);
});

test("email retries: the state in Email logs, as GrowthValley shows it", () => {
  const fmt = (d: Date) => d.toISOString().slice(11, 16);
  const at = new Date("2026-11-30T10:10:00Z");
  assert.equal(emailRetryStatus({ result: "sent" }), "sent");
  assert.equal(emailRetryStatus({ result: "failed" }), "failed");
  assert.equal(emailRetryStatus({ result: "failed", retry: { done: false } }), "retrying");
  assert.equal(emailRetryStatus({ result: "failed", retry: { done: true } }), "failed");
  assert.equal(retryText({ count: 0, nextAt: at, done: false }, fmt), "Automatic retry 1 of 3 at 10:10");
  assert.equal(retryText({ count: 2, nextAt: at, done: false }, fmt), "Automatic retry 3 of 3 at 10:10");
  assert.equal(retryText({ count: 1, nextAt: null, done: true }, fmt), "Automatic retries stopped after 1 try");
  assert.equal(retryText({ count: 3, nextAt: null, done: true }, fmt), "Automatic retries stopped after 3 tries");
  assert.equal(retryText({ count: 2, nextAt: null, done: true, sentAt: at }, fmt), "Sent on a later try (10:10)");
  assert.equal(retryText(null, fmt), "");
  assert.equal(retryTag({ retryOf: "x" }), "automatic retry");
  assert.equal(retryTag({ resendOf: "x" }), "sent again");
  assert.equal(retryTag({}), "");
});

test("email retries: wired into the job worker, the notify emails and the email log", () => {
  const jobs = src("src/lib/ai-interview/jobs.ts");
  assert.match(jobs, /isEmailJob\(job\) \? retryDelayAfterAttempt\(job\.attempts\)/);
  assert.match(jobs, /runEmailRetries\(\)/);
  const notify = src("src/lib/ai-interview/notify.ts");
  assert.match(notify, /notifyTryLink\(attempt, job\.logId, resendOf\)/);
  assert.match(notify, /Already sent by a later email/);
  assert.match(notify, /"ai_hr_notice"[^\n]*\{ autoRetry: true \}/);
  assert.match(src("src/lib/ai-interview/lifecycle.ts"), /attempt: job\.attempts, maxAttempts: job\.maxAttempts/);
  const store = src("src/lib/email-logs-store.ts");
  assert.match(store, /stopEarlierRetries/);
  assert.match(store, /"retry\.byJob": \{ \$ne: true \}/);
  const page = src("src/app/admin/(panel)/email-logs/page.tsx");
  assert.match(page, /Retrying/);
  assert.match(page, /retryText\(l\.retry/);
  // HR's own buttons stay.
  const notes = src("src/app/admin/(panel)/ai-interviews/notifications/page.tsx");
  // QA #30: failed jobs (and ones waiting for their next automatic try) have "Retry now".
  assert.match(notes, /label="Retry now"/);
  assert.match(src("src/app/admin/(panel)/ai-interviews/notifications/retry-button.tsx"), /label = "Send again"/);
});

const SMTP_OK = { SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "465", SMTP_SECURITY: "auto", SMTP_USER: "hr@ukvalley.com", SMTP_PASS: "abcd efgh ijkl mnop", SMTP_FROM_NAME: "Ukvalley HR", SMTP_FROM_EMAIL: "" };

test("company email: a Connected services key set, as on GrowthValley", () => {
  const smtp = SET_GROUPS.find((g) => g.group === "smtp");
  assert.ok(smtp);
  assert.equal(smtp.title, "Company email (SMTP)");
  assert.deepEqual(smtp.required, ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"]);
  // GrowthValley's SECRET_BOUND (host, port, user) and the security.
  assert.deepEqual(smtp.bound, ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURITY", "SMTP_USER"]);
  for (const n of smtp.fields) assert.ok(SET_KEY_NAMES.includes(n), n);

  const ok = setValuesFromForm("smtp", SMTP_OK);
  assert.deepEqual(ok.errors, {});
  assert.equal(setReady("smtp", ok.values), true);

  const bad = setValuesFromForm("smtp", { ...SMTP_OK, SMTP_HOST: "http://x", SMTP_PORT: "8080", SMTP_USER: "hr", SMTP_PASS: "", SMTP_FROM_EMAIL: "nope" });
  assert.equal(bad.errors.SMTP_HOST, "A server name such as smtp.gmail.com.");
  assert.match(bad.errors.SMTP_PORT, /465/);
  assert.equal(bad.errors.SMTP_USER, "The SMTP user is usually the full email address.");
  assert.equal(bad.errors.SMTP_PASS, "Enter the password / app password.");
  assert.match(bad.errors.SMTP_FROM_EMAIL, /valid email/);
});

test("company email: an empty password box keeps the saved one only for the same server", () => {
  const saved = { ...SMTP_OK, SMTP_PASS: "secret-pass" };
  const same = setValuesFromForm("smtp", { ...SMTP_OK, SMTP_PASS: "" }, saved);
  assert.equal(same.values.SMTP_PASS, "secret-pass");
  assert.equal(sameTarget("smtp", { ...SMTP_OK, SMTP_HOST: "SMTP.GMAIL.COM" }, saved), true);
  for (const change of [{ SMTP_HOST: "smtp.zoho.in" }, { SMTP_PORT: "587" }, { SMTP_USER: "other@ukvalley.com" }, { SMTP_SECURITY: "none" }]) {
    const r = setValuesFromForm("smtp", { ...SMTP_OK, ...change, SMTP_PASS: "" }, saved);
    assert.equal(r.values.SMTP_PASS, "", JSON.stringify(change));
    assert.match(r.errors.SMTP_PASS, /again/);
  }
});

test("company email: security from the port, and the line in the list never shows the password", () => {
  assert.equal(smtpSecurityOf("auto", "465"), "ssl");
  assert.equal(smtpSecurityOf("", "587"), "starttls");
  assert.equal(smtpSecurityOf(undefined, undefined), "ssl");
  assert.equal(smtpSecurityOf("none", "2525"), "none");
  const line = setDetails("smtp", { values: { ...SMTP_OK, SMTP_PASS: "" }, secretHints: { SMTP_PASS: "••••mnop" } });
  assert.equal(line, "smtp.gmail.com:465 · SSL/TLS · hr@ukvalley.com · Password / app password ••••mnop");
  assert.ok(!line.includes("abcd"));
});

test("company email: the old single setting moves to a set, and HR keeps it on the account page", () => {
  const smtp = src("src/lib/smtp-settings.ts");
  assert.match(smtp, /export function migrateHrSmtpToSets/);
  assert.match(smtp, /"sets\.smtp": \{ \$exists: false \}/);
  assert.match(smtp, /migratedAt/);
  assert.match(src("src/lib/integration-keys-sets.ts"), /migrateHrSmtpToSets/);
  // The account page's Connected services hold it (id integration-smtp); only HR and admins edit it.
  const account = src("src/app/admin/(panel)/account/page.tsx");
  assert.match(account, /#integration-smtp/);
  assert.match(account, /<ApiKeysSection \/>/);
  assert.match(src("src/app/admin/(panel)/settings/api-keys/sets-section.tsx"), /id=\{`integration-\$\{g\.group\}`\}/);
  assert.match(src("src/app/admin/(panel)/settings/email/page.tsx"), /#integration-smtp/);
});

test("email health: GrowthValley's texts, with where the company email is", () => {
  assert.equal(COMPANY_EMAIL_PLACE, "Settings → Connected services → Company email (SMTP)");
  assert.match(explainMailError("535 bad", "hr@x.com"), /save it in Settings → Connected services → Company email \(SMTP\)/);
  assert.match(explainMailError("not configured"), /^The company mailbox is not set up\. Add it in Settings → Connected services/);
  assert.match(explainMailError("454 Too many login attempts"), /\(Settings → Connected services → Company email\)/);
  assert.equal(mailboxSourceText("panel"), " (saved under Connected services)");
  assert.match(mailboxSourceText("env"), /nothing is saved under Connected services yet/);
  const notice = src("src/components/admin/panel-notices.tsx");
  assert.match(notice, /Company email changed: waiting for the next automatic email/);
  assert.match(notice, /Settings → Connected services → Company email<\/strong>/);
  assert.match(notice, /\/admin\/account#integration-smtp/);
  assert.match(notice, /Use <strong>Test<\/strong> on the company email/);
});

test("settings: a #link rings its section briefly", () => {
  assert.equal(hashTarget("#integration-smtp"), "integration-smtp");
  assert.equal(hashTarget("#api-keys"), "api-keys");
  assert.equal(hashTarget(""), "");
  assert.equal(hashTarget("#"), "");
  assert.equal(hashTarget("#<img src=x>"), "");
  assert.equal(hashTarget("#%E0%A4%A"), "");
  assert.ok(HIGHLIGHT_CLASSES.includes("ring-2") && HIGHLIGHT_CLASSES.includes("ring-uk-blue"));
  assert.equal(HIGHLIGHT_MS, 2500);
  for (const p of ["src/app/admin/(panel)/settings/page.tsx", "src/app/admin/(panel)/account/page.tsx"]) assert.match(src(p), /<HashHighlight \/>/, p);
});

test("sign-in after an ended session: back to the page", () => {
  assert.equal(returnPathOf("/admin/applications", "?status=new&_rsc=abc"), "/admin/applications?status=new");
  assert.equal(returnPathOf("/admin/account", ""), "/admin/account");
  assert.equal(returnPathOf("/admin", ""), "");
  assert.equal(returnPathOf("/admin/login", "?next=x"), "");
  assert.equal(returnPathOf("/admin/api/jobs", ""), "");
  assert.equal(returnPathOf("/careers", ""), "");
  assert.equal(returnPathOf(`/admin/x`, `?q=${"a".repeat(600)}`), "/admin/x");
  const url = loginUrlFor("admin", "/admin/applications/abc?tab=emails");
  assert.equal(url, "/admin/login?next=%2Fadmin%2Fapplications%2Fabc%3Ftab%3Demails");
  assert.equal(safeNext(new URLSearchParams(url.split("?")[1]).get("next")), "/admin/applications/abc?tab=emails");
  assert.equal(loginUrlFor("hr", "/admin/applications"), "/admin/login?panel=hr&next=%2Fadmin%2Fapplications");
  assert.equal(loginUrlFor("admin", ""), "/admin/login");
  assert.equal(loginUrlFor("hr", ""), "/admin/login?panel=hr");
  assert.match(src("src/proxy.ts"), /headers\.set\(ADMIN_PATH_HEADER, back\)/);
  assert.match(src("src/proxy.ts"), /headers\.delete\(ADMIN_PATH_HEADER\)/);
  assert.match(src("src/lib/admin-session.ts"), /loginUrlFor\(await currentPanel\(\), \(await headers\(\)\)\.get\(ADMIN_PATH_HEADER\)/);
  assert.equal(ADMIN_PATH_HEADER, "x-ukvalley-admin-path");
});
