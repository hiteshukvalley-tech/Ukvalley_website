import "server-only";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { getDb } from "@/lib/db/client";
import {
  AREA_DIRS, FolderError, checkFolder, filesDir, folderSource, inside, measure, previousDirs, samePath, serverDefaultDir, sha256File, walk,
} from "@/lib/files-dir";
import { NOT_LIVE_DISK_TEXT, notTheLiveDisk } from "@/lib/run-mode";
import type { FolderCopy, FolderStatus } from "@/lib/storage-shared";
import { reloadStorageSettings, saveFolderSettings } from "@/lib/storage-usage";

// Settings → File storage → Server disk → Change folder (GrowthValley's diskFolderService): HR (or an
// admin) picks the folder on the server where résumés and recordings are kept, without editing .env.
//
// Safe by design:
//  1. The new folder is checked first: an absolute path, not inside the app folder (a redeploy
//     replaces it), not public, not a temporary folder, writable, with enough free space.
//  2. It is saved; NEW files go there at once. The old folder stays on the list of folders that are
//     still read from (files-dir.ts filePaths), so every existing file keeps opening.
//  3. Every file of the old folder(s) is then copied by the background job queue (file-jobs.ts),
//     written whole, then checked by size and SHA-256. Nothing is deleted from the old folder.
// On Render the whole disk is wiped on every deploy unless a persistent disk is attached: choose a
// folder on that disk.

const COPY_ID = "diskFolderCopy";
const MAX_OLD = 5;
const STALE_MS = 10 * 60_000;
const BUSY_TEXT = "Files are still being copied (or the folder is being changed). Wait until it has finished.";
const settings = () => getDb().collection<{ _id: string; value?: FolderCopy; beat?: Date }>("settings");

async function copyStatus(): Promise<FolderCopy | null> {
  const doc = await settings().findOne({ _id: COPY_ID }).catch(() => null);
  const v = doc?.value ?? null;
  if (v?.running && doc?.beat && Date.now() - new Date(doc.beat).getTime() > STALE_MS) return { ...v, running: false, errors: [...v.errors, "The copy stopped (the server restarted). Use Copy again."].slice(0, 20) };
  return v;
}

export async function folderStatus(): Promise<FolderStatus> {
  await reloadStorageSettings();
  const copy = await copyStatus();
  return { folder: filesDir(), source: folderSource(), serverDefault: serverDefaultDir(), previous: previousDirs(), copy: copy ? { ...copy, errors: copy.errors.slice(0, 20) } : null };
}

const save = (run: FolderCopy) => settings().updateOne({ _id: COPY_ID }, { $set: { value: run, beat: new Date() } }, { upsert: true });

/** Marks a copy as running (atomically: one at a time); the job queue runs it. */
async function claimCopy(run: FolderCopy) {
  const res = await settings().updateOne({ _id: COPY_ID, $or: [{ "value.running": { $ne: true } }, { beat: { $lt: new Date(Date.now() - STALE_MS) } }] }, { $set: { value: run, beat: new Date() } });
  if (!res.matchedCount) {
    try {
      await settings().insertOne({ _id: COPY_ID, value: run, beat: new Date() });
    } catch {
      throw new FolderError(BUSY_TEXT);
    }
  }
}

/** Switches to `folder` and marks the copy of the files there. Returns the status. */
export async function changeFolder(folder: unknown, by: string): Promise<FolderStatus> {
  if (notTheLiveDisk()) throw new FolderError(NOT_LIVE_DISK_TEXT);
  if ((await copyStatus())?.running) throw new FolderError(BUSY_TEXT);
  await reloadStorageSettings();
  const now = filesDir();
  if (typeof folder === "string" && path.isAbsolute(folder.trim()) && samePath(path.resolve(folder.trim()), now)) throw new FolderError("That is already the folder in use.");
  const dir = await checkFolder(folder);
  const sources = [now, ...previousDirs()].filter((d) => !samePath(d, dir));
  // A folder inside another one (or around it) would copy into itself.
  for (const s of sources) if (inside(dir, s) || inside(s, dir)) throw new FolderError(`The new folder can’t be inside ${s} (or contain it). Choose a separate folder.`);
  // Enough free space for a copy of everything, plus 200 MB.
  let need = 0;
  let files = 0;
  for (const s of sources) {
    const m = await measure(s);
    need += m.bytes;
    files += m.files;
  }
  try {
    const st = await fs.promises.statfs(dir);
    const free = st.bavail * st.bsize;
    if (free < need + 200 * 1024 * 1024) throw new FolderError(`Not enough free space there: the files need about ${Math.ceil(need / 1048576)} MB and only ${Math.floor(free / 1048576)} MB are free.`);
  } catch (e) {
    if (e instanceof FolderError) throw e;
  }
  await claimCopy(newRun(sources, dir, files, by));
  await saveFolderSettings(dir, sources.slice(0, MAX_OLD), by);
  return folderStatus();
}

const newRun = (from: string[], to: string, total: number, by: string): FolderCopy => ({
  running: true, from, to, total, done: 0, copied: 0, already: 0, failed: 0, bytes: 0, errors: [], startedAt: new Date().toISOString(), finishedAt: null, by,
});

/** Copies again any file of the folders used before that is not yet in the folder in use. */
export async function copyAgain(by: string): Promise<FolderStatus> {
  if (notTheLiveDisk()) throw new FolderError(NOT_LIVE_DISK_TEXT);
  await reloadStorageSettings();
  const sources = previousDirs();
  if (!sources.length) throw new FolderError("There is no earlier folder to copy from.");
  let files = 0;
  for (const s of sources) files += (await measure(s)).files;
  await claimCopy(newRun(sources, filesDir(), files, by));
  return folderStatus();
}

/** Runs the copy marked as running (job handler). Skips what is already there and identical. */
export async function runFolderCopy(): Promise<void> {
  const run = (await settings().findOne({ _id: COPY_ID }))?.value;
  if (!run?.running) return;
  try {
    for (const src of run.from) {
      if (samePath(src, run.to)) continue;
      for (const area of AREA_DIRS) {
        for await (const rel of walk(path.join(src, area))) {
          const a = path.join(src, area, rel);
          const b = path.join(run.to, area, rel);
          try {
            const sa = await fs.promises.stat(a);
            const sb = await fs.promises.stat(b).catch(() => null);
            if (sb?.isFile() && sb.size === sa.size && (await sha256File(a)) === (await sha256File(b))) run.already += 1;
            else {
              await fs.promises.mkdir(path.dirname(b), { recursive: true });
              const tmp = `${b}.${randomBytes(4).toString("hex")}.tmp`;
              await fs.promises.copyFile(a, tmp);
              if ((await sha256File(a)) !== (await sha256File(tmp))) {
                await fs.promises.rm(tmp, { force: true });
                throw new Error("copy did not match");
              }
              await fs.promises.rename(tmp, b);
              run.copied += 1;
              run.bytes += sa.size;
            }
          } catch (err) {
            run.failed += 1;
            if (run.errors.length < 50) run.errors.push(`${area}/${rel}: ${err instanceof Error ? err.message : err}`.slice(0, 300));
          }
          run.done += 1;
          if (run.done % 20 === 0) await save(run).catch(() => {});
        }
      }
    }
  } catch (err) {
    run.errors.push(`Copy stopped: ${err instanceof Error ? err.message : err}`);
  } finally {
    run.running = false;
    run.finishedAt = new Date().toISOString();
    await save(run).catch(() => {});
    console.log(`Files folder ${run.to}: ${run.copied} copied, ${run.already} already there, ${run.failed} failed (old folder kept: ${run.from.join(", ")}).`);
  }
}
