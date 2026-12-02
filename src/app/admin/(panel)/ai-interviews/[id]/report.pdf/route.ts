import { getSession } from "@/lib/admin-session";
import { canUseArea } from "@/lib/admin-access";
import { pdfResponse } from "@/lib/ai-interview/report-download";

export const dynamic = "force-dynamic";

/** GET /admin/ai-interviews/<id>/report.pdf: one interview's PDF report (HR only, logged). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!canUseArea(session.role, session.access, "ai-interviews")) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  if (!/^[\w-]{1,80}$/.test(id)) return new Response("Not found", { status: 404 });
  return pdfResponse([id], session.email);
}
