import "server-only";
import { openSegment, parseRange } from "./recordings";

/**
 * One recording segment as an HTTP response, decrypted on the fly: byte
 * ranges for seeking (206), or the whole file as a download. Callers check who
 * may see it first (HR in the admin, or a shared link with the recording).
 */
export async function segmentResponse(request: Request, interviewId: string, n: number, opts: { download: boolean; fileName: string }): Promise<Response> {
  // The player asks for byte ranges to seek ("Range: bytes=…"); a download is always the whole file.
  const rangeHeader = opts.download ? null : request.headers.get("range");
  let unsatisfiable = false;
  let rec;
  try {
    rec = await openSegment(interviewId, n, (size) => {
      const r = parseRange(rangeHeader, size);
      if (r === null) unsatisfiable = true;
      return r ?? undefined;
    });
  } catch {
    return new Response("The recording is temporarily unavailable.", { status: 503 });
  }
  if (!rec) return new Response("Not found", { status: 404 });
  const common = { "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" };
  if (unsatisfiable) {
    await rec.stream.cancel();
    return new Response(null, { status: 416, headers: { ...common, "Content-Range": `bytes */${rec.size}` } });
  }
  const ext = rec.mime.includes("mp4") ? "mp4" : "webm";
  const disposition = `${opts.download ? "attachment" : "inline"}; filename="${opts.fileName}.${ext}"`;
  if (rec.range) {
    return new Response(rec.stream, {
      status: 206,
      headers: {
        ...common,
        "Content-Type": rec.mime,
        "Content-Length": String(rec.range.end - rec.range.start + 1),
        "Content-Range": `bytes ${rec.range.start}-${rec.range.end}/${rec.size}`,
        "Content-Disposition": disposition,
      },
    });
  }
  return new Response(rec.stream, {
    headers: { ...common, "Content-Type": rec.mime, "Content-Length": String(rec.size), "Content-Disposition": disposition },
  });
}
