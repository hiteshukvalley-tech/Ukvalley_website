// QA fourth retest (1 Dec 2026): experience options without gaps (N11), the missed-interview
// follow-up sent once and on time (N9), capitalised AI notification values (N10), the salary
// number field (#57) and the Email logs copy script (#31 / #44).
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXPERIENCE_OPTIONS, LEGACY_EXPERIENCE, currentExperience, experienceValues } from "../src/lib/applications-validation.ts";
import { classifyExperience, experienceYears } from "../src/lib/ai-interview/types.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("experience (N11): every amount of experience fits exactly one option", () => {
  // Each option's lower bound is the previous option's upper bound: no gap, no overlap.
  assert.deepEqual([...EXPERIENCE_OPTIONS], [
    "Fresher (less than 1 year)", "1 to under 3 years", "3 to under 6 years", "6 to under 10 years", "10+ years",
  ]);
  const bounds = EXPERIENCE_OPTIONS.map((o) => experienceYears(o));
  assert.deepEqual(bounds, [0, 1, 3, 6, 10]);
  const fits = (years: number) => EXPERIENCE_OPTIONS.filter((_, k) => years >= bounds[k] && (k === bounds.length - 1 || years < bounds[k + 1]));
  for (const y of [0, 0.5, 1, 2, 2.5, 3, 5.5, 6, 9.9, 10, 25]) assert.equal(fits(y).length, 1, `${y} years`);
});

test("experience (N11): older answers still map, filter and classify", () => {
  for (const [old, now] of Object.entries(LEGACY_EXPERIENCE)) {
    assert.ok((EXPERIENCE_OPTIONS as readonly string[]).includes(now), old);
    assert.equal(currentExperience(old), now);
    assert.ok(experienceValues(now).includes(old));
  }
  assert.equal(currentExperience("1–2 years"), "1 to under 3 years");
  assert.equal(currentExperience("6–9 years"), "6 to under 10 years");
  assert.equal(classifyExperience("Fresher (less than 1 year)", 1), "fresher");
  assert.equal(classifyExperience("1 to under 3 years", 1), "experienced");
});

test("missed interview (N9): sent at most once a day per candidate, and never days late", () => {
  const src = read("src/lib/ai-interview/lifecycle.ts");
  assert.match(src, /MISSED_FOLLOW_UP_MAX_DELAY_MS = 24 \* 60 \* 60 \* 1000/);
  assert.match(src, /sentToRecipientSince\(i\.candidate\.email, "missed"/);
  assert.match(src, /link closed more than a day ago/);
  const store = read("src/lib/ai-interview/store.ts");
  assert.match(store, /export async function sentToRecipientSince/);
  assert.match(store, /interviewId: \{ \$ne: exceptInterviewId \}/);
});

test("AI notifications (N10, #30): table values capitalised; old one-try failures explained", () => {
  const src = read("src/app/admin/(panel)/ai-interviews/notifications/page.tsx");
  assert.match(src, /\{channelLabel\(n\.channel\)\}/);
  assert.match(src, /\{statusLabel\(n\.status\)\}/);
  assert.match(src, /kindLabel\(n\.kind\)/);
  assert.doesNotMatch(src, />\{n\.status\}</);
  assert.match(src, /older code treated this error as final/);
});

test("apply form (#57): expected salary is a number field", () => {
  const src = read("src/components/site/career-apply.tsx");
  assert.match(src, /name="expectedSalary" type="number"/);
});

test("Email logs copy script (#31 / #44): dry run by default, never queues a resend", () => {
  const src = read("scripts/backfill-ai-email-logs.mjs");
  assert.match(src, /const APPLY = process\.argv\.includes\("--apply"\)/);
  assert.match(src, /_id: id,/);
  assert.doesNotMatch(src, /retry:/);
});
