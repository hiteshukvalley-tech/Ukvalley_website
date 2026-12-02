import "server-only";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { GridFSBucket, ObjectId } from "mongodb";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getDb } from "@/lib/db/client";
import { integrationKey, keysFingerprint } from "@/lib/integration-keys";
import { filePaths, removeFile, writeFileAtomic } from "@/lib/files-dir";
import { STORES, type FileArea, type StoreId } from "@/lib/storage-shared";

// The places a private file (résumé, AI interview recording chunk) can be kept (GrowthValley's
// blobStore.js), Ukvalley's way. Server-only.
//   database  MongoDB GridFS: bucket "resumes" (file _id = the résumé's fileId) and bucket
//             "aiRecordings" (file name = the chunk id; the chunk remembers the GridFS id as `ref`).
//   disk      the server's own disk (files-dir.ts). Wiped on Render without a persistent disk.
//   s3        the private Amazon S3 bucket of Connected services → Interview recordings.
//   r2        a private Cloudflare R2 bucket (any S3-compatible store): the saved R2 set of the file
//             (`r2Set`), else the set in use / .env.
// Object keys: "resumes/<fileId>" and "ai-interviews/<interview>/<segment>/<seq>.bin" (the key
// recordings in S3 always had). Every file records where it was saved, but reading never trusts that
// alone: when the file is not there, the other places are searched too (read / locate), so a file
// moved by hand or by an older version is still found. Keys come from the server, never the browser.

export type Place = { storage: StoreId; r2Set?: string | null; ref?: string | null };
export type Saved = { storage: StoreId; r2Set: string | null; ref: string };

const BUCKETS: Record<FileArea, string> = { resumes: "resumes", recordings: "aiRecordings" };
const bucket = (area: FileArea) => new GridFSBucket(getDb(), { bucketName: BUCKETS[area] });

/** "ai-interviews/<iv>/<seg>/00012.bin" for chunk id "<iv>:<seg>:<seq>". */
export function recordingObjectKey(chunkId: string): string {
  const m = /^(.+):(\d+):(\d+)$/.exec(chunkId);
  if (!m) throw new Error("Invalid recording chunk id");
  return `ai-interviews/${m[1]}/${m[2]}/${m[3].padStart(5, "0")}.bin`;
}
export const objectKey = (area: FileArea, key: string) => (area === "resumes" ? `resumes/${key}` : recordingObjectKey(key));
/** Path inside the area's disk folder. */
const diskKey = (area: FileArea, key: string) => (area === "resumes" ? key : recordingObjectKey(key).replace(/^ai-interviews\//, ""));
/** The disk paths of a file: the folder in use, then folders used before (the saved setting is read first). */
async function diskPaths(area: FileArea, key: string): Promise<string[]> {
  const { getStorageSettings } = await import("@/lib/storage-usage");
  await getStorageSettings().catch(() => null);
  return filePaths(area, diskKey(area, key));
}

const notFound = (err: unknown) => {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === "NoSuchKey" || e?.name === "NotFound" || e?.$metadata?.httpStatusCode === 404;
};

// ---------- Amazon S3 (Connected services → Interview recordings) ----------

let s3: { client: S3Client; fp: string } | null = null;
export const s3Ready = () => !!integrationKey("S3_RECORDINGS_BUCKET");
export function s3Client(): { client: S3Client; bucket: string } {
  const name = integrationKey("S3_RECORDINGS_BUCKET");
  if (!name) throw new Error("The S3 bucket is not set (Settings → Connected services → Interview recordings).");
  const fp = keysFingerprint("AWS_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY");
  if (!s3 || s3.fp !== fp) {
    const accessKeyId = integrationKey("AWS_ACCESS_KEY_ID");
    const secretAccessKey = integrationKey("AWS_SECRET_ACCESS_KEY");
    s3 = {
      client: new S3Client({
        region: integrationKey("AWS_REGION") || "ap-south-1",
        // Without keys here, the SDK's own chain applies (an IAM role on the host, for example).
        ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
      }),
      fp,
    };
  }
  return { client: s3.client, bucket: name };
}

// ---------- Cloudflare R2 (Connected services → Cloudflare R2) ----------

type R2Values = Record<string, string>;
const R2_FIELDS = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT", "R2_REGION"];
export const r2ValuesReady = (v: R2Values) => !!(v.R2_ACCESS_KEY_ID && v.R2_SECRET_ACCESS_KEY && v.R2_BUCKET && (v.R2_ACCOUNT_ID || v.R2_ENDPOINT));
const inUseValues = (): R2Values => Object.fromEntries(R2_FIELDS.map((n) => [n, integrationKey(n)]));
/** Whether R2 works with the values in use (set in use, else .env). */
export const r2Ready = () => r2ValuesReady(inUseValues());

const setCache = new Map<string, { at: number; values: R2Values | null }>();
async function setValues(id: string): Promise<R2Values | null> {
  const c = setCache.get(id);
  if (c && Date.now() - c.at < 60_000) return c.values;
  const { savedSetValues } = await import("@/lib/integration-keys-sets");
  const values = await savedSetValues("r2", id);
  setCache.set(id, { at: Date.now(), values });
  return values;
}

/** The id of the R2 set in use (null: .env). */
export async function r2ActiveSet(): Promise<string | null> {
  const { activeSetId } = await import("@/lib/integration-keys-sets");
  return activeSetId("r2");
}

const clients = new Map<string, S3Client>();
function r2ClientOf(v: R2Values): { client: S3Client; bucket: string } {
  const endpoint = v.R2_ENDPOINT || `https://${v.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const id = `${endpoint}|${v.R2_REGION}|${v.R2_ACCESS_KEY_ID}|${v.R2_SECRET_ACCESS_KEY}`;
  let client = clients.get(id);
  if (!client) {
    if (clients.size >= 20) {
      for (const old of clients.values()) old.destroy();
      clients.clear();
    }
    client = new S3Client({ region: v.R2_REGION || "auto", endpoint, forcePathStyle: true, credentials: { accessKeyId: v.R2_ACCESS_KEY_ID, secretAccessKey: v.R2_SECRET_ACCESS_KEY }, maxAttempts: 3 });
    clients.set(id, client);
  }
  return { client, bucket: v.R2_BUCKET };
}

/** The R2 client of a file's set (its own set, else the set in use / .env). */
export async function r2For(r2Set?: string | null): Promise<{ client: S3Client; bucket: string }> {
  let v: R2Values;
  if (r2Set) {
    const saved = await setValues(r2Set);
    if (!saved) throw new Error("The R2 storage set of this file was removed, so it cannot be reached.");
    v = saved;
  } else v = inUseValues();
  if (!r2ValuesReady(v)) throw new Error("Cloudflare R2 is not set up: add it in Settings → Connected services → Cloudflare R2.");
  return r2ClientOf(v);
}

/** Connection test of a set's values: writes and deletes a tiny test object (integration-keys-sets.ts). */
export async function r2Check(v: R2Values): Promise<string> {
  if (!r2ValuesReady(v)) throw new Error("Enter the account ID (or an endpoint), the access key, the secret and the bucket.");
  const endpoint = v.R2_ENDPOINT || `https://${v.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const s = new S3Client({ region: v.R2_REGION || "auto", endpoint, forcePathStyle: true, credentials: { accessKeyId: v.R2_ACCESS_KEY_ID, secretAccessKey: v.R2_SECRET_ACCESS_KEY }, maxAttempts: 1 });
  const Key = `connection-test/${Date.now()}-${randomBytes(4).toString("hex")}.txt`;
  try {
    await s.send(new PutObjectCommand({ Bucket: v.R2_BUCKET, Key, Body: "Ukvalley connection test", ContentType: "text/plain" }));
    await s.send(new DeleteObjectCommand({ Bucket: v.R2_BUCKET, Key }));
  } catch (err) {
    const e = err as { name?: string; Code?: string; message?: string };
    const why =
      e?.name === "NoSuchBucket"
        ? "The bucket does not exist (check the name)."
        : /AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|Unauthorized/i.test(`${e?.name} ${e?.Code}`)
          ? "The keys were refused (check the access key, secret and that the token can write to this bucket)."
          : /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|fetch failed/i.test(e?.message || "")
            ? "The storage address could not be reached (check the account ID / endpoint)."
            : e?.message || "Unknown error";
    throw new Error(`Could not write to the bucket: ${why}`);
  } finally {
    s.destroy();
  }
  return "Storage works: a test file was written to the bucket and deleted again.";
}

/** Résumés and recordings (interviews) still stored with an R2 set (a set in use can't be removed). */
export async function r2FilesOfSet(id: string): Promise<{ resumes: number; recordings: number }> {
  const db = getDb();
  const [resumes, recs] = await Promise.all([
    db.collection("applications").countDocuments({ "resume.storage": "r2", "resume.r2Set": id }),
    db.collection("aiInterviewRecordings").distinct("interviewId", { storage: "r2", r2Set: id }),
  ]);
  return { resumes, recordings: recs.length };
}

// ---------- MongoDB GridFS ----------

async function gridFiles(area: FileArea, key: string, ref?: string | null): Promise<{ _id: ObjectId }[]> {
  if (area === "resumes") return ObjectId.isValid(key) ? bucket(area).find({ _id: new ObjectId(key) }, { limit: 1 }).toArray() : [];
  if (ref && ObjectId.isValid(ref)) {
    const byId = await bucket(area).find({ _id: new ObjectId(ref) }, { limit: 1 }).toArray();
    if (byId.length) return byId;
  }
  return bucket(area).find({ filename: key }, { sort: { uploadDate: -1 } }).toArray();
}
async function readStream(stream: AsyncIterable<unknown>): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of stream) parts.push(c as Buffer);
  return Buffer.concat(parts);
}

// ---------- One place ----------

/** Saves the file in `storage`. Replaces an earlier copy there. */
export async function put(area: FileArea, storage: StoreId, key: string, buffer: Uint8Array, opts: { r2Set?: string | null; fileName?: string; contentType?: string; interviewId?: string } = {}): Promise<Saved> {
  if (storage === "disk") {
    const [p] = await diskPaths(area, key);
    await writeFileAtomic(p, buffer);
    return { storage, r2Set: null, ref: diskKey(area, key) };
  }
  if (storage === "r2" || storage === "s3") {
    const set = storage === "r2" ? opts.r2Set || (await r2ActiveSet()) : null;
    const { client, bucket: name } = storage === "r2" ? await r2For(set) : s3Client();
    const Key = objectKey(area, key);
    await client.send(new PutObjectCommand({ Bucket: name, Key, Body: buffer, ContentType: opts.contentType || "application/octet-stream", ...(storage === "s3" ? { ServerSideEncryption: "AES256" as const } : {}) }));
    return { storage, r2Set: set, ref: Key };
  }
  // database
  for (const f of await gridFiles(area, key)) await bucket(area).delete(f._id).catch(() => {});
  const b = bucket(area);
  const up =
    area === "resumes"
      ? b.openUploadStreamWithId(new ObjectId(key), opts.fileName || key, { metadata: { contentType: opts.contentType } })
      : b.openUploadStream(key, { metadata: { interviewId: opts.interviewId } });
  await new Promise<void>((resolve, reject) => {
    up.once("finish", () => resolve());
    up.once("error", reject);
    up.end(Buffer.from(buffer));
  });
  return { storage, r2Set: null, ref: area === "resumes" ? key : String(up.id) };
}

/** The file from one place, or null when it is not there. Other errors (R2 down…) are thrown. */
export async function get(area: FileArea, place: Place, key: string): Promise<Buffer | null> {
  if (place.storage === "disk") {
    for (const p of await diskPaths(area, key)) {
      try {
        return await fs.promises.readFile(p);
      } catch (err) {
        if ((err as { code?: string }).code !== "ENOENT") throw err;
      }
    }
    return null;
  }
  if (place.storage === "r2" || place.storage === "s3") {
    const { client, bucket: name } = place.storage === "r2" ? await r2For(place.r2Set) : s3Client();
    try {
      const res = await client.send(new GetObjectCommand({ Bucket: name, Key: objectKey(area, key) }));
      return Buffer.from(await res.Body!.transformToByteArray());
    } catch (err) {
      if (notFound(err)) return null;
      throw err;
    }
  }
  const [f] = await gridFiles(area, key, place.ref);
  return f ? readStream(bucket(area).openDownloadStream(f._id)) : null;
}

/** Whether the file is in one place (cheap: no download). */
export async function has(area: FileArea, place: Place, key: string): Promise<boolean> {
  if (place.storage === "disk") {
    for (const p of await diskPaths(area, key)) if (await fs.promises.stat(p).then((s) => s.isFile(), () => false)) return true;
    return false;
  }
  if (place.storage === "database") return (await gridFiles(area, key, place.ref)).length > 0;
  const { client, bucket: name } = place.storage === "r2" ? await r2For(place.r2Set) : s3Client();
  try {
    await client.send(new HeadObjectCommand({ Bucket: name, Key: objectKey(area, key) }));
    return true;
  } catch (err) {
    if (notFound(err)) return false;
    throw err;
  }
}

/** Deletes the file from one place (nothing happens when it is not there). */
export async function remove(area: FileArea, place: Place, key: string): Promise<void> {
  if (place.storage === "disk") {
    await Promise.all((await diskPaths(area, key)).map((p) => removeFile(p)));
    return;
  }
  if (place.storage === "database") {
    for (const f of await gridFiles(area, key, place.ref)) await bucket(area).delete(f._id).catch(() => {});
    return;
  }
  const { client, bucket: name } = place.storage === "r2" ? await r2For(place.r2Set) : s3Client();
  await client.send(new DeleteObjectCommand({ Bucket: name, Key: objectKey(area, key) }));
}

// ---------- Any place ----------

/** The places to look for a file, best guess first: where it says it is, then the database, the disk, R2 and S3. */
async function candidates(hint: Partial<Place> = {}): Promise<Place[]> {
  const list: Place[] = [];
  const add = (storage: StoreId, r2Set: string | null = null, ref: string | null = null) => {
    if (!list.some((c) => c.storage === storage && (c.r2Set || null) === (r2Set || null))) list.push({ storage, r2Set, ref });
  };
  if (hint.storage) add(hint.storage, hint.storage === "r2" ? hint.r2Set || null : null, hint.ref || null);
  add("database", null, hint.storage === "database" ? hint.ref || null : null);
  add("disk");
  if (hint.r2Set) add("r2", hint.r2Set);
  if (r2Ready()) add("r2", await r2ActiveSet().catch(() => null));
  if (s3Ready()) add("s3");
  return list.filter((c) => (STORES as readonly string[]).includes(c.storage));
}

/** The file wherever it is: { buffer, ...place }, or null when it is stored nowhere. */
export async function read(area: FileArea, key: string, hint: Partial<Place> = {}): Promise<(Place & { buffer: Buffer }) | null> {
  let lastError: unknown = null;
  for (const c of await candidates(hint)) {
    try {
      const buffer = await get(area, c, key);
      if (buffer) return { buffer, ...c };
    } catch (err) {
      lastError = err; // e.g. R2 unreachable: try the other places, report it if none has the file
    }
  }
  if (lastError && hint.storage && hint.storage !== "database" && hint.storage !== "disk") throw lastError;
  return null;
}

/** Where the file is, or null. */
export async function locate(area: FileArea, key: string, hint: Partial<Place> = {}): Promise<Place | null> {
  for (const c of await candidates(hint)) {
    try {
      if (await has(area, c, key)) return c;
    } catch {
      /* that place can't be reached now: try the others */
    }
  }
  return null;
}

/**
 * Deletes every copy of the file (its own place and the database / disk copies). A failure in its
 * own place is thrown; stray copies elsewhere are removed when possible. A bucket (R2 / S3) is only
 * touched when it is the file's own place (never another bucket's object of the same name).
 */
export async function removeEverywhere(area: FileArea, key: string, hint: Partial<Place> = {}): Promise<void> {
  let ownError: unknown = null;
  const list = await candidates(hint);
  for (const [i, c] of list.entries()) {
    if ((c.storage === "r2" || c.storage === "s3") && !(hint.storage === c.storage && (hint.r2Set || null) === (c.r2Set || null))) continue;
    try {
      await remove(area, c, key);
    } catch (err) {
      if (i === 0 && hint.storage) ownError = err;
    }
  }
  if (ownError) throw ownError;
}
