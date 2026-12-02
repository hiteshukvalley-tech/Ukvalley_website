import { Readable } from "node:stream";
import { getSession } from "@/lib/admin-session";
import { canManageKeys } from "@/lib/admin-access";
import { BackupError, backupStream } from "@/lib/file-backup";

export const dynamic = "force-dynamic";

/**
 * A backup .zip (Settings → File storage → Download a backup) for a signed link valid for 15
 * minutes, streamed straight to the browser. Only the signed-in user who asked for the link.
 */
export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  // Backups are admin-only (QA #46), checked here too, not only when the link was made.
  if (!canManageKeys(session.role, session.access)) return new Response("Only admins can download backups.", { status: 403 });
  const t = new URL(request.url).searchParams.get("t") ?? "";
  try {
    const { name, stream } = await backupStream(t, { id: session.id, role: session.role });
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    const status = e instanceof BackupError ? e.status : 500;
    return new Response(e instanceof Error ? e.message : "The backup could not be made.", { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
