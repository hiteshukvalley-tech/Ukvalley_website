import { toCsv } from "./ai-interview/csv.ts";
import { applicationRef } from "./application-status-emails.ts";
import { applicationStatusLabel, isInterviewStatus, type ApplicationStatus } from "./applications-validation.ts";
import { OPEN_APPLICATION, formatPostedDate, isOpenApplication } from "./careers-shared.ts";
import { inr } from "./salary-fit.ts";
import ExcelJS from "exceljs";
import { buildTablePdf, type PdfColumn } from "./applications-pdf.ts";
import { aiResultText, recordingText, type AiSummary } from "./applications-ai-shared.ts";

// Export of applications (as GrowthValley's applicationExportService): an Excel workbook
// (frozen header, filters, link cells, a Summary sheet) or a PDF table (A3 landscape) with every
// detail of each applicant, the latest AI interview, a signed resume link (works without signing
// in for RESUME_LINK_DAYS days) and a link to the application in the panel. Pure apart from
// exceljs, so it can be unit-tested; the route reads the rows. (applicationsCsv is the older CSV
// file, kept for tools that still read it.)

/** Most rows in one file. */
export const EXPORT_MAX = 5000;

/** The fields one row needs (an Application, loosely). */
export type ExportApplication = {
  id: string;
  name: string;
  email: string;
  phone: string;
  position: string;
  status: ApplicationStatus;
  location: string;
  experience: string;
  currentCompany?: string;
  noticePeriod?: string;
  currentSalary?: string;
  expectedSalary?: string;
  expectedSalaryPeriod?: "month" | "year";
  salaryFit?: "within" | "above_accepted";
  salaryCapAccepted?: number;
  experienceSummary?: string;
  expectations?: string;
  skills?: string;
  education?: string;
  joiningDate: string;
  source: string;
  portfolio: string;
  coverLetter: string;
  note: string;
  createdAt: Date;
  resume: { name: string };
  statusEmails?: { status: ApplicationStatus; details?: Record<string, string>; sentAt: Date }[];
  interviewCancelled?: { at: Date; reason?: string };
};

export const EXPORT_COLUMNS = [
  "#", "Application ID", "Name", "Email", "Phone", "Position applied", "Status", "Current location", "Experience",
  "Current company", "Notice period", "Current salary", "Expected salary", "Salary fit", "Their experience", "Their expectations",
  "Key skills", "Education", "Expected joining", "Heard about us via", "Portfolio / LinkedIn", "Applied on (India time)",
  "Interview", "Cover letter", "Internal notes", "Resume", "Application in panel",
] as const;

const when = (d: Date) =>
  new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

/** "12 Oct 2026, 03:30 PM · Online · https://meet…" (cancelled: says so), or "". */
export function interviewText(a: Pick<ExportApplication, "statusEmails" | "interviewCancelled">): string {
  const last = [...(a.statusEmails ?? [])].reverse().find((e) => isInterviewStatus(e.status) && e.details?.interviewDate?.trim());
  if (!last?.details) return "";
  const x = last.details;
  const m = /^(\d{1,2}):(\d{2})$/.exec((x.interviewTime ?? "").trim());
  const time = m ? `${String(((Number(m[1]) + 11) % 12) + 1).padStart(2, "0")}:${m[2]} ${Number(m[1]) < 12 ? "AM" : "PM"}` : "";
  const parts = [`${formatPostedDate(x.interviewDate.trim())}${time ? `, ${time}` : ""}`, x.interviewMode, x.interviewVenue].map((p) => (p ?? "").trim()).filter(Boolean);
  const cancelled = a.interviewCancelled && new Date(a.interviewCancelled.at).getTime() >= new Date(last.sentAt).getTime();
  return `${parts.join(" · ")}${cancelled ? ` (cancelled${a.interviewCancelled?.reason ? `: ${a.interviewCancelled.reason}` : ""})` : ""}`;
}

const fitText = (a: ExportApplication) =>
  a.salaryFit === "within"
    ? "Within the role's range"
    : a.salaryFit === "above_accepted"
      ? `Above the maximum: accepted up to ${inr(a.salaryCapAccepted ?? 0)} per ${a.expectedSalaryPeriod === "month" ? "month" : "year"}`
      : "";

/** The CSV text. `baseUrl`: the admin panel's address (resume and application links need a sign-in). */
export function applicationsCsv(rows: readonly ExportApplication[], baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return toCsv([
    [...EXPORT_COLUMNS],
    ...rows.map((a, i) => [
      i + 1,
      applicationRef(a.id),
      a.name,
      a.email,
      a.phone,
      a.position,
      applicationStatusLabel[a.status] ?? a.status,
      a.location,
      a.experience,
      a.currentCompany ?? "",
      a.noticePeriod ?? "",
      a.currentSalary ?? "",
      a.expectedSalary ?? "",
      fitText(a),
      a.experienceSummary ?? "",
      a.expectations ?? "",
      a.skills ?? "",
      a.education ?? "",
      a.joiningDate ? formatPostedDate(a.joiningDate) : "",
      a.source,
      a.portfolio,
      when(a.createdAt),
      interviewText(a),
      a.coverLetter,
      a.note,
      a.resume?.name ? `${base}/admin/applications/${a.id}/resume` : "No resume",
      `${base}/admin/applications/${a.id}`,
    ]),
  ]);
}

// ---------- Excel and PDF (as GrowthValley) ----------

export const EXPORT_FORMATS = ["xlsx", "pdf"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const isExportFormat = (v: unknown): v is ExportFormat => v === "xlsx" || v === "pdf";

/** The 400 text when more applications match than one file holds. */
export const tooManyMessage = (n: number) =>
  `${n} applications match: too many for one file (up to ${EXPORT_MAX}). Choose fewer job roles or a date range.`;

/** Spreadsheet ("formula") injection guard: text that starts like a formula gets an apostrophe. */
const FORMULA_START = /^(?:[=@\t\r]|[+-](?=[^\d\s.]))/;
export const sheetText = (v: unknown) => (typeof v === "string" && FORMULA_START.test(v) ? `'${v}` : v);

const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(String(s ?? ""));

export type ExportInput = ExportApplication & { ai?: AiSummary | null };

/** One row of the file. */
export type ExportRow = {
  n: number; ref: string; name: string; email: string; phone: string; position: string; open: boolean; status: string;
  aiScore: number | null; aiResult: string; aiRecording: string;
  location: string; experience: string; currentCompany: string; noticePeriod: string; currentSalary: string; expectedSalary: string; salaryFit: string;
  experienceSummary: string; expectations: string; skills: string; education: string;
  joining: string; source: string; portfolio: string; applied: Date; interview: string; coverLetter: string; notes: string;
  resumeName: string; resumeMissing: boolean; resumeUrl: string; appUrl: string;
};

/**
 * Open applications go last (as in the role summary); the rest keep their order.
 * `resumeUrl(id)`: the signed public resume link; `stored`: ids whose resume file really exists.
 */
export function toExportRows(apps: readonly ExportInput[], o: { baseUrl: string; resumeUrl: (id: string) => string; stored: Set<string> }): ExportRow[] {
  const base = o.baseUrl.replace(/\/+$/, "");
  const sorted = [...apps.filter((a) => !isOpenApplication(a.position)), ...apps.filter((a) => isOpenApplication(a.position))];
  return sorted.map((a, i) => {
    const hasFile = !!a.resume?.name;
    const stored = hasFile && o.stored.has(a.id);
    return {
      n: i + 1,
      ref: applicationRef(a.id),
      name: a.name ?? "",
      email: a.email ?? "",
      phone: a.phone ?? "",
      position: a.position ?? "",
      open: isOpenApplication(a.position),
      status: applicationStatusLabel[a.status] ?? a.status ?? "",
      aiScore: a.ai?.score ?? null,
      aiResult: aiResultText(a.ai ?? null),
      aiRecording: recordingText(a.ai ?? null),
      location: a.location ?? "",
      experience: a.experience ?? "",
      currentCompany: a.currentCompany ?? "",
      noticePeriod: a.noticePeriod ?? "",
      currentSalary: a.currentSalary ?? "",
      expectedSalary: a.expectedSalary ?? "",
      salaryFit: fitText(a),
      experienceSummary: a.experienceSummary ?? "",
      expectations: a.expectations ?? "",
      skills: a.skills ?? "",
      education: a.education ?? "",
      joining: a.joiningDate ?? "",
      source: a.source ?? "",
      portfolio: a.portfolio ?? "",
      applied: new Date(a.createdAt),
      interview: interviewText(a),
      coverLetter: a.coverLetter ?? "",
      notes: a.note ?? "",
      resumeName: hasFile ? a.resume.name : "",
      resumeMissing: hasFile && !stored,
      resumeUrl: stored ? o.resumeUrl(a.id) : "",
      appUrl: `${base}/admin/applications/${a.id}`,
    };
  });
}

const IST_MS = 330 * 60 * 1000;
const fmt = (d: Date | string, withTime = false) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hour12: true } : {}),
  })
    .format(new Date(d))
    .replace(/\b(am|pm)\b/, (m) => m.toUpperCase());

/** What was exported, by whom, with which filters. */
export type ExportMeta = { company: string; by: string; filters: [string, string][]; linksUntil: Date };

type Kind = "text" | "wrap" | "number" | "date" | "datetime" | "url" | "resume" | "app";
const XLSX_COLUMNS: [string, string, number, Kind?][] = [
  ["n", "#", 6], ["ref", "Application ID", 15], ["name", "Name", 24], ["email", "Email", 30], ["phone", "Phone", 17],
  ["position", "Position applied", 28], ["status", "Status", 24], ["aiScore", "AI score (0-100)", 12, "number"],
  ["aiResult", "AI result", 26, "wrap"], ["aiRecording", "AI interview recording", 16], ["location", "Current location", 20],
  ["experience", "Experience", 18], ["currentCompany", "Current company", 22], ["noticePeriod", "Notice period", 15],
  ["currentSalary", "Current salary", 16], ["expectedSalary", "Expected salary", 16], ["salaryFit", "Salary fit", 22, "wrap"],
  ["experienceSummary", "Their experience", 40, "wrap"], ["expectations", "Their expectations", 40, "wrap"],
  ["skills", "Key skills", 30, "wrap"], ["education", "Education", 26, "wrap"],
  ["joining", "Expected joining", 16, "date"], ["source", "Heard about us via", 24], ["portfolio", "Portfolio / LinkedIn", 32, "url"],
  ["applied", "Applied on (India time)", 22, "datetime"], ["interview", "Interview", 34, "wrap"], ["coverLetter", "Cover letter", 60, "wrap"],
  ["notes", "Internal notes", 40, "wrap"], ["resume", "Resume", 30, "resume"], ["app", "Application in panel", 20, "app"],
];
export const XLSX_HEADERS = XLSX_COLUMNS.map((c) => c[1]);
const LINK_FONT = { color: { argb: "FF1D4ED8" }, underline: true } as const;
// Excel dates have no time zone: shifted so they show India time.
const istDate = (d: Date | string) => new Date(new Date(d).getTime() + IST_MS);

/** The Excel workbook: "Applications" (frozen header, filters, link cells) and "Summary". */
export async function buildXlsx(rows: ExportRow[], meta: ExportMeta): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = `${meta.company} admin panel`;
  wb.created = new Date();
  const ws = wb.addWorksheet("Applications", { views: [{ state: "frozen", ySplit: 1, xSplit: 3 }] });
  ws.columns = XLSX_COLUMNS.map(([key, header, width]) => ({ key, header, width }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F1115" } };
  head.alignment = { vertical: "middle" };
  head.height = 22;

  for (const r of rows) {
    const row = ws.addRow({});
    const rec = r as unknown as Record<string, unknown>;
    XLSX_COLUMNS.forEach(([key, , , kind = "text"], c) => {
      const cell = row.getCell(c + 1);
      const v = rec[key];
      if (kind === "date") {
        if (r.joining) {
          cell.value = istDate(`${r.joining}T00:00:00+05:30`);
          cell.numFmt = "dd mmm yyyy";
        }
      } else if (kind === "number") {
        if (typeof v === "number" && Number.isFinite(v)) cell.value = v;
      } else if (kind === "datetime") {
        cell.value = istDate(r.applied);
        cell.numFmt = "dd mmm yyyy hh:mm AM/PM";
      } else if (kind === "url") {
        const t = String(v ?? "");
        if (t) {
          cell.value = isUrl(t) ? { text: t, hyperlink: t } : (sheetText(t) as string);
          if (isUrl(t)) cell.font = LINK_FONT;
        }
      } else if (kind === "resume") {
        if (r.resumeUrl) {
          cell.value = { text: `Open resume (${r.resumeName})`, hyperlink: r.resumeUrl };
          cell.font = LINK_FONT;
        } else cell.value = r.resumeMissing ? `File missing (${r.resumeName}): upload it again in the panel` : "No resume";
      } else if (kind === "app") {
        cell.value = { text: "Open application", hyperlink: r.appUrl };
        cell.font = LINK_FONT;
      } else {
        cell.value = sheetText(v ?? "") as string | number;
      }
      cell.alignment = { vertical: "top", wrapText: kind === "wrap" };
    });
  }
  if (!rows.length) ws.addRow({ name: "No applications match these filters." });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: XLSX_COLUMNS.length } };

  const sum = wb.addWorksheet("Summary");
  sum.columns = [{ width: 28 }, { width: 60 }];
  sum.addRow([`${meta.company}: job applications`]).font = { bold: true, size: 14 };
  sum.addRow([]);
  const lines: [string, string | number][] = [["Exported on", `${fmt(new Date(), true)} (India time)`], ["Exported by", meta.by], ["Applications", rows.length], ...meta.filters];
  for (const l of lines) sum.addRow(l).getCell(1).font = { bold: true };
  const links = sum.addRow(["Resume links", `Open the resume without signing in until ${fmt(meta.linksUntil, true)}. Share this file only with people allowed to see applicants' details.`]);
  links.getCell(1).font = { bold: true };
  links.getCell(2).alignment = { wrapText: true };
  const counts = (key: "position" | "status") => [...rows.reduce((m, r) => m.set(r[key], (m.get(r[key]) ?? 0) + 1), new Map<string, number>())];
  for (const [label, key] of [["By job role", "position"], ["By status", "status"]] as const) {
    sum.addRow([]);
    sum.addRow([label, "Applications"]).font = { bold: true };
    for (const [k, n] of counts(key)) sum.addRow([sheetText(k) as string, n]);
  }
  sum.getColumn(2).alignment = { horizontal: "left", vertical: "top", wrapText: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

const PDF_COLUMNS: PdfColumn<ExportRow>[] = [
  { h: "#", w: 20, cell: (r) => [{ text: String(r.n), muted: true }] },
  { h: "Applicant", w: 92, cell: (r) => [{ text: r.name, bold: true }, { text: r.ref, muted: true }] },
  { h: "Contact", w: 118, cell: (r) => [{ text: r.email }, { text: r.phone }] },
  { h: "Position applied", w: 88, cell: (r) => [{ text: r.position }] },
  { h: "Status", w: 66, cell: (r) => [{ text: r.status, bold: true }] },
  {
    h: "AI interview",
    w: 66,
    cell: (r) => [
      typeof r.aiScore === "number" && { text: `${r.aiScore}/100`, bold: true },
      { text: r.aiResult, muted: typeof r.aiScore !== "number" },
      r.aiRecording && { text: `Recording: ${r.aiRecording}`, muted: true },
    ],
  },
  { h: "Location", w: 66, cell: (r) => [{ text: r.location }] },
  { h: "Experience", w: 56, cell: (r) => [{ text: r.experience }] },
  {
    h: "Company / notice / salary",
    w: 92,
    cell: (r) => [
      r.currentCompany && { text: `Company: ${r.currentCompany}` },
      r.noticePeriod && { text: `Notice: ${r.noticePeriod}` },
      r.currentSalary && { text: `Current: ${r.currentSalary}` },
      r.expectedSalary && { text: `Expected: ${r.expectedSalary}` },
    ],
  },
  { h: "Applied / joining", w: 82, cell: (r) => [{ text: `Applied: ${fmt(r.applied, true)}` }, r.joining && { text: `Joining: ${formatPostedDate(r.joining)}` }] },
  { h: "Heard about us", w: 66, cell: (r) => [{ text: r.source }] },
  { h: "Portfolio / LinkedIn", w: 102, cell: (r) => [r.portfolio && { text: r.portfolio, link: isUrl(r.portfolio) ? r.portfolio : null }] },
  { h: "Interview", w: 86, cell: (r) => [{ text: r.interview }] },
  { h: "Cover letter / notes", w: 0, cell: (r) => [r.coverLetter && { text: clip(r.coverLetter, 600) }, r.notes && { text: `Note: ${clip(r.notes, 300)}`, muted: true }] },
  {
    h: "Resume",
    w: 64,
    cell: (r) => [
      r.resumeUrl ? { text: "Open resume", link: r.resumeUrl, bold: true } : { text: r.resumeMissing ? "Resume file missing" : "No resume", muted: true },
      { text: "View application", link: r.appUrl },
    ],
  },
];

/** The PDF table: A3 landscape, "Confidential · Page x of y" on every page. */
export function buildPdf(rows: ExportRow[], meta: ExportMeta): Buffer {
  const line = [
    `Exported ${fmt(new Date(), true)} (India time) by ${meta.by}`,
    `${rows.length} ${rows.length === 1 ? "application" : "applications"}`,
    ...meta.filters.map(([k, v]) => `${k}: ${v}`),
  ].join("   ·   ");
  return buildTablePdf({
    title: `${meta.company} job applications`,
    author: meta.company,
    head: [
      { text: `${meta.company}: job applications`, size: 16, bold: true, color: "#0f1115" },
      { text: line },
      { text: `Resume links open without signing in until ${fmt(meta.linksUntil, true)}. Share this file only with people allowed to see applicants' details.`, color: "#92400e" },
    ],
    columns: PDF_COLUMNS,
    rows,
    empty: "No applications match these filters.",
    footer: (p, n) => `${meta.company} · Job applications · Confidential · Page ${p} of ${n}`,
  });
}

const slug = (s: string) => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);

/** "job-applications-2026-11-30.xlsx", or "job-applications-react-developer-2026-11-30.pdf" for one role. */
export const exportFileName = (today: string, format: ExportFormat | "csv" = "csv", roles: string[] = []) =>
  `job-applications${roles.length === 1 ? `-${slug(roles[0]) || "role"}` : ""}-${today}.${format}`;

export { OPEN_APPLICATION };
