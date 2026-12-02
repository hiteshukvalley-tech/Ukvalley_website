import { getSiteSettings } from "@/lib/settings";
import { buildInterviewsPdf, fileSlug } from "@/lib/ai-interview/report-pdf";
import { ShareNotValid, openShared, redactForShare } from "@/lib/ai-interview/sharing";
import { sharedLimited } from "../access";

export const dynamic = "force-dynamic";

/** GET /interview/shared/<token>/report.pdf: the hiring manager's copy (no contact details, HR decision or notes). */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (sharedLimited(request.headers, "page")) return new Response("Too many requests. Please wait a few minutes and try again.", { status: 429 });
  const { token } = await params;
  let opened;
  try {
    opened = await openShared(token, "pdf");
  } catch (e) {
    return new Response(e instanceof ShareNotValid ? e.message : "The report is temporarily unavailable.", { status: e instanceof ShareNotValid ? 404 : 503 });
  }
  const company = (await getSiteSettings()).name;
  const pdf = buildInterviewsPdf([redactForShare(opened.i)], { company, by: "shared link", shared: true });
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="ai-interview-report-${fileSlug(opened.i.candidate.name)}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
