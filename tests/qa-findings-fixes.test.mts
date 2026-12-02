// Fixes from the end-to-end QA sheet (1 Dec 2026): name and phone checks and tidying, the
// "skips the selection step" confirm, résumé names said twice, and meta description length.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { oneExtension, readApplication, tidyName, tidyPhone, validateApplication, type ApplicationInput } from "../src/lib/applications-validation.ts";
import { validatePhone } from "../src/lib/contact-validation.ts";
import { skipsSelection } from "../src/lib/hiring-rules.ts";
import { fitDescription } from "../src/lib/meta-description.ts";

// A blank application (every field present) with the fields a test sets.
const input = (v: Partial<ApplicationInput>): ApplicationInput => ({ ...readApplication(new FormData()), ...v });
const nameError = (name: string) => validateApplication(input({ name })).name;

test("apply form: the full name takes letters only (any script), not digits or symbols", () => {
  assert.ok(nameError("1234 @@"), "digits and symbols refused");
  assert.ok(nameError("Asha 2"), "a digit refused");
  for (const ok of ["Asha Rao", "Ravi K. Sharma", "D'Souza", "Anne-Marie", "आशा राव"]) assert.equal(nameError(ok), undefined, ok);
});

test("apply form: a too-short location says so, an empty one asks for it", () => {
  assert.match(validateApplication(input({ name: "Asha Rao", location: "x" })).location ?? "", /too short/);
  assert.match(validateApplication(input({ name: "Asha Rao", location: "" })).location ?? "", /enter your current location/);
});

test("apply form: numbers outside India are accepted with their country code, and the message says how", () => {
  assert.equal(validatePhone("+44 7700 900123"), undefined);
  assert.equal(validatePhone("+1 415 555 0100"), undefined);
  assert.match(validatePhone("7700900123456") ?? "", /country code/);
});

test("saved tidy: names typed all small or all capital get capitals, mixed ones stay", () => {
  assert.equal(tidyName("sakshi bhansali"), "Sakshi Bhansali");
  assert.equal(tidyName("RAVI  KUMAR"), "Ravi Kumar");
  assert.equal(tidyName("anne-marie d'souza"), "Anne-Marie D'Souza");
  assert.equal(tidyName("McKenzie de Souza"), "McKenzie de Souza");
});

test("saved tidy: Indian mobiles in one format, other countries as typed", () => {
  for (const p of ["9265438214", "+91 84217-52966".replace("84217-52966", "92654-38214"), "+919265438214", "09265438214", "92654 38214"]) assert.equal(tidyPhone(p), "+91 9265438214", p);
  assert.equal(tidyPhone("+44 7700  900123"), "+44 7700 900123");
});

test("status order: an offer or joining status for someone never Selected asks first", () => {
  assert.equal(skipsSelection("new", "not-joined"), true);
  assert.equal(skipsSelection("shortlisted", "offer-issued"), true);
  assert.equal(skipsSelection("selected", "offer-issued"), false);
  assert.equal(skipsSelection("offer-issued", "hired"), false);
  assert.equal(skipsSelection("new", "rejected"), false);
});

test("résumé names: an extension said twice becomes one", () => {
  assert.equal(oneExtension("Hitesh_Chaudhari_Resume.pdf.pdf"), "Hitesh_Chaudhari_Resume.pdf");
  assert.equal(oneExtension("cv.DOCX.docx"), "cv.DOCX");
  assert.equal(oneExtension("resume.pdf"), "resume.pdf");
  assert.equal(oneExtension("my.pdf.notes.pdf"), "my.pdf.notes.pdf");
});

test("meta descriptions: at most 160 characters, cut at a word with an ellipsis", () => {
  const long = "Ukvalley builds custom software, CRM, ERP and mobile apps for growing businesses across India, with dedicated teams, fixed-price projects and long-term support for every client we serve.";
  const d = fitDescription(long)!;
  assert.ok(d.length <= 160, String(d.length));
  assert.ok(d.endsWith("…"));
  assert.ok(long.startsWith(d.slice(0, -1)));
  assert.equal(fitDescription("Short and fine."), "Short and fine.");
  assert.equal(fitDescription(""), undefined);
});
