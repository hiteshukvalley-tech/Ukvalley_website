import "server-only";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { decryptBytes, sealRecording } from "./crypto";
import type { ByteRange } from "./range";
export { parseRange, type ByteRange } from "./range";
import { ensureIntegrationKeys, integrationKeysReady } from "@/lib/integration-keys";
import { ensureRecordingKeys, recordingKeysReady } from "@/lib/recording-keys";
import * as blobs from "@/lib/blob-store";
import { chunkStoreOf, type StoreId } from "@/lib/storage-shared";
export { s3Client } from "@/lib/blob-store";

// Interview recordings. Server-only.
//
// The browser records with MediaRecorder and uploads a chunk every few
// seconds, so a dropped connection loses seconds, not the interview. Every
// chunk is encrypted (AES-256-GCM, see crypto.ts) before it is stored, with
// the newest key of the recording key ring (recording-keys.ts); the chunk
// keeps the key's id (`kid`), so the key can change later. Chunks go to the
// place chosen in Settings → File storage (blob-store.ts): MongoDB GridFS
// bucket "aiRecordings", a private S3 or Cloudflare R2 bucket, or the server
// disk. A chunk remembers its place (`storage`, `r2Set`, `ref`); HR can move
// finished recordings (storage-move.ts). Nothing is ever public: HR plays a
// recording through an admin-only route that decrypts it on the fly. Each run
// of MediaRecorder is a "segment" (a new one starts after an interruption);
// its chunks joined in order are one playable WebM file.

const META = "aiInterviewRecordings";

/** Largest chunk accepted. MediaRecorder at the portal's bitrate makes about 0.5 MB per 10 s. */
export const CHUNK_MAX_BYTES = 8 * 1024 * 1024;
/** Upper bound per interview (protects the database from a runaway client). */
export const INTERVIEW_MAX_BYTES = 900 * 1024 * 1024;
export const SEGMENT_MAX = 20;
export const SEQ_MAX = 5000;

export type ChunkDoc = {
  _id: string;
  interviewId: string;
  segment: number;
  seq: number;
  size: number;
  mime: string;
  /** "gridfs" = MongoDB (older name kept), else the store of Settings → File storage */
  storage: "gridfs" | StoreId;
  /** GridFS file id, or the object key / disk path */
  ref: string;
  /** the saved Cloudflare R2 set the chunk was stored with */
  r2Set?: string | null;
  /** id of the recording key that sealed it (none: the original key "env") */
  kid?: string;
  at: Date;
};

const meta = () => getDb().collection<ChunkDoc>(META);

/** Where new recordings go: "gridfs" (MongoDB) or another store (Settings → File storage). */
export async function storageKind(): Promise<"gridfs" | StoreId> {
  const { storeFor } = await import("@/lib/storage-usage");
  const s = (await storeFor("recordings")).storage;
  return s === "database" ? "gridfs" : s;
}

/** The place of a chunk, for blob-store.ts. */
export const placeOf = (c: Pick<ChunkDoc, "storage" | "ref" | "r2Set">): blobs.Place => ({ storage: chunkStoreOf(c.storage), ref: c.ref, r2Set: c.r2Set ?? null });

let indexed: Promise<unknown> | null = null;
const ensureIndexes = () =>
  (indexed ??= Promise.all([meta().createIndex({ interviewId: 1, segment: 1, seq: 1 }), meta().createIndex({ kid: 1 }, { sparse: true })]).catch(() => (indexed = null)));

/** Stores one chunk. Uploading the same chunk again (a retry) is a no-op. Returns false for a duplicate. */
export async function saveChunk(interviewId: string, segment: number, seq: number, bytes: Uint8Array, mime: string): Promise<boolean> {
  await ensureIndexes();
  const id = `${interviewId}:${segment}:${seq}`;
  if (await meta().findOne({ _id: id }, { projection: { _id: 1 } })) return false;
  // The recording keys may be saved only in the admin (Settings → API keys and
  // Recording encryption keys). Encrypting before they have loaded would use a
  // different key and the chunk could never be played; fail instead, and the
  // browser retries.
  await ensureIntegrationKeys();
  await ensureRecordingKeys();
  if (!integrationKeysReady() || !recordingKeysReady()) throw new Error("The saved API keys have not loaded yet.");
  const { sealed, kid } = sealRecording(bytes);
  const kind = await storageKind();
  const saved = await blobs.put("recordings", chunkStoreOf(kind), id, sealed, { interviewId });
  const doc: ChunkDoc = { _id: id, interviewId, segment, seq, size: bytes.length, mime, storage: kind, ref: saved.ref, kid, at: new Date(), ...(saved.r2Set ? { r2Set: saved.r2Set } : {}) };
  try {
    await meta().insertOne(doc);
  } catch (e) {
    // Two uploads of the same chunk raced: keep the first, drop this copy (only if it is not the first's).
    if ((e as { code?: number }).code === 11000) {
      const first = await meta().findOne({ _id: id });
      if (first && (chunkStoreOf(first.storage) !== chunkStoreOf(kind) || first.ref !== saved.ref)) await blobs.remove("recordings", placeOf(doc), id).catch(() => {});
      return false;
    }
    await blobs.remove("recordings", placeOf(doc), id).catch(() => {});
    throw e;
  }
  return true;
}

/** The sealed chunk as stored (moving recordings copies it as it is), wherever it is; null when nowhere. */
export async function readSealedChunk(c: Pick<ChunkDoc, "_id" | "storage" | "ref" | "r2Set">): Promise<Buffer | null> {
  return (await blobs.read("recordings", c._id, placeOf(c)))?.buffer ?? null;
}

async function readStored(c: Pick<ChunkDoc, "_id" | "storage" | "ref" | "r2Set">): Promise<Buffer> {
  const sealed = await readSealedChunk(c);
  if (!sealed) throw new Error(`Recording piece ${c._id} is not stored anywhere.`);
  return sealed;
}

/** One decrypted chunk (backups). */
export async function readChunk(c: Pick<ChunkDoc, "_id" | "storage" | "ref" | "r2Set">): Promise<Buffer> {
  await ensureRecordingKeys();
  return decryptBytes(await readStored(c));
}

async function removeStored(chunks: Pick<ChunkDoc, "_id" | "storage" | "ref" | "r2Set">[]) {
  for (const c of chunks) {
    await blobs.removeEverywhere("recordings", c._id, placeOf(c)).catch((e) => console.error(`[ai-interview] recording piece ${c._id} not deleted:`, e instanceof Error ? e.message : e));
  }
}

export type SegmentInfo = { segment: number; chunks: number; bytes: number; mime: string; from: Date; to: Date; missing: number[] };

/** The recording's segments, with any chunk numbers missing (a lost upload). */
export async function listSegments(interviewId: string): Promise<SegmentInfo[]> {
  if (!hasDatabaseUrl()) return [];
  const rows = await meta()
    .aggregate<{ _id: number; chunks: number; bytes: number; mime: string; from: Date; to: Date; seqs: number[] }>([
      { $match: { interviewId } },
      { $group: { _id: "$segment", chunks: { $sum: 1 }, bytes: { $sum: "$size" }, mime: { $first: "$mime" }, from: { $min: "$at" }, to: { $max: "$at" }, seqs: { $push: "$seq" } } },
      { $sort: { _id: 1 } },
    ])
    .toArray();
  return rows.map((r) => {
    const have = new Set(r.seqs);
    const max = Math.max(...r.seqs);
    const missing: number[] = [];
    for (let i = 0; i <= max && missing.length < 50; i++) if (!have.has(i)) missing.push(i);
    return { segment: r._id, chunks: r.chunks, bytes: r.bytes, mime: r.mime, from: r.from, to: r.to, missing };
  });
}

/**
 * One segment as a decrypted stream (chunks in order), whole or a byte range.
 * Only the chunks that overlap the range are read and decrypted, so the
 * player can seek (each seek is a range request) without downloading the
 * whole recording. Chunk sizes are stored decrypted, so offsets are exact.
 * Null when the segment has no chunks.
 */
export async function openSegment(
  interviewId: string,
  segment: number,
  range?: (size: number) => ByteRange | undefined
): Promise<{ mime: string; size: number; range?: ByteRange; stream: ReadableStream<Uint8Array> } | null> {
  const chunks = await meta().find({ interviewId, segment }).sort({ seq: 1 }).toArray();
  if (!chunks.length) return null;
  const size = chunks.reduce((s, c) => s + c.size, 0);
  const want = range?.(size);
  const from = want?.start ?? 0;
  const to = want?.end ?? size - 1;
  // Where each chunk starts in the joined file.
  const parts: { chunk: ChunkDoc; at: number }[] = [];
  let at = 0;
  for (const c of chunks) {
    if (at + c.size > from && at <= to) parts.push({ chunk: c, at });
    at += c.size;
  }
  await ensureRecordingKeys();
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (i >= parts.length) {
        controller.close();
        return;
      }
      try {
        const { chunk, at: offset } = parts[i++];
        const bytes = decryptBytes(await readStored(chunk));
        // Trim the first and last chunk to the range.
        controller.enqueue(bytes.subarray(Math.max(0, from - offset), Math.min(bytes.length, to - offset + 1)));
      } catch (e) {
        controller.error(e);
      }
    },
  });
  return { mime: chunks[0].mime, size, ...(want ? { range: want } : {}), stream };
}

/** Deletes every chunk of an interview's recording. Returns how many were removed. */
export async function deleteRecording(interviewId: string): Promise<number> {
  if (!hasDatabaseUrl()) return 0;
  const chunks = await meta().find({ interviewId }, { projection: { storage: 1, ref: 1, r2Set: 1 } }).toArray();
  await removeStored(chunks);
  await meta().deleteMany({ interviewId });
  return chunks.length;
}

/** Bytes stored for an interview so far (for the upload limit). */
export async function recordedBytes(interviewId: string): Promise<number> {
  const [row] = await meta()
    .aggregate<{ n: number }>([{ $match: { interviewId } }, { $group: { _id: null, n: { $sum: "$size" } } }])
    .toArray();
  return row?.n ?? 0;
}
