import "server-only";
import ExcelJS from "exceljs";
import { sheetText } from "@/lib/applications-export";
import type { InterviewListItem } from "./store";
import { effectiveRecommendation } from "./store";
import { CRITERIA_KEYS, criterionLabel, experienceTypeLabel, interviewStatusLabel, recommendationLabel } from "./types";
import { aiResultOf, currentDecisionLabel, currentDecisionOf } from "./hr-view";
import { integrityOf } from "./integrity";

// Schedule → "Export Excel" (as GrowthValley's AI interviews export): every
// interview matching the filters with every area's score and the HR decision.

const ist = (d?: Date | null) => (d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "");
const RESULT = { pass: "Above passing", fail: "Below passing", insufficient: "Too few answers" } as const;

export async function interviewsXlsx(items: InterviewListItem[], meta: { company: string; by: string; filters: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = meta.company;
  wb.created = new Date();
  const ws = wb.addWorksheet("AI interviews", { views: [{ state: "frozen", ySplit: 1 }] });
  const cols: [string, number][] = [
    ["Candidate", 24], ["Email", 28], ["Phone", 16], ["Position", 24], ["Experience", 12], ["Attempt", 8], ["Status", 18],
    ["Interview time (IST)", 20], ["Deadline (IST)", 20], ["Completed (IST)", 20], ["AI score", 9], ["Passing score", 9], ["AI result", 16],
    ...CRITERIA_KEYS.map((k) => [criterionLabel[k], 12] as [string, number]),
    ["Test score %", 10], ["Recommendation", 20], ["Warnings", 16], ["Needs review", 10], ["HR decision", 14], ["Decided by", 24], ["Decided (IST)", 20],
    ["Team notes", 8], ["Interview ID", 14],
  ];
  ws.columns = cols.map(([header, width]) => ({ header, width }));
  ws.getRow(1).font = { bold: true };
  for (const i of items) {
    const r = i.evaluation.result;
    const res = aiResultOf(i);
    const dec = currentDecisionOf(i);
    const rec = effectiveRecommendation(i);
    const integ = integrityOf(i.flags);
    ws.addRow(
      [
        i.candidate.name, i.candidate.email, i.candidate.phone, i.position, experienceTypeLabel[i.experienceType], i.attempt, interviewStatusLabel[i.status],
        ist(i.schedule?.startsAt), ist(i.schedule?.closesAt), ist(i.completedAt), r?.overall ?? "", r?.passingScore ?? "", res ? RESULT[res] : "",
        ...CRITERIA_KEYS.map((k) => r?.criteria[k]?.score ?? ""),
        typeof i.mcq?.score === "number" ? i.mcq.score : "", rec ? recommendationLabel[rec] : "", integ.label, i.needsReview ? "Yes" : "",
        dec ? currentDecisionLabel[dec.decision] : "Not decided yet", dec?.by ?? "", ist(dec?.at), i.hr.comments.length, i.id,
      ].map(sheetText)
    );
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  const info = wb.addWorksheet("About");
  info.addRows([["Exported", ist(new Date())], ["By", meta.by], ["Filters", meta.filters || "none"], ["Interviews", items.length], ["Note", "AI scores are recommendations only; HR makes every decision."]]);
  info.getColumn(1).width = 14;
  info.getColumn(2).width = 60;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
