import { openResume } from "@/lib/applications-store";
import { RESUME_LINK_DAYS, verifyResumeToken } from "@/lib/resume-link";

export const dynamic = "force-dynamic";

/**
 * GET /careers/resume/<application id>?t=<token>: an applicant's resume from an exported
 * applications file (Excel / PDF), without signing in, while the signed link is valid
 * (RESUME_LINK_DAYS days, as GrowthValley's /api/careers/resume/:id). Anything else is 404, so a
 * guessed id reveals nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = new URL(request.url).searchParams.get("t");
  let ok = false;
  try {
    ok = verifyResumeToken(token, String(id).slice(0, 100));
  } catch {
    ok = false; // AUTH_SECRET missing
  }
  if (!ok) {
    return new Response(`This resume link is not valid or has expired (links from an export work for ${RESUME_LINK_DAYS} days). Export the list again, or open the application in the admin panel.`, {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  let resume;
  try {
    resume = await openResume(id);
  } catch {
    return new Response("The resume is temporarily unavailable.", { status: 503 });
  }
  if (!resume) return new Response("This resume file is missing.", { status: 404 });
  const pdf = resume.contentType === "application/pdf";
  const ascii = resume.name.replace(/[^A-Za-z0-9 ._()-]/g, "_") || "resume";
  const utf8 = encodeURIComponent(resume.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(resume.stream, {
    headers: {
      "Content-Type": resume.contentType,
      "Content-Length": String(resume.size),
      "Content-Disposition": `${pdf ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${utf8}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
  });
}
