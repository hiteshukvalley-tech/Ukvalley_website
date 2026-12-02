import "server-only";
import { enqueue, registerJobHandler } from "@/lib/ai-interview/jobs";
import { fileJobsAllowed } from "@/lib/run-mode";
import { CLEANUP_EVERY_MS, CLEANUP_FIRST_MS, cleanupBootDue, cleanupBootJobId } from "@/lib/file-cleanup-shared";

// The file jobs of Settings → File storage and Automatic file clean-up, run by the background job
// queue (ai-interview/jobs.ts: MongoDB-backed, leases, one server runs each job):
//   file_move         "Move existing files" (storage-move.ts), started from the page
//   file_folder_copy  copying the files after "Change folder" (disk-folder.ts)
//   file_cleanup      the automatic clean-up, every 6 hours, and 2 minutes after every start-up
//                     (GrowthValley's startFileCleanup; "file_cleanup:boot:<10-minute window>")
//   file_automove     files not in the chosen place are moved there, every 10 minutes (production only)
//   file_safety       the server-disk files check, every 6 hours, first 2 minutes after start-up
// A job's _id is its dedupe key: "file_cleanup:<6-hour slot>", so several servers (or ticks)
// schedule each run once. The scheduled ones never run on a developer's PC that uses the live
// database (run-mode.ts).

const g = globalThis as unknown as { _fileJobsRegistered?: boolean; _fileJobsStartedAt?: number };
const SIX_HOURS = CLEANUP_EVERY_MS;
const TEN_MINUTES = 10 * 60_000;

export function registerFileJobs() {
  if (g._fileJobsRegistered) return;
  g._fileJobsRegistered = true;
  g._fileJobsStartedAt ??= Date.now();
  registerJobHandler("file_move", async () => {
    const { runMove } = await import("@/lib/storage-move");
    await runMove(false);
  });
  registerJobHandler("file_folder_copy", async () => {
    const { runFolderCopy } = await import("@/lib/disk-folder");
    await runFolderCopy();
  });
  registerJobHandler("file_cleanup", async () => {
    if (!fileJobsAllowed()) return;
    const { scheduledCleanup } = await import("@/lib/file-cleanup");
    await scheduledCleanup();
  });
  registerJobHandler("file_automove", async () => {
    const { runAutoMove } = await import("@/lib/storage-move");
    await runAutoMove();
  });
  registerJobHandler("file_safety", async () => {
    const { checkDiskFiles } = await import("@/lib/file-safety");
    await checkDiskFiles();
  });
}
registerFileJobs();

/** Starts a "Move existing files" run now (storage-move.ts marked it as running). */
export const queueMove = () => enqueue(`file_move:${Date.now()}`, "file_move", "", new Date(), {}, 1);
/** Starts the copy after "Change folder" / "Copy again". */
export const queueFolderCopy = () => enqueue(`file_folder_copy:${Date.now()}`, "file_folder_copy", "", new Date(), {}, 1);

/**
 * Schedules the periodic file jobs (called about once a minute by the worker). Cheap: one upsert per
 * kind, a no-op while the job of the current slot exists.
 */
export async function scheduleFileJobs(now = Date.now()) {
  if (!fileJobsAllowed()) return;
  const startedAt = g._fileJobsStartedAt ?? now;
  const firstAt = startedAt + CLEANUP_FIRST_MS;
  const at = new Date(Math.max(now, firstAt));
  const six = Math.floor(now / SIX_HOURS);
  await enqueue(`file_cleanup:${six}`, "file_cleanup", "", at, {}, 1);
  // The run 2 minutes after start-up, even when this slot's run already happened (GrowthValley).
  // Servers starting together share its id; scheduledCleanup skips it right after another run.
  if (cleanupBootDue(startedAt, now)) await enqueue(cleanupBootJobId(startedAt), "file_cleanup", "", new Date(firstAt), {}, 1);
  await enqueue(`file_safety:${six}`, "file_safety", "", at, {}, 1);
  const { autoMoveOn } = await import("@/lib/storage-move");
  if (autoMoveOn()) await enqueue(`file_automove:${Math.floor(now / TEN_MINUTES)}`, "file_automove", "", new Date(Math.max(now, (g._fileJobsStartedAt ?? now) + 60_000)), {}, 1);
}
