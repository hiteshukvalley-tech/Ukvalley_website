import { getSession } from "@/lib/admin-session";
import { canUseArea } from "@/lib/admin-access";
import { hrLimited } from "@/lib/ai-interview/hr-limits";
import { getSiteSettings } from "@/lib/settings";
import { audit, listForExport } from "@/lib/ai-interview/store";
import { readScheduleFilters } from "@/lib/ai-interview/schedule-query";
import { interviewsXlsx } from "@/lib/ai-interview/xlsx-interviews";

export const dynamic = "force-dynamic";

/**
 * GET /admin/ai-interviews/schedule/excel: the Schedule list as an Excel file
 * (same filters as the page, or ?ids=a,b,c), with every area's score and the HR
 * decision. HR with the AI interviews section only; logged in the audit trail.
 */
export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!canUseArea(session.role, session.access, "ai-interviews")) return new Response("Forbidden", { status: 403 });
  const limited = await hrLimited("export", session.email);
  if (limited) return new Response(limited, { status: 429 });
  const sp = new URL(request.url).searchParams;
  const ids = (sp.get("ids") ?? "").split(",").map((s) => s.trim()).filter((s) => /^[\w-]{1,80}$/.test(s));
  let items;
  try {
    items = await listForExport(readScheduleFilters((k) => sp.get(k)), ids);
  } catch {
    return new Response("Could not read the interviews right now.", { status: 503 });
  }
  const site = await getSiteSettings().catch(() => null);
  const filters = ids.length ? `${ids.length} selected` : sp.toString().slice(0, 500);
  const file = await interviewsXlsx(items, { company: site?.name ?? "Ukvalley", by: session.email, filters });
  await audit({ interviewId: "export", applicationId: "", candidateName: `${items.length} interview${items.length === 1 ? "" : "s"}`, action: "exported_xlsx", by: session.email, detail: filters || "all" });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="ai-interviews-${day}.xlsx"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
