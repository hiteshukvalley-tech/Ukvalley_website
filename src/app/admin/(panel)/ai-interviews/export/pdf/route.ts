import { getSession } from "@/lib/admin-session";
import { canUseArea } from "@/lib/admin-access";
import { hrLimited } from "@/lib/ai-interview/hr-limits";
import { pdfResponse } from "@/lib/ai-interview/report-download";

export const dynamic = "force-dynamic";

/** Up to this many interviews in one PDF (one or more pages each; GrowthValley: 30). */
const PDF_MAX = 30;

/**
 * GET /admin/ai-interviews/export/pdf?ids=a,b,c: the PDF report of the chosen
 * interviews, in that order (GrowthValley's "Download report"). HR with the AI
 * interviews section only; each download is written to the audit trail.
 */
export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!canUseArea(session.role, session.access, "ai-interviews")) return new Response("Forbidden", { status: 403 });
  const limited = await hrLimited("export", session.email);
  if (limited) return new Response(limited, { status: 429 });
  const ids = [...new Set((new URL(request.url).searchParams.get("ids") ?? "").split(",").map((s) => s.trim()).filter((s) => /^[\w-]{1,80}$/.test(s)))];
  if (!ids.length) return new Response("Choose at least one interview.", { status: 400 });
  if (ids.length > PDF_MAX) return new Response(`A PDF can hold up to ${PDF_MAX} interviews. Choose fewer.`, { status: 400 });
  return pdfResponse(ids, session.email);
}
