// Unit tests for the HR panel mode (signed in at /hr, as GrowthValley's HR build):
// which pages it shows, and one rule for "HR account". Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { canOpenPath, hrPanelAllows, isHrMember } from "../src/lib/admin-access.ts";
import { formRoleOf, roleNameOf } from "../src/lib/users-validation.ts";

test("HR panel shows Dashboard, the hiring sections and System only", () => {
  for (const p of [
    "/admin", "/admin/careers", "/admin/careers/recycle", "/admin/applications/status", "/admin/todays-applications",
    "/admin/ai-interviews/schedule", "/admin/ai-interviews/settings", "/admin/api/ai-interviews/dashboard",
    "/admin/bookings", "/admin/booking-settings", "/admin/interviews", "/admin/email-logs", "/admin/search",
    "/admin/profile", "/admin/account", "/admin/no-access", "/admin/media/upload",
  ]) assert.equal(hrPanelAllows(p), true, p);
  for (const p of ["/admin/leads", "/admin/home", "/admin/services", "/admin/texts/services", "/admin/menu", "/admin/site/header", "/admin/users", "/admin/settings", "/admin/migration", "/admin/media", "/admin/blog"]) {
    assert.equal(hrPanelAllows(p), false, p);
  }
  // query strings and trailing slashes don't change the answer
  assert.equal(hrPanelAllows("/admin/interviews/?range=today"), true);
  assert.equal(hrPanelAllows("/ADMIN/Home"), false);
});

test("the no-access page opens for every signed-in account", () => {
  assert.equal(canOpenPath("editor", ["blog"], "/admin/no-access"), true);
  assert.equal(canOpenPath("editor", ["careers"], "/admin/no-access"), true);
});

test("one rule for an HR account: the Users list and Settings agree with the HR panel", () => {
  for (const access of [["careers"], ["applications", "ai-interviews"], ["careers", "applications", "ai-interviews"]]) {
    assert.equal(isHrMember("editor", access), true);
    assert.equal(roleNameOf("editor", access), "HR");
  }
  assert.notEqual(roleNameOf("editor", ["careers", "blog"]), "HR");
  assert.equal(roleNameOf("admin", ["careers"]), "Admin");
  // the user form keeps a subset as a checklist, so saving it never grants more
  assert.equal(formRoleOf("editor", ["careers"]), "editor");
});

test("users: an admin can change a user's email on edit (as on GrowthValley)", async () => {
  const { emptyUserValues, validateUser } = await import("../src/lib/users-validation.ts");
  const base = { ...emptyUserValues(), name: "Priya Sharma", email: "new.priya@example.com", role: "editor", access: ["careers"] };
  const ok = validateUser(base, { isNew: false, email: "priya@example.com" });
  assert.ok(ok.ok);
  if (ok.ok) assert.equal(ok.value.email, "new.priya@example.com");
  // an empty email keeps the current one; a bad one is refused
  const kept = validateUser({ ...base, email: "" }, { isNew: false, email: "priya@example.com" });
  assert.ok(kept.ok && kept.value.email === "priya@example.com");
  assert.ok(!validateUser({ ...base, email: "not-an-email" }, { isNew: false, email: "priya@example.com" }).ok);
});
