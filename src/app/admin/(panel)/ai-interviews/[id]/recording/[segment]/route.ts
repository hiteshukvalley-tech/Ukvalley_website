import { getSession } from "@/lib/admin-session";
import { ensureIntegrationKeys } from "@/lib/integration-keys";
import { canUseArea } from "@/lib/admin-access";
import { segmentResponse } from "@/lib/ai-interview/recording-response";
import { audit, getInterview } from "@/lib/ai-interview/store";

export const dynamic = "force-dynamic";

/**
 * Plays (or downloads) one segment of an interview recording, decrypted on
 * the fly. Signed-in HR with the "AI interviews" section only; recordings
 * have no public address. Every download is logged in the audit trail.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; segment: string }> }) {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!canUseArea(session.role, session.access, "ai-interviews")) return new Response("Forbidden", { status: 403 });
  const { id, segment } = await params;
  await ensureIntegrationKeys();
  const n = Number(segment);
  if (!Number.isInteger(n) || n < 0 || n > 100) return new Response("Not found", { status: 404 });
  const i = await getInterview(id);
  if (!i || i.recording.deletedAt) return new Response("Not found", { status: 404 });
  const download = new URL(request.url).searchParams.has("download");
  const res = await segmentResponse(request, id, n, { download, fileName: `interview-${id.slice(0, 8)}-part${n + 1}` });
  if (download && res.ok) await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "recording_downloaded", by: session.email, detail: `segment ${n}` });
  return res;
}
