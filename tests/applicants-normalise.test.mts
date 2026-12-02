// Applicant data tidying and status order (QA retest, 1 Dec 2026): names / places, phone numbers,
// résumé file names said twice, and offer / joining statuses only after Selected.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { oneExtension, phoneKey, tidyName, tidyPhone } from "../src/lib/applications-validation.ts";
import { reachedStatuses, statusOrderError } from "../src/lib/hiring-rules.ts";
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, readPaging } from "../src/lib/pagination.ts";

test("names: small, capital and joined words are tidied; deliberate capitals stay", () => {
  const cases: [string, string][] = [
    ["sakshi bhansali", "Sakshi Bhansali"],
    ["AnshikaOjha", "Anshika Ojha"],
    ["UmeshKumar Jain", "Umesh Kumar Jain"],
    ["SWAPNIL GORAKH GAIKWAD", "Swapnil Gorakh Gaikwad"],
    ["sakshi BHANSALI", "Sakshi Bhansali"],
    ["  ravi   kumar ", "Ravi Kumar"],
    ["McKenzie de Souza", "McKenzie de Souza"],
    ["MacDonald", "MacDonald"],
    ["anne-marie d'souza", "Anne-Marie D'Souza"],
    ["Ravi K. Sharma", "Ravi K. Sharma"],
    ["आशा राव", "आशा राव"],
  ];
  for (const [typed, want] of cases) assert.equal(tidyName(typed), want, typed);
});

test("places: capitals and commas tidied, short abbreviations kept", () => {
  assert.equal(tidyName("NASHIK"), "Nashik");
  assert.equal(tidyName("nashik maharashtra"), "Nashik Maharashtra");
  assert.equal(tidyName("pune,Maharashtra"), "Pune, Maharashtra");
  assert.equal(tidyName("Gwalior, M.P."), "Gwalior, M.P.");
  assert.equal(tidyName("Pune, MH"), "Pune, MH");
  assert.equal(tidyName("TamilNadu"), "Tamil Nadu");
});

test("phones: every Indian mobile format becomes one; other countries keep working", () => {
  for (const typed of ["9876543210", "+919876543210", "+91 98765 43210", "+91 98765-43210", "+91-9876543210", "919876543210", "09876543210", "0091 98765 43210"]) {
    assert.equal(tidyPhone(typed), "+91 9876543210", typed);
  }
  assert.equal(tidyPhone("+1 416 555 0199"), "+1 416 555 0199");
  assert.equal(tidyPhone("+1  416 555  0199"), "+1 416 555 0199");
  assert.equal(tidyPhone("0044 7700 900123"), "+44 7700 900123");
  assert.equal(tidyPhone("12345"), "12345");
  // the same mobile, however it was typed
  assert.equal(phoneKey("+91 98765-43210"), phoneKey("9876543210"));
  assert.equal(phoneKey("123"), "");
});

test("résumé names: a doubled extension becomes one, a single one is kept", () => {
  assert.equal(oneExtension("Resume.pdf.pdf"), "Resume.pdf");
  assert.equal(oneExtension("Resume.pdf .pdf"), "Resume.pdf");
  assert.equal(oneExtension("Resume.PDF.pdf"), "Resume.PDF");
  assert.equal(oneExtension("cv.docx.docx.docx"), "cv.docx");
  assert.equal(oneExtension("cv.docx"), "cv.docx");
  assert.equal(oneExtension("my.pdf.notes.pdf"), "my.pdf.notes.pdf");
});

test("status order: offer and joining statuses only after Selected (server guard)", () => {
  const fresh = reachedStatuses({ status: "new" });
  assert.match(statusOrderError("not-joined", fresh) ?? "", /after “selected”/);
  assert.match(statusOrderError("hired", fresh) ?? "", /Set “selected” first/);
  assert.match(statusOrderError("offer-issued", reachedStatuses({ status: "shortlisted" })) ?? "", /selected/);
  assert.equal(statusOrderError("offer-issued", reachedStatuses({ status: "selected" })), null);
  assert.match(statusOrderError("offer-accepted", reachedStatuses({ status: "selected" })) ?? "", /offer-issued/);
  assert.equal(statusOrderError("offer-accepted", reachedStatuses({ status: "offer-issued" })), null);
  assert.equal(statusOrderError("not-joined", reachedStatuses({ status: "offer-accepted" })), null);
  // Selected earlier in the history counts (e.g. moved to On Hold since).
  assert.equal(statusOrderError("hired", reachedStatuses({ status: "on-hold", statusHistory: [{ from: "selected", to: "on-hold" }] })), null);
  // Already in that status: nothing to refuse; other statuses are free.
  assert.equal(statusOrderError("not-joined", reachedStatuses({ status: "not-joined" })), null);
  assert.equal(statusOrderError("rejected", fresh), null);
  assert.match(statusOrderError("not-joined", fresh, (s) => (s === "selected" ? "Selected" : "Did Not Join")) ?? "", /“Did Not Join” can only be set after “Selected”/);
});

test("rows per page: one shared set (25 / 50 / 100) for every list", () => {
  assert.deepEqual([...PAGE_SIZES], [25, 50, 100]);
  assert.equal(DEFAULT_PAGE_SIZE, 25);
  assert.equal(readPaging(undefined, "28").pageSize, 25);
  assert.equal(readPaging("2", "50").pageSize, 50);
});
