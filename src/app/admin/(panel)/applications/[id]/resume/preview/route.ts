import { getSession } from "@/lib/admin-session";
import { canUseArea } from "@/lib/admin-access";
import { getApplication, readResumeBytes } from "@/lib/applications-store";
import { ResumePreviewError, wordToHtml } from "@/lib/resume-preview";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

/**
 * GET /admin/applications/<id>/resume/preview: a Word (.docx) resume as cleaned HTML for the
 * viewer on the application page ({ html }), as GrowthValley. An old .doc (or a file that is not
 * Word) answers 415 with the message to show. Signed-in admins with Applications access only.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return json({ message: "Unauthorized" }, 401);
  if (!canUseArea(session.role, session.access, "applications")) return json({ message: "Forbidden" }, 403);
  const { id } = await params;
  const app = await getApplication(id);
  if (!app?.resume?.fileId) return json({ message: "This application has no resume." }, 404);
  const bytes = await readResumeBytes(app);
  if (!bytes) return json({ message: "The resume file is missing." }, 404);
  try {
    return json(await wordToHtml(bytes, app.resume.name));
  } catch (e) {
    if (e instanceof ResumePreviewError) return json({ message: e.message }, e.status);
    return json({ message: "The resume could not be shown." }, 500);
  }
}
