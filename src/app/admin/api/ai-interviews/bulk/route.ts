import { fail, hrApi, ok, readJson, refreshPanel, text } from "@/lib/ai-interview/http";
import { currentCompanyZone, deadlineOfDate, runBulk } from "@/lib/ai-interview/hr-tools";
import { isAiDecision } from "@/lib/ai-interview/decision";
import { hrLimited } from "@/lib/ai-interview/hr-limits";
import { BULK_ACTIONS, BULK_MAX, isBulkAction } from "@/lib/ai-interview/types";
import { revalidatePath } from "next/cache";

export const dynamic = "force-dynamic";

/** A PDF holds at most this many interviews (GrowthValley). */
const PDF_MAX = 30;

/**
 * POST /admin/api/ai-interviews/bulk: one action on many interviews (GrowthValley's bulk bar).
 * Body: { ids: string[] (≤100), action, … }. Actions: resend { newLink? }, deadline
 * { deadline: "YYYY-MM-DD", notify? }, score, decision { decision: next_round|hold|reject, note?,
 * updateApplication?, notifyCandidate? }, cancel { reason?, notify? }, export { format: xlsx|pdf }
 * (answers the file; PDF up to 30); and the older remind, resend_invite, auto_schedule,
 * extend_24h, evaluate, shortlist, reject. Interviews the action doesn't apply to are skipped
 * with the reason; the others still run. Answers { done, skipped: [{ id, name, reason }],
 * results: [{ id, name, ok, message }] }.
 */
export function POST(request: Request) {
  return hrApi(request, async (me) => {
    const b = await readJson(request);
    const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 80) : [];
    const limited = await hrLimited(b.action === "export" ? "export" : "bulk", me.email);
    if (limited) return fail(limited, 429);
    if (b.action === "export") {
      if (!ids.length) return fail("ids must list at least one interview id.", 422);
      if (b.format === "pdf") {
        if (ids.length > PDF_MAX) return fail(`A PDF can hold up to ${PDF_MAX} interviews. Choose fewer.`, 422);
        const { pdfResponse } = await import("@/lib/ai-interview/report-download");
        return pdfResponse([...new Set(ids)], me.email);
      }
      if (ids.length > 5000) return fail("At most 5000 interviews at a time.", 422);
      const { xlsxResponse } = await import("@/lib/ai-interview/export-xlsx");
      return xlsxResponse([...new Set(ids)], me.email);
    }
    if (!isBulkAction(b.action)) return fail(`action must be one of: ${[...BULK_ACTIONS, "export"].join(", ")}.`, 422);
    if (!ids.length) return fail("ids must list at least one interview id.", 422);
    if (ids.length > BULK_MAX) return fail(`At most ${BULK_MAX} interviews at a time.`, 422);
    let deadline: Date | undefined;
    if (b.action === "deadline") {
      deadline = deadlineOfDate(text(b.deadline, 10), await currentCompanyZone()) ?? undefined;
      if (!deadline) return fail('deadline must be a day, e.g. "2026-12-05".', 422);
    }
    if (b.action === "decision" && !isAiDecision(b.decision)) return fail("decision must be next_round, hold or reject.", 422);
    const result = await runBulk(ids, b.action, me.email, {
      reason: text(b.reason, 500),
      newLink: b.newLink === true,
      deadline,
      notify: b.notify !== false,
      decision: isAiDecision(b.decision) ? b.decision : undefined,
      note: text(b.note, 1000),
      updateApplication: b.updateApplication === true,
      notifyCandidate: b.notifyCandidate === true,
    });
    refreshPanel();
    if (b.action === "shortlist" || b.action === "reject" || b.action === "decision") revalidatePath("/admin/applications", "layout");
    return ok(result);
  });
}
