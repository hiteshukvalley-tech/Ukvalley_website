import "server-only";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db/client";
import * as blobs from "@/lib/blob-store";
import { isStore, type StoreId } from "@/lib/storage-shared";

// Résumé files (GrowthValley's resumeStore.js): saved where Settings → File storage says
// (MongoDB, server disk, Amazon S3 or Cloudflare R2), read from wherever they are. The application
// keeps `resume.fileId` (the file's key in every store), `resume.storage` (none = MongoDB) and
// `resume.r2Set`. Server-only; applications-store.ts calls it.

export type ResumeRef = { fileId?: string; storage?: StoreId; r2Set?: string | null; name?: string; contentType?: string };

const hintOf = (r: ResumeRef): Partial<blobs.Place> => ({ storage: isStore(r.storage) ? r.storage : "database", r2Set: r.r2Set ?? null });

/**
 * Saves a new résumé file; returns the fields for `resume` ({ fileId, storage?, r2Set? }). When the
 * chosen place fails (bucket down, disk not writable), the résumé goes into MongoDB instead, so an
 * application is never lost because of the file store.
 */
export async function saveResumeFile(bytes: Uint8Array, opts: { name: string; contentType: string }): Promise<{ fileId: string; storage?: StoreId; r2Set?: string }> {
  const { storeFor } = await import("@/lib/storage-usage");
  const fileId = new ObjectId().toHexString();
  const target = (await storeFor("resumes")).storage;
  let saved: blobs.Saved;
  try {
    saved = await blobs.put("resumes", target, fileId, bytes, { fileName: opts.name, contentType: opts.contentType });
  } catch (e) {
    if (target === "database") throw e;
    console.error(`[resumes] could not save in ${target}, saved in MongoDB instead:`, e instanceof Error ? e.message : e);
    saved = await blobs.put("resumes", "database", fileId, bytes, { fileName: opts.name, contentType: opts.contentType });
  }
  return { fileId, ...(saved.storage !== "database" ? { storage: saved.storage } : {}), ...(saved.r2Set ? { r2Set: saved.r2Set } : {}) };
}

/** The résumé bytes wherever they are, or null when missing. */
export async function readResumeFile(r: ResumeRef): Promise<Buffer | null> {
  if (!r?.fileId || !ObjectId.isValid(r.fileId)) return null;
  return (await blobs.read("resumes", r.fileId, hintOf(r)))?.buffer ?? null;
}

/** Whether the résumé file is really stored somewhere. */
export async function resumeFileExists(r: ResumeRef): Promise<boolean> {
  if (!r?.fileId || !ObjectId.isValid(r.fileId)) return false;
  return !!(await blobs.locate("resumes", r.fileId, hintOf(r)));
}

/** Deletes every copy of a résumé file (nothing happens when there is none). */
export async function deleteResumeFile(r: ResumeRef): Promise<void> {
  if (!r?.fileId || !ObjectId.isValid(r.fileId)) return;
  await blobs.removeEverywhere("resumes", r.fileId, hintOf(r)).catch((e) => console.error(`[resumes] file ${r.fileId} not deleted:`, e instanceof Error ? e.message : e));
}

/**
 * Of these applications, the ids whose résumé file is really stored (one query for MongoDB, a file
 * check for the server disk; files in a bucket are trusted, as GrowthValley trusts R2).
 */
export async function storedResumeIdsOf(apps: { id: string; resume?: ResumeRef }[]): Promise<Set<string>> {
  const out = new Set<string>();
  const inDb = new Map<string, string>();
  for (const a of apps) {
    const r = a.resume;
    if (!r?.fileId || !ObjectId.isValid(r.fileId)) continue;
    const s = isStore(r.storage) ? r.storage : "database";
    if (s === "database") inDb.set(r.fileId, a.id);
    else if (s === "disk") {
      if (await blobs.locate("resumes", r.fileId, hintOf(r)).catch(() => ({}))) out.add(a.id);
    } else out.add(a.id);
  }
  if (inDb.size) {
    const ids = [...inDb.keys()];
    for (let i = 0; i < ids.length; i += 2000) {
      const files = await getDb()
        .collection("resumes.files")
        .find({ _id: { $in: ids.slice(i, i + 2000).map((k) => new ObjectId(k)) } }, { projection: { _id: 1 } })
        .toArray();
      for (const f of files) out.add(inDb.get(String(f._id))!);
      // Not in MongoDB: the file may have been moved without the record knowing (searched everywhere).
    }
    for (const [fileId, id] of inDb) {
      if (out.has(id)) continue;
      if (await blobs.locate("resumes", fileId, { storage: "database" }).catch(() => null)) out.add(id);
    }
  }
  return out;
}

/** The résumé as a stream. */
export async function openResumeFile(r: ResumeRef): Promise<{ stream: ReadableStream<Uint8Array>; size: number } | null> {
  const buf = await readResumeFile(r);
  if (!buf) return null;
  return {
    size: buf.length,
    stream: new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(buf));
        c.close();
      },
    }),
  };
}
