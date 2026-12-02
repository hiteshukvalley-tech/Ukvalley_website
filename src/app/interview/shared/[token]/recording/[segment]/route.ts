import { ensureIntegrationKeys } from "@/lib/integration-keys";
import { segmentResponse } from "@/lib/ai-interview/recording-response";
import { ShareNotValid, openShared } from "@/lib/ai-interview/sharing";
import { sharedLimited } from "../../access";

export const dynamic = "force-dynamic";

/** Plays one recording part from a shared report link made "with the recording" (playback only, no download). */
export async function GET(request: Request, { params }: { params: Promise<{ token: string; segment: string }> }) {
  if (sharedLimited(request.headers, "media")) return new Response("Too many requests.", { status: 429 });
  const { token, segment } = await params;
  const n = Number(segment);
  if (!Number.isInteger(n) || n < 0 || n > 100) return new Response("Not found", { status: 404 });
  await ensureIntegrationKeys();
  let opened;
  try {
    opened = await openShared(token, "recording");
  } catch (e) {
    return new Response(e instanceof ShareNotValid ? "Not found" : "Unavailable", { status: e instanceof ShareNotValid ? 404 : 503 });
  }
  if (!opened.share.includeRecording || opened.i.recording.deletedAt) return new Response("Not found", { status: 404 });
  return segmentResponse(request, opened.i.id, n, { download: false, fileName: `interview-part${n + 1}` });
}
