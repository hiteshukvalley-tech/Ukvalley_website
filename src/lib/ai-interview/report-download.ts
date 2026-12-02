import "server-only";
import { getSiteSettings } from "@/lib/settings";
import { audit, getInterview, type InterviewRecord } from "./store";
import { buildInterviewsPdf, fileSlug } from "./report-pdf";

/** The PDF for these interviews as a download (shared with /admin/ai-interviews/<id>/report.pdf). */
export async function pdfResponse(ids: string[], byEmail: string): Promise<Response> {
  let found: InterviewRecord[];
  try {
    found = (await Promise.all(ids.map((id) => getInterview(id)))).filter((i): i is InterviewRecord => !!i);
  } catch {
    return new Response("Could not read the interviews right now.", { status: 503 });
  }
  if (!found.length) return new Response("Not found", { status: 404 });
  const company = (await getSiteSettings()).name;
  const { getAiSettings } = await import("./settings-store");
  const timeZone = (await getAiSettings().catch(() => null))?.settings.timeZone;
  const pdf = buildInterviewsPdf(found, { company, by: byEmail, timeZone });
  for (const i of found) {
    await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "report_pdf_downloaded", by: byEmail, detail: found.length > 1 ? `with ${found.length - 1} more` : undefined });
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const name = found.length === 1 ? `ai-interview-${fileSlug(found[0].candidate.name)}-${stamp}.pdf` : `ai-interviews-${found.length}-${stamp}.pdf`;
  return new Response(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
