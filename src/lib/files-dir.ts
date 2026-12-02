import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NOT_LIVE_DISK_TEXT, notTheLiveDisk } from "./run-mode.ts";

// The server-disk store of private files (résumés, AI interview recording chunks) when Settings →
// File storage says "Server disk" (GrowthValley's fileStore.js). No database code (tests use it).
//
// Folder: the one chosen in the panel (Change folder), else FILES_DIR, else "ukvalley-files" in the
// home folder of the user that runs the server. It is deliberately OUTSIDE the app folder: a host that
// replaces the app folder on redeploy would delete every file.
//
// RENDER: the whole disk of a Render web service is replaced on every deploy and restart unless a
// persistent disk is attached (Render → Disks) and FILES_DIR points into it. Without one, files saved
// here are lost: keep résumés and recordings in MongoDB, S3 or R2 there.
//
// Folders used before (after Change folder) are still READ from, and deletes reach them too, so
// changing the folder never makes a résumé or recording disappear. Nothing is served statically.

export const AREA_DIRS = ["resumes", "recordings"] as const;

const envDir = () => path.resolve(process.env.FILES_DIR?.trim() || path.join(os.homedir(), "ukvalley-files"));
const g = globalThis as unknown as { _filesDir?: { panel: string | null; old: string[] } };
const state = () => (g._filesDir ??= { panel: null, old: [] });

/** From the saved setting (storage-usage.ts). Ignored on a developer's PC with the shared database. */
export function setFolderConfig({ diskDir, oldDiskDirs }: { diskDir?: unknown; oldDiskDirs?: unknown } = {}) {
  const s = state();
  if (notTheLiveDisk()) {
    s.panel = null;
    s.old = [];
    return;
  }
  s.panel = typeof diskDir === "string" && diskDir.trim() ? path.resolve(diskDir.trim()) : null;
  const now = filesDir();
  s.old = [...new Set((Array.isArray(oldDiskDirs) ? oldDiskDirs : []).filter((d): d is string => typeof d === "string" && !!d.trim()).map((d) => path.resolve(d)))].filter((d) => d !== now);
}

export const filesDir = () => state().panel || envDir();
/** Where the folder in use comes from. */
export const folderSource = (): "panel" | "env" | "default" => (state().panel ? "panel" : process.env.FILES_DIR?.trim() ? "env" : "default");
/** The folder FILES_DIR / the default would give. */
export const serverDefaultDir = envDir;
/** Folders used before (still read from). */
export const previousDirs = () => [...state().old];

/** Absolute path of `key` (may contain "/") inside one area of `dir`. Refuses anything that leaves the area. */
export function filePath(area: string, key: string, dir = filesDir()): string {
  const root = path.join(dir, area);
  const p = path.resolve(root, String(key));
  if (!p.startsWith(root + path.sep)) throw new Error("Invalid file name");
  return p;
}

/** Every place the file may be: the folder in use first, then the folders used before. */
export const filePaths = (area: string, key: string) => [filesDir(), ...state().old].map((d) => filePath(area, key, d));

/** Writes the whole file at once (temporary file + rename), so a crash never leaves half a file. */
export async function writeFileAtomic(p: string, buffer: Uint8Array) {
  if (notTheLiveDisk()) throw new Error(NOT_LIVE_DISK_TEXT);
  await fs.promises.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.promises.writeFile(tmp, buffer);
    await fs.promises.rename(tmp, p);
  } catch (err) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

export const fileExists = (p: string) => fs.promises.stat(p).then((s) => s.isFile(), () => false);
export const removeFile = (p: string) => fs.promises.rm(p, { force: true });

/** Whether the folder can be written (creates it when missing). Throws a readable error if not. */
export async function checkWritable(): Promise<string> {
  if (notTheLiveDisk()) throw new Error(NOT_LIVE_DISK_TEXT);
  const dir = filesDir();
  const probe = path.join(dir, `.write-test-${randomBytes(4).toString("hex")}`);
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(probe, "ok");
    await fs.promises.rm(probe, { force: true });
  } catch (err) {
    const code = (err as { code?: string }).code;
    throw new Error(`The server folder ${dir} can't be written (${code || (err as Error).message}). Set FILES_DIR to a folder the server may write.`, { cause: err });
  }
  return dir;
}

/** Size of the disk that holds the folder: { total, free } in bytes, or null when unknown. */
export async function diskSpace(): Promise<{ total: number; free: number } | null> {
  let dir = filesDir();
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  try {
    const s = await fs.promises.statfs(dir);
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {
    return null;
  }
}

// ---------- Change folder (GrowthValley's diskFolderService) ----------

export class FolderError extends Error {}
const fail = (message: string): never => {
  throw new FolderError(message);
};
export const inside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!!rel && !rel.startsWith("..") && !path.isAbsolute(rel));
};
export const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Where a files folder may not be (app folder, next to it, public, temporary, the disk's top). */
export function checkLocation(dir: string, appRoot = process.cwd(), tmp = os.tmpdir(), home = os.homedir()) {
  const suggest = path.join(home, "ukvalley-files");
  if (path.dirname(dir) === dir) fail("Choose a folder, not the top of the disk.");
  if (inside(dir, appRoot) || inside(appRoot, dir)) fail(`That folder is inside the app folder (${appRoot}): a redeploy replaces it and would delete every file. Choose a folder outside it, e.g. ${suggest}.`);
  const appParent = path.dirname(appRoot);
  if (!samePath(appParent, home) && inside(dir, appParent)) fail(`That folder is next to the app (${appParent}), which the host may replace on a redeploy. Choose a folder in your home folder, e.g. ${suggest}.`);
  if (dir.split(path.sep).some((part) => /^(public_html|www|htdocs|node_modules|public)$/i.test(part))) fail("That folder is public on the website (or part of the app). Résumés and recordings must stay private: choose a folder outside public_html.");
  if (inside(dir, tmp)) fail("That is a temporary folder the system may empty. Choose a permanent folder.");
}

/** Checks a folder typed in the panel; returns its absolute path or throws FolderError with the reason. */
export async function checkFolder(raw: unknown): Promise<string> {
  if (typeof raw !== "string" || !raw.trim()) fail("Enter the folder, e.g. /home/<your user>/ukvalley-files.");
  const text = String(raw).trim();
  if (text.length > 300 || /[\0\r\n]/.test(text)) fail("That folder name is too long or has characters a folder can’t have.");
  if (!path.isAbsolute(text)) fail("Enter the full folder path starting with / (for example /home/<your user>/ukvalley-files).");
  if (/^[\\/]{2}[?.][\\/]/.test(text)) fail("Enter a normal folder path (not a Windows device path).");
  const dir = path.resolve(text);
  checkLocation(dir);
  const probe = path.join(dir, `.write-test-${randomBytes(4).toString("hex")}`);
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(probe, "ok");
    if ((await fs.promises.readFile(probe, "utf8")) !== "ok") throw new Error("read back differs");
  } catch (err) {
    fail(`The server can’t write to ${dir} (${(err as { code?: string }).code || (err as Error).message}). Create the folder on the server and allow the app’s user to write in it, or choose another one.`);
  } finally {
    await fs.promises.rm(probe, { force: true }).catch(() => {});
  }
  // The same rules for where it really is (a link may point into the app, a public or temporary folder).
  const real = await fs.promises.realpath(dir).catch(() => dir);
  const tmpReal = await fs.promises.realpath(os.tmpdir()).catch(() => os.tmpdir());
  checkLocation(real, process.cwd(), tmpReal);
  return dir;
}

/** Every file below `dir` (relative paths), skipping half-written .tmp files and write tests. */
export async function* walk(dir: string, base = dir): AsyncGenerator<string> {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as { code?: string }).code === "ENOENT") return;
    throw err;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, base);
    else if (e.isFile() && !e.name.endsWith(".tmp") && !e.name.startsWith(".write-test-")) yield path.relative(base, p);
  }
}

/** Number and bytes of the files in `dir`'s résumé / recording folders. */
export async function measure(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  for (const area of AREA_DIRS) {
    for await (const rel of walk(path.join(dir, area))) {
      files += 1;
      bytes += (await fs.promises.stat(path.join(dir, area, rel)).catch(() => ({ size: 0 }))).size;
    }
  }
  return { files, bytes };
}

export const sha256File = (p: string) =>
  new Promise<string>((resolve, reject) => {
    const h = createHash("sha256");
    fs.createReadStream(p).on("error", reject).on("data", (c) => h.update(c)).on("end", () => resolve(h.digest("hex")));
  });
