// Job editor parity with GrowthValley (careerValidator.js limits, slugify).
// Run: node --test tests/hr-jobs-parity.test.mts
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyCareerValues, validateCareer, type CareerValues } from "../src/lib/careers-validation.ts";
import { slugifyRole } from "../src/lib/careers-shared.ts";

const job = (over: Partial<CareerValues>): CareerValues => ({ ...emptyCareerValues(), role: "React Developer", slug: "react-developer", ...over });
const errorsOf = (v: CareerValues) => {
  const r = validateCareer(v, { requireSlug: true });
  return r.ok ? {} : r.errors;
};

test("location up to 120 characters and slug up to 140, as GrowthValley", () => {
  assert.equal(errorsOf(job({ location: "x".repeat(120) })).location, undefined);
  assert.match(errorsOf(job({ location: "x".repeat(121) })).location ?? "", /120 characters/);
  assert.equal(errorsOf(job({ slug: "a".repeat(140) })).slug, undefined);
  assert.match(errorsOf(job({ slug: "a".repeat(141) })).slug ?? "", /140 characters/);
});

test("open lists allow 2000 characters a line; About the role 20000 in all", () => {
  assert.equal(errorsOf(job({ responsibilities: "a".repeat(2000) })).responsibilities, undefined);
  assert.equal(errorsOf(job({ perks: "a".repeat(2001) })).perks, "Each line must be 2000 characters or fewer.");
  assert.equal(errorsOf(job({ summary: "word ".repeat(3000) })).summary, undefined);
  assert.match(errorsOf(job({ summary: "word ".repeat(4100) })).summary ?? "", /characters or fewer/);
});

test("a hiring stage line is up to 300 characters", () => {
  assert.equal(errorsOf(job({ hiringProcess: `Review | ${"a".repeat(280)}` })).hiringProcess, undefined);
  assert.equal(errorsOf(job({ hiringProcess: `Intro | ok\nReview | ${"a".repeat(300)}` })).hiringProcess, "Step 2: the line must be 300 characters or fewer.");
});

test("slugs drop accents and keep up to 120 characters", () => {
  assert.equal(slugifyRole("Résumé Café Lead"), "resume-cafe-lead");
  assert.equal(slugifyRole("a ".repeat(100)).length <= 120, true);
  assert.equal(slugifyRole("x".repeat(150)).length, 120);
});
