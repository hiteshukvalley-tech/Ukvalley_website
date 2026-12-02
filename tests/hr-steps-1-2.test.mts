// HR hiring steps 1-2 parity with GrowthValley: job text cleaning, links without https://,
// résumé checks, the applications export (limits, Excel, PDF, file names, open applications
// last), signed résumé links, the AI filters of the applicant lists and Word previews.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { cleanAiJobFields, cleanJob, cleanJobList, cleanJobText, stripBullet, stripMarkdown } from "../src/lib/job-text.ts";
import { readApplication, resumeError, resumeKind, validateApplication, withHttps, RESUME_MAX_BYTES } from "../src/lib/applications-validation.ts";
import {
  EXPORT_MAX, buildPdf, buildXlsx, exportFileName, sheetText, toExportRows, tooManyMessage, XLSX_HEADERS, type ExportInput,
} from "../src/lib/applications-export.ts";
import { OPEN_APPLICATION, isOpenApplication } from "../src/lib/careers-shared.ts";
import { aiBadgeText, aiParams, aiResultText, describeAiFilters, readAiFilters, recordingText, type AiSummary } from "../src/lib/applications-ai-shared.ts";
import { cleanLinks } from "../src/lib/resume-preview.ts";

test("job text: bullets, numbers, markdown and heading lines are removed", () => {
  assert.equal(stripBullet("1. - Build APIs"), "Build APIs");
  assert.equal(stripBullet("• 2) Ship it"), "Ship it");
  assert.equal(stripBullet("B. Com or M. Sc"), "B. Com or M. Sc", "uppercase degree letters stay");
  assert.equal(stripBullet("3+ years of React"), "3+ years of React", "a number that is content stays");
  assert.equal(stripMarkdown("## **Bold** and `code` and *it*"), "Bold and code and it");
  assert.deepEqual(cleanJobList(["Key Responsibilities:", "- **Own** the roadmap", "", "ii. Mentor juniors"]), ["Own the roadmap", "Mentor juniors"]);
  assert.deepEqual(cleanJobList(["React.", "Node.js;", "Skills"], "skills"), ["React", "Node.js"]);
  assert.equal(cleanJobText("  **Senior**   developer \n role "), "Senior developer role");
  assert.equal(cleanJobText("About the role\n- We build products.\n\n* You ship them.", { multiline: true }), "We build products.\nYou ship them.");
  const job = cleanJob({ role: "**React** Developer", responsibilities: ["1. Code", "Requirements"], hiringProcess: [{ title: "x", desc: "y" }], about: "• a\n• b" });
  assert.equal(job.role, "React Developer");
  assert.deepEqual(job.responsibilities, ["Code"]);
  assert.deepEqual(job.hiringProcess, [{ title: "x", desc: "y" }], "the hiring steps (objects) are kept");
  assert.equal(job.about, "a\nb");
  assert.deepEqual(cleanAiJobFields({ summary: "## About\n**We** hire", perks: "- Laptop\n- Insurance", department: "**Engineering**" }), {
    summary: "About\nWe hire",
    perks: "Laptop\nInsurance",
    department: "Engineering",
  });
});

test("portfolio / LinkedIn: a link without https:// gets it and passes", () => {
  assert.equal(withHttps("linkedin.com/in/asha"), "https://linkedin.com/in/asha");
  assert.equal(withHttps("www.asha.dev"), "https://www.asha.dev");
  assert.equal(withHttps("http://asha.dev"), "http://asha.dev");
  assert.equal(withHttps("not a link"), "not a link");
  const form = new FormData();
  form.set("portfolio", "linkedin.com/in/asha");
  assert.equal(readApplication(form).portfolio, "https://linkedin.com/in/asha");
  form.set("portfolio", "https://");
  assert.equal(readApplication(form).portfolio, "");
  const base = { ...readApplication(new FormData()), portfolio: "hello there" };
  assert.match(validateApplication(base).portfolio ?? "", /full link starting with https/);
});

test("resume: PDF or DOCX up to 5 MB, checked by its first bytes", () => {
  assert.equal(RESUME_MAX_BYTES, 5 * 1024 * 1024);
  assert.equal(resumeError(null), "Please upload your resume (PDF or DOCX).");
  assert.equal(resumeError({ name: "cv.txt", size: 10 }), "Resume must be a PDF or DOCX file.");
  // QA #59: old Word .doc files can't be previewed by HR, so the form refuses them.
  assert.match(resumeError({ name: "cv.doc", size: 10 }) ?? "", /\.doc files aren't accepted/);
  assert.equal(resumeError({ name: "cv.docx", size: 10 }), undefined);
  assert.match(resumeError({ name: "cv.pdf", size: RESUME_MAX_BYTES + 1 }) ?? "", /5 MB or smaller/);
  const pdf = new TextEncoder().encode("%PDF-1.7 rest");
  const zip = Uint8Array.from([0x50, 0x4b, 3, 4, 0, 0]);
  const ole = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]);
  assert.deepEqual(resumeKind("a.pdf", pdf), { ext: ".pdf", mime: "application/pdf" });
  assert.equal((resumeKind("a.docx", zip) as { mime: string }).mime, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.match((resumeKind("a.doc", ole) as { error: string }).error, /\.doc files aren't accepted/);
  assert.deepEqual(resumeKind("a.docx", pdf), { error: "That file isn't a valid DOCX. Please upload your resume as a PDF or DOCX file." });
});

const ai: AiSummary = {
  id: "iv1", status: "completed", scoring: "ready", score: 72, passing: 60, result: "pass", recommendation: "recommended", decision: "next_round",
  needsReview: true, startsAt: null, recording: { parts: 2, segments: [0, 1], durationMs: 754_000, bytes: 1000 },
};

test("AI filters: only known values from the address, texts as GrowthValley", () => {
  assert.deepEqual(readAiFilters({ aiMin: "70", aiResult: "pass", aiRecording: "has", sort: "ai_score" }), { aiMin: "70", aiResult: "pass", aiRecording: "has", sort: "ai_score" });
  assert.deepEqual(readAiFilters({ aiMin: "abc", aiResult: "x", aiRecording: "y", sort: "z" }), { aiMin: "", aiResult: "", aiRecording: "", sort: "" });
  assert.equal(readAiFilters({ aiMin: "0" }).aiMin, "", "0 means any");
  assert.equal(readAiFilters({ aiMin: "250" }).aiMin, "100");
  assert.deepEqual(aiParams({ aiMin: "70", aiResult: "", sort: "ai_score" }), { aiMin: "70", sort: "ai_score" });
  assert.deepEqual(describeAiFilters({ aiMin: "70", aiResult: "fail", aiRecording: "none", sort: "ai_score" }), [
    "AI score: at least 70", "AI result: Below passing", "Recording: No recording", "Sorted by highest AI score",
  ]);
  assert.equal(aiResultText(ai), "Above passing · HR: Next round · Needs review");
  assert.equal(aiResultText(null), "No AI interview");
  assert.equal(aiResultText({ ...ai, result: null, score: null, scoring: "running", decision: null, needsReview: false }), "Scoring");
  assert.equal(recordingText(ai), "Yes, 12:34 (2 parts)");
  assert.equal(recordingText({ ...ai, recording: null }), "No recording");
  assert.equal(aiBadgeText(ai), "AI 72/100");
  assert.equal(aiBadgeText({ ...ai, score: null, result: null, scoring: null, status: "scheduled" }), "AI interview sent");
});

const app = (over: Partial<ExportInput> = {}): ExportInput => ({
  id: "3f9a1c2b-1111-2222-3333-444455556666", name: "Asha", email: "asha@example.com", phone: "9876543210", position: "Dev", status: "new",
  location: "Nashik", experience: "2–4 years", joiningDate: "2026-12-15", source: "LinkedIn", portfolio: "https://asha.dev", coverLetter: "Hi", note: "",
  createdAt: new Date("2026-11-20T10:00:00Z"), resume: { name: "cv.pdf" }, ai, ...over,
});

test("export: limits, file names, open applications last, missing résumés", () => {
  assert.equal(EXPORT_MAX, 5000);
  assert.equal(tooManyMessage(5200), "5200 applications match: too many for one file (up to 5000). Choose fewer job roles or a date range.");
  assert.equal(exportFileName("2026-11-30", "xlsx"), "job-applications-2026-11-30.xlsx");
  assert.equal(exportFileName("2026-11-30", "pdf", ["React / Next.js Developer"]), "job-applications-react-next-js-developer-2026-11-30.pdf");
  assert.equal(exportFileName("2026-11-30", "pdf", ["A", "B"]), "job-applications-2026-11-30.pdf");
  assert.equal(sheetText("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(sheetText("+91 98765 43210"), "+91 98765 43210");
  assert.ok(isOpenApplication("open application") && !isOpenApplication("Dev"));
  const rows = toExportRows(
    [app({ id: "aaaaaaaa-0000", position: OPEN_APPLICATION }), app({ id: "bbbbbbbb-0000" }), app({ id: "cccccccc-0000", resume: { name: "lost.pdf" } })],
    { baseUrl: "https://ukvalley.com/", stored: new Set(["aaaaaaaa-0000", "bbbbbbbb-0000"]), resumeUrl: (id) => `https://ukvalley.com/careers/resume/${id}?t=x` }
  );
  assert.deepEqual(rows.map((r) => r.ref), ["UKV-BBBBBBBB", "UKV-CCCCCCCC", "UKV-AAAAAAAA"], "the open application goes last");
  assert.equal(rows[2].open, true);
  assert.equal(rows[0].resumeUrl, "https://ukvalley.com/careers/resume/bbbbbbbb-0000?t=x");
  assert.equal(rows[1].resumeMissing, true);
  assert.equal(rows[1].resumeUrl, "");
  assert.equal(rows[0].appUrl, "https://ukvalley.com/admin/applications/bbbbbbbb-0000");
  assert.equal(rows[0].aiScore, 72);
  assert.equal(rows[0].aiRecording, "Yes, 12:34 (2 parts)");
});

const meta = { company: "Ukvalley Technologies", by: "hr@ukvalley.com", filters: [["Job roles", "All roles"]] as [string, string][], linksUntil: new Date("2026-12-07T10:00:00Z") };

test("export: Excel with a frozen header, filters, link cells and a Summary sheet", async () => {
  const rows = toExportRows([app(), app({ id: "dddddddd-0000", name: "=cmd", resume: { name: "" } })], {
    baseUrl: "https://ukvalley.com", stored: new Set(["3f9a1c2b-1111-2222-3333-444455556666"]), resumeUrl: (id) => `https://ukvalley.com/careers/resume/${id}?t=x`,
  });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildXlsx(rows, meta)) as unknown as ArrayBuffer);
  const ws = wb.getWorksheet("Applications")!;
  assert.deepEqual((ws.getRow(1).values as unknown[]).slice(1), XLSX_HEADERS);
  assert.ok(XLSX_HEADERS.includes("AI score (0-100)") && XLSX_HEADERS.includes("AI interview recording"));
  assert.equal(ws.views[0].state, "frozen");
  assert.ok(ws.autoFilter);
  const resumeCol = XLSX_HEADERS.indexOf("Resume") + 1;
  const link = ws.getRow(2).getCell(resumeCol).value as { text: string; hyperlink: string };
  assert.equal(link.hyperlink, "https://ukvalley.com/careers/resume/3f9a1c2b-1111-2222-3333-444455556666?t=x");
  assert.equal(ws.getRow(3).getCell(resumeCol).value, "No resume");
  assert.equal(ws.getRow(3).getCell(3).value, "'=cmd", "formula-looking text is defused");
  assert.equal(ws.getRow(2).getCell(XLSX_HEADERS.indexOf("AI score (0-100)") + 1).value, 72);
  const sum = wb.getWorksheet("Summary")!;
  assert.equal(sum.getRow(1).getCell(1).value, "Ukvalley Technologies: job applications");
});

test("export: PDF on A3 landscape pages with clickable links and page numbers", () => {
  const many = Array.from({ length: 120 }, (_, i) => app({ id: `${String(i).padStart(8, "0")}-x` }));
  const rows = toExportRows(many, { baseUrl: "https://ukvalley.com", stored: new Set(many.map((a) => a.id)), resumeUrl: (id) => `https://ukvalley.com/careers/resume/${id}?t=x` });
  const pdf = buildPdf(rows, meta);
  const text = pdf.toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.match(text, /\/MediaBox \[0 0 1190\.55 841\.89\]/, "A3 landscape");
  assert.match(text, /\/URI \(https:\/\/ukvalley\.com\/careers\/resume\//);
  const pages = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(text)?.[1]);
  assert.ok(pages > 1, "many rows run onto more pages");
  assert.ok(buildPdf([], meta).toString("latin1").includes("%%EOF"), "an empty export still makes a file");
});

test("signed resume links: valid for 7 days, only for their application", async () => {
  process.env.AUTH_SECRET ??= "test-secret-test-secret-123";
  const { RESUME_LINK_DAYS, resumeToken, verifyResumeToken } = await import("../src/lib/resume-link.ts");
  assert.equal(RESUME_LINK_DAYS, 7);
  const now = Date.parse("2026-11-30T00:00:00Z");
  const t = resumeToken("app-1", now);
  assert.equal(verifyResumeToken(t, "app-1", now + 6 * 86_400_000), true);
  assert.equal(verifyResumeToken(t, "app-2", now), false);
  assert.equal(verifyResumeToken(t, "app-1", now + 8 * 86_400_000), false);
  assert.equal(verifyResumeToken(`${t}x`, "app-1", now), false);
  assert.equal(verifyResumeToken(undefined, "app-1", now), false);
});

test("word preview: only web / mail / phone links and inline pictures are kept", () => {
  const html = cleanLinks('<a href="javascript:alert(1)">x</a><a href="https://a.dev">y</a><img src="http://evil/x.png"><img src="data:image/png;base64,AAA">');
  assert.equal(html, '<a>x</a><a href="https://a.dev">y</a><img><img src="data:image/png;base64,AAA">');
});
