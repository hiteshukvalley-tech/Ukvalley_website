// Unit tests for the HR panel shell, as GrowthValley's HR panel (/hr): which pages and
// search sections it shows, the notification bell's count and My profile's dates.
// Run: node --test tests/hr-shell-parity.test.mts
import { test } from "node:test";
import assert from "node:assert/strict";
import { canOpenPath, hrPanelAllows, searchAreaAllowed } from "../src/lib/admin-access.ts";
import { freshApplications, unreadCount } from "../src/lib/admin-notifications.ts";
import { EMPTY_PROFILE, validateProfile } from "../src/lib/profile-validation.ts";

test("the HR panel has no Leads (GrowthValley: Leads says no access there)", () => {
  assert.equal(hrPanelAllows("/admin/leads"), false);
  assert.equal(hrPanelAllows("/admin/leads/abc"), false);
  assert.equal(hrPanelAllows("/admin/leads/export"), false);
  // the admin panel still has it for those who may open it
  assert.equal(canOpenPath("admin", undefined, "/admin/leads"), true);
  // System keeps My profile and Settings
  assert.equal(hrPanelAllows("/admin/profile"), true);
  assert.equal(hrPanelAllows("/admin/account"), true);
});

test("the HR panel's search finds candidates only, also for an admin", () => {
  for (const area of ["applications", "careers", "ai-interviews"]) assert.equal(searchAreaAllowed("admin", undefined, area, true), true, area);
  for (const area of ["leads", "users", "services", "blog", "team"]) assert.equal(searchAreaAllowed("admin", undefined, area, true), false, area);
  // the admin panel: everything an admin may open, users included
  assert.equal(searchAreaAllowed("admin", undefined, "leads"), true);
  assert.equal(searchAreaAllowed("admin", undefined, "users"), true);
  // a team member never searches users, nor a section they weren't given
  assert.equal(searchAreaAllowed("editor", ["careers"], "users"), false);
  assert.equal(searchAreaAllowed("editor", ["careers"], "applications", true), false);
  assert.equal(searchAreaAllowed("editor", ["careers", "applications"], "applications", true), true);
});

test("bell count: new applications come from the total, not just the listed ones", () => {
  const items = [
    { kind: "interview", unread: true },
    { kind: "application", unread: true },
    { kind: "application", unread: false },
    { kind: "reply", unread: true },
  ];
  assert.equal(unreadCount(items, 0), 3);
  assert.equal(unreadCount(items, 40), 42);
  assert.equal(unreadCount([], 0), 0);
  // read before the window began: every application in the window is new
  const windowStart = "2026-11-28";
  const before = Date.parse("2026-11-27T10:00:00+05:30");
  assert.equal(freshApplications(before, windowStart, 57, [1, 2, 3]), 57);
  // read inside the window: only the listed ones after that
  const seen = Date.parse("2026-11-29T10:00:00+05:30");
  assert.equal(freshApplications(seen, windowStart, 57, [seen - 1, seen + 1, seen + 2]), 2);
});

test("My profile: date of joining from 1950 up to one year from today", () => {
  const today = "2026-11-30";
  const at = (dateOfJoining: string) => validateProfile({ ...EMPTY_PROFILE, name: "Asha", dateOfJoining }, today).dateOfJoining;
  const msg = "Enter a date from 1950 up to one year from today.";
  assert.equal(at("2020-05-01"), undefined);
  assert.equal(at("2027-11-30"), undefined);
  assert.equal(at("2028-01-01"), msg);
  assert.equal(at("1949-12-31"), msg);
  assert.equal(at("2026-02-30"), msg);
  assert.equal(at(""), undefined);
});
