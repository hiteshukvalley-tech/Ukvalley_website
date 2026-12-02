// Unit tests for the HR panel sign-in, users / roles and the System pages
// (Settings: AI assistant, file storage, email health). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { HR_ACCESS } from "../src/lib/admin-access.ts";
import { accessSummary, loginPath, panelName, panelSignInError, readPanel, safeNext } from "../src/lib/panel-access.ts";
import { emptyUserValues, formRoleOf, validateUser } from "../src/lib/users-validation.ts";
import { AI_KEY_RE, afterRemoveText, aiKeyFormErrors, orderKeys, type AiKeyView } from "../src/lib/ai-keys-shared.ts";
import { formatBytes, levelOf, storageAlert, storageSettingsErrors } from "../src/lib/storage-shared.ts";
import { FAILING_AFTER, explainMailError, healthStatus } from "../src/lib/email-health-shared.ts";

const HR = [...HR_ACCESS];

test("panel sign-in: HR accounts only in the HR panel, admins in both (GrowthValley's PANEL_ROLES)", () => {
  assert.equal(panelSignInError("hr", "admin", undefined), null);
  assert.equal(panelSignInError("admin", "admin", undefined), null);
  assert.equal(panelSignInError("hr", "editor", HR), null);
  assert.equal(panelSignInError("hr", "editor", ["careers"]), null);
  assert.match(panelSignInError("admin", "editor", HR)!, /HR account.*\/hr/);
  assert.match(panelSignInError("hr", "editor", ["home", "blog"])!, /does not have HR access/);
  // An older team member (no list) has content sections only: not HR.
  assert.match(panelSignInError("hr", "editor", undefined)!, /HR access/);
  assert.equal(panelSignInError("admin", "editor", undefined), null);
  assert.equal(readPanel("hr"), "hr");
  assert.equal(readPanel("HR"), "admin");
  assert.equal(loginPath("hr"), "/admin/login?panel=hr");
  assert.equal(panelName("hr"), "HR panel");
});

test("panel sign-in: only /admin pages on this site are used as the page to go back to", () => {
  assert.equal(safeNext("/admin/careers?tab=open"), "/admin/careers?tab=open");
  assert.equal(safeNext("/admin"), "/admin");
  for (const bad of ["https://evil.example/admin", "//evil.example", "/administrator", "/admin\\..\\x", "/admin/login?next=/x", "/admin/forgot-password", "/", undefined, 5]) {
    assert.equal(safeNext(bad), "/admin", String(bad));
  }
});

test("users: the HR role is saved as a team member with exactly the HR sections", () => {
  const base = { ...emptyUserValues(), name: "Priya Sharma", email: "priya@example.com", password: "Very-Strong-Pass-1" };
  const r = validateUser({ ...base, role: "hr", access: ["home"] }, { isNew: true });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.value.role, "editor");
    assert.deepEqual([...r.value.access!].sort(), [...HR].sort());
  }
  // Back in the form it shows as HR; a subset of the HR sections stays a team member with a checklist.
  assert.equal(formRoleOf("editor", HR), "hr");
  assert.equal(formRoleOf("editor", ["careers"]), "editor");
  assert.equal(formRoleOf("admin", undefined), "admin");
  // Team members still need a section; unknown roles are refused.
  assert.ok(!validateUser({ ...base, role: "editor", access: [] }, { isNew: true }).ok);
  assert.ok(!validateUser({ ...base, role: "user", access: [] }, { isNew: true }).ok);
});

test("settings: the account card's access line", () => {
  assert.equal(accessSummary("admin", undefined), "Full access");
  assert.match(accessSummary("editor", HR), /^HR panel: Dashboard, Job openings/);
  assert.equal(accessSummary("editor", ["leads"]), "Leads");
  assert.equal(accessSummary("editor", []), "No sections");
});

test("AI assistant: key checks, order and what removing a key does", () => {
  assert.ok(AI_KEY_RE.test("sk-ant-api03-" + "a".repeat(40)));
  assert.ok(!AI_KEY_RE.test("sk-proj-" + "a".repeat(40)));
  assert.deepEqual(aiKeyFormErrors({ label: "Main", apiKey: "sk-ant-api03-" + "a".repeat(30) }, { editing: false }), {});
  assert.ok(aiKeyFormErrors({ label: "", apiKey: "" }, { editing: false }).label);
  assert.ok(aiKeyFormErrors({ label: "x", apiKey: "" }, { editing: false }).apiKey);
  // Editing: an empty key keeps the saved one; testing needs a key.
  assert.deepEqual(aiKeyFormErrors({ label: "x", apiKey: "" }, { editing: true }), {});
  assert.ok(aiKeyFormErrors({ label: "", apiKey: "" }, { editing: true, forTest: true }).apiKey);
  assert.ok(aiKeyFormErrors({ label: "x".repeat(61), apiKey: "" }, { editing: true }).label);

  const k = (id: string, createdAt: string, active = false): AiKeyView => ({
    id, label: id, hint: "••••abcd", createdAt, createdBy: "a@b.c", updatedAt: createdAt, active, unreadable: false, lastTest: null,
  });
  const keys = [k("old", "2026-01-01"), k("used", "2026-02-01", true), k("new", "2026-03-01")];
  assert.deepEqual(orderKeys(keys).map((x) => x.id), ["used", "new", "old"]);
  assert.match(afterRemoveText(keys, "used", false), /“new” will be used instead/);
  assert.equal(afterRemoveText(keys, "old", false), "");
  assert.match(afterRemoveText([k("only", "2026-01-01", true)], "only", true), /\.env/);
  assert.match(afterRemoveText([k("only", "2026-01-01", true)], "only", false), /stop working/);
});

test("file storage: levels, sizes, warning settings and the panel note", () => {
  assert.equal(levelOf(50, 80), "ok");
  assert.equal(levelOf(80, 80), "warning");
  assert.equal(levelOf(90, 80), "critical");
  assert.equal(levelOf(93, 95), "ok");
  assert.equal(levelOf(96, 95), "critical");
  assert.equal(levelOf(98, 80), "full");
  assert.equal(formatBytes(0), "0 MB");
  assert.equal(formatBytes(500), "1 KB");
  assert.equal(formatBytes(5 * 1048576), "5 MB");
  assert.equal(formatBytes(1.5 * 1073741824), "1.5 GB");
  assert.deepEqual(storageSettingsErrors({ dbQuotaMb: "512", warnPercent: "80" }), {});
  assert.ok(storageSettingsErrors({ dbQuotaMb: "50", warnPercent: "80" }).dbQuotaMb);
  assert.ok(storageSettingsErrors({ dbQuotaMb: "512", warnPercent: "99" }).warnPercent);
  assert.ok(storageSettingsErrors({ dbQuotaMb: "5.5", warnPercent: "x" }).warnPercent);
  const mb = 1048576;
  assert.equal(storageAlert({ percent: 40, usedBytes: 200 * mb, quotaBytes: 512 * mb }, 80), null);
  assert.equal(storageAlert(null, 80), null);
  assert.equal(storageAlert({ percent: 85, usedBytes: 435 * mb, quotaBytes: 512 * mb }, 80)!.level, "warning");
  assert.match(storageAlert({ percent: 99, usedBytes: 507 * mb, quotaBytes: 512 * mb }, 80)!.message, /full/);
});

test("email health: failing after repeated failures, waiting after the mailbox changed", () => {
  const at = new Date("2026-11-20T10:00:00Z");
  assert.equal(healthStatus({ configured: false, failedCount: 9, lastFailedAt: at, mailboxChangedAt: null }), "off");
  assert.equal(healthStatus({ configured: true, failedCount: FAILING_AFTER - 1, lastFailedAt: at, mailboxChangedAt: null }), "ok");
  assert.equal(healthStatus({ configured: true, failedCount: FAILING_AFTER, lastFailedAt: at, mailboxChangedAt: null }), "failing");
  assert.equal(healthStatus({ configured: true, failedCount: 5, lastFailedAt: at, mailboxChangedAt: new Date("2026-11-20T09:00:00Z") }), "failing");
  assert.equal(healthStatus({ configured: true, failedCount: 5, lastFailedAt: at, mailboxChangedAt: new Date("2026-11-20T11:00:00Z") }), "waiting");
  const auth = explainMailError("535-5.7.8 Username and Password not accepted", "hr@ukvalley.com");
  assert.match(auth, /App password/);
  assert.match(auth, /hr@ukvalley\.com/);
  assert.match(explainMailError("connect ETIMEDOUT 1.2.3.4:465"), /could not reach/);
  assert.match(explainMailError("Daily user sending limit exceeded"), /daily sending limit/);
  assert.match(explainMailError("something odd"), /refused the email: something odd/);
});
