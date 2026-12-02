import "server-only";
import ExcelJS from "exceljs";
import { sheetText } from "@/lib/applications-export";
import { aiDecisionLabel } from "./decision";
import { integrityOf } from "./integrity";
import { evaluationOutcomeLabel, outcomeOf } from "./scoring";
import { audit, effectiveRecommendation, getInterview, type InterviewRecord } from "./store";
import { CRITERIA_KEYS, companyZone, criterionLabel, experienceTypeLabel, recommendationLabel, statusLabelOf } from "./types";

// The bulk bar's "Export → Excel" (GrowthValley: one row each, every score). Server-only.

/** A time in `timeZone` (the company time zone, India time by default). */
const inZone = (d: Date | null | undefined, timeZone: string) =>
  d ? new Date(d).toLocaleString("en-IN", { timeZone, dateStyle: "medium", timeStyle: "short" }) : "";

/** "IST", or the zone's short name ("GMT+1", "EST"…), for the column headings. */
export function zoneShortName(timeZone: string, at = new Date()): string {
  if (timeZone === "Asia/Kolkata" || timeZone === "Asia/Calcutta") return "IST";
  try {
    return new Intl.DateTimeFormat("en-IN", { timeZone, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

/**
 * One row per interview. `timeZone`: the zone the times are written in (default: the company
 * time zone of the first interview, India time when unset), named in the headings.
 */
export function interviewRows(list: InterviewRecord[], timeZone?: string): { headers: string[]; rows: unknown[][] } {
  const tz = companyZone({ timeZone: timeZone || list[0]?.config?.timeZone });
  const z = zoneShortName(tz);
  const ist = (d?: Date | null) => inZone(d, tz);
  const headers = [
    "Candidate", "Email", "Phone", "Position", "Experience", "Attempt", "Status", `Interview time (${z})`, `Link open until (${z})`, `Completed (${z})`,
    "Score", "Result", "Passing score", "Coverage %", "Test score %", ...CRITERIA_KEYS.map((k) => `${criterionLabel[k]} (0-10)`),
    "Recommendation", "HR decision", "Decided by", "Decision note", "Integrity", "Warnings", "Needs review", "Interview ID",
  ];
  const rows = list.map((i) => {
    const r = i.evaluation.result;
    const rec = effectiveRecommendation(i);
    const d = i.hr.current;
    const outcome = outcomeOf(r);
    return [
      i.candidate.name, i.candidate.email, i.candidate.phone, i.position, experienceTypeLabel[i.experienceType], i.attempt, statusLabelOf(i),
      ist(i.schedule?.startsAt), ist(i.schedule?.closesAt), ist(i.completedAt),
      r?.overall ?? "", outcome ? evaluationOutcomeLabel[outcome] : "", r?.passingScore ?? "", r?.coverage ?? "", typeof i.mcq?.score === "number" ? i.mcq.score : "",
      ...CRITERIA_KEYS.map((k) => (r?.criteria[k] && r.criteria[k].assessed !== false ? Math.round(r.criteria[k].score) / 10 : "")),
      rec ? recommendationLabel[rec] : "", d ? aiDecisionLabel[d.decision] : "", d?.by ?? "", d?.note ?? "",
      integrityOf(i.flags).label, i.flags.length, i.needsReview ? "Yes" : "", i.id,
    ].map(sheetText);
  });
  return { headers, rows };
}

export async function xlsxResponse(ids: string[], byEmail: string): Promise<Response> {
  let found: InterviewRecord[];
  try {
    found = (await Promise.all(ids.map((id) => getInterview(id)))).filter((i): i is InterviewRecord => !!i);
  } catch {
    return new Response("Could not read the interviews right now.", { status: 503 });
  }
  if (!found.length) return new Response("Not found", { status: 404 });
  const { getAiSettings } = await import("./settings-store");
  const tz = companyZone((await getAiSettings().catch(() => null))?.settings);
  const { headers, rows } = interviewRows(found, tz);
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();
  const ws = wb.addWorksheet("AI interviews", { views: [{ state: "frozen", ySplit: 1, xSplit: 1 }] });
  ws.addRow(headers);
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F1115" } };
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((c, n) => (c.width = n < 4 ? 26 : 16));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  for (const i of found) await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "exported_xlsx", by: byEmail, detail: found.length > 1 ? `with ${found.length - 1} more` : undefined });
  const name = `ai-interviews-${found.length}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
