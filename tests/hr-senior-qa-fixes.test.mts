// HR senior-QA sweep (2 Dec 2026): fixes found by crawling the HR panel as an HR user.
// Run: node --test tests/hr-senior-qa-fixes.test.mts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { toCareerValues } from "../src/lib/careers-validation.ts";

test("job opening editor: an opening missing its lists (older or imported) opens instead of crashing", () => {
  // As stored by an import / older version: no perks, no hiring process, no responsibilities or requirements.
  const bare = {
    role: "QA Engineer", slug: "qa-engineer", location: "Remote", type: "Full-time", mode: "Remote",
    experienceMin: 2, postedAt: "2026-12-02", summary: "Tests things.", published: true, order: 0,
  } as unknown as Parameters<typeof toCareerValues>[0];
  const v = toCareerValues(bare);
  assert.equal(v.responsibilities, "");
  assert.equal(v.requirements, "");
  assert.equal(v.perks, "");
  assert.equal(v.hiringProcess, "");
  assert.equal(v.role, "QA Engineer");
});

test("candidate reschedule: only the reasons written for the candidate are shown to them", () => {
  const route = readFileSync(new URL("../src/app/interview/[token]/api/[action]/route.ts", import.meta.url), "utf8");
  const block = route.slice(route.indexOf('case "reschedule"'), route.indexOf('case "extend"'));
  assert.match(block, /instanceof RescheduleError\) return fail\(e\.message/);
  assert.doesNotMatch(block, /fail\(e instanceof Error \? e\.message/);
  const tools = readFileSync(new URL("../src/lib/ai-interview/hr-tools.ts", import.meta.url), "utf8");
  const fn = tools.slice(tools.indexOf("export async function candidateReschedule"), tools.indexOf("// --- HR alerts"));
  assert.doesNotMatch(fn, /throw new Error\(/, "candidate-facing reasons use RescheduleError");
});

test("AI voice: paid text-to-speech requests are rate-limited per link and address", () => {
  const route = readFileSync(new URL("../src/app/interview/[token]/voice/[index]/route.ts", import.meta.url), "utf8");
  assert.match(route, /makeLimiter\(/);
  assert.match(route, /fail\(429/);
});
