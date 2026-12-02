// Round 2 / manual interview parity with GrowthValley: the interviewer checks
// use GrowthValley's exact messages and phone rule (validators/careerValidator.js
// interviewerFields, validators/phone.js). Run: node --test tests/round2-parity-interviewers.test.mts
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateInterviewers } from "../src/lib/interview-team.ts";

const p = (name: string, email: string, phone = "") => ({ name, email, phone });

test("interviewer messages are GrowthValley's", () => {
  assert.deepEqual(validateInterviewers([p("", "")]), {
    "interviewers.0.name": "Enter the interviewer's name.",
    "interviewers.0.email": "Enter a valid email address (the calendar invite goes there).",
  });
  assert.deepEqual(validateInterviewers([p("A".repeat(101), "a@x.com")]), { "interviewers.0.name": "Name must be 100 characters or fewer." });
  assert.deepEqual(validateInterviewers([p("A", "a@x.com"), p("B", "a@x.com")]), { "interviewers.1.email": "This interviewer is already in the list." });
  const many = Array.from({ length: 11 }, (_, i) => p(`P${i}`, `p${i}@x.com`));
  assert.equal(validateInterviewers(many)["interview.interviewers"], "Add at most 10 interviewers.");
});

test("phone: optional, digits with + spaces hyphens brackets, 7 to 15 digits", () => {
  assert.deepEqual(validateInterviewers([p("A", "a@x.com", "+91 98765 43210")]), {});
  assert.deepEqual(validateInterviewers([p("A", "a@x.com", "(020) 1234-567")]), {});
  assert.equal(validateInterviewers([p("A", "a@x.com", "12345")])["interviewers.0.phone"], "Enter a valid phone number, or leave it empty.");
  assert.equal(validateInterviewers([p("A", "a@x.com", "call me")])["interviewers.0.phone"], "Enter a valid phone number, or leave it empty.");
});
