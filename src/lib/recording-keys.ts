import "server-only";
import { randomBytes } from "node:crypto";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { decrypt, encrypt, envKeyValue, integrationKey } from "@/lib/integration-keys";
import { LEGACY_KEY_ID, deriveRingKey } from "@/lib/recording-seal";

// Settings → Recording encryption keys (GrowthValley's recording key ring). Server-only.
//
// A ring of keys: new recording chunks are sealed with the newest ("active") key, older keys stay
// so older recordings keep playing; every chunk names the key it was sealed with
// (recording-seal.ts). Before any key is added, chunks use the original key ("env", made from
// AUTH_SECRET and RECORDING_ENCRYPTION_KEY). A key can be removed only when no stored recording
// needs it. Keys are stored encrypted (integration-keys.ts) in "settings" / "recordingKeys" and
// kept in memory (refreshed every 30 seconds and after every change).

const DOC_ID = "recordingKeys";
export const RING_MAX = 20;
const FRESH_MS = 30_000;

type StoredKey = { id: string; enc: string; last4: string; createdAt: Date; createdBy: string };
type RingDoc = { _id: string; active?: string | null; keys?: StoredKey[]; updatedAt?: Date; updatedBy?: string };
type RingKey = { id: string; secret: string | null; last4: string; createdAt: Date; createdBy: string };

const col = () => getDb().collection<RingDoc>("settings");
const g = globalThis as unknown as { _recRing?: { at: number; active: string | null; keys: RingKey[] }; _recRingLoading?: Promise<void> | null };

export class RecordingKeyError extends Error {}

/** Loads the ring into memory. Never throws (the last good copy stays in use). */
export function refreshRecordingKeys(): Promise<void> {
  if (!hasDatabaseUrl()) return Promise.resolve();
  g._recRingLoading ??= (async () => {
    try {
      const doc = await col().findOne({ _id: DOC_ID });
      g._recRing = {
        at: Date.now(),
        active: doc?.active ?? null,
        keys: (doc?.keys ?? []).map((k) => ({ id: k.id, secret: decrypt(k.enc), last4: k.last4, createdAt: k.createdAt, createdBy: k.createdBy })),
      };
    } catch (e) {
      console.error("[recording-keys] could not load the recording keys:", e instanceof Error ? e.message : e);
    } finally {
      g._recRingLoading = null;
    }
  })();
  return g._recRingLoading;
}

/** Makes sure the ring is no older than 30 seconds (call before sealing or opening chunks). */
export async function ensureRecordingKeys() {
  if (!hasDatabaseUrl()) return;
  if (!g._recRing || Date.now() - g._recRing.at > FRESH_MS) await refreshRecordingKeys();
}

/** Whether the ring has been read at least once (always true without a database). */
export const recordingKeysReady = () => !hasDatabaseUrl() || !!g._recRing;

/** The active ring key: { id, key }, or null when chunks still use the original key. */
export function activeRingKey(): { id: string; key: Buffer } | null {
  const r = g._recRing;
  const k = r?.keys.find((x) => x.id === r.active && x.secret);
  return k?.secret ? { id: k.id, key: deriveRingKey(k.secret) } : null;
}

/** A ring key by id; null when it was removed (or can't be read). */
export function ringKeyById(id: string): Buffer | null {
  const k = g._recRing?.keys.find((x) => x.id === id);
  return k?.secret ? deriveRingKey(k.secret) : null;
}

/** GrowthValley's warning when no key of the ring is in use. */
export function recordingKeyWarning(): string | null {
  if (activeRingKey()) return null;
  return integrationKey("RECORDING_ENCRYPTION_KEY")
    ? null
    : "No recording key is set: recordings are encrypted with a key made from AUTH_SECRET. Add a recording key in Settings → Recording encryption keys.";
}

const chunks = () => getDb().collection<{ _id: string; interviewId: string; kid?: string }>("aiInterviewRecordings");

export type RecordingKeysView = {
  active: string;
  warning: string | null;
  legacy: { id: string; source: string; recordings: number };
  keys: { id: string; hint: string; createdAt: string; createdBy: string; unreadable: boolean; recordings: number; active: boolean }[];
  max: number;
};

/** What the Settings page shows (never a secret: only its last 4 characters). */
export async function recordingKeysView(): Promise<RecordingKeysView> {
  await refreshRecordingKeys();
  const usage = hasDatabaseUrl()
    ? await chunks()
        .aggregate<{ _id: string; recordings: number }>([
          { $group: { _id: { kid: { $ifNull: ["$kid", LEGACY_KEY_ID] }, iv: "$interviewId" } } },
          { $group: { _id: "$_id.kid", recordings: { $sum: 1 } } },
        ])
        .toArray()
        .catch(() => [])
    : [];
  const used = new Map(usage.map((u) => [u._id, u.recordings]));
  const ring = g._recRing;
  const active = activeRingKey()?.id ?? LEGACY_KEY_ID;
  return {
    active,
    warning: recordingKeyWarning(),
    legacy: {
      id: LEGACY_KEY_ID,
      source: envKeyValue("RECORDING_ENCRYPTION_KEY") || integrationKey("RECORDING_ENCRYPTION_KEY") ? "AUTH_SECRET + RECORDING_ENCRYPTION_KEY" : "made from AUTH_SECRET",
      recordings: used.get(LEGACY_KEY_ID) ?? 0,
    },
    keys: (ring?.keys ?? []).map((k) => ({
      id: k.id,
      hint: k.secret ? `…${k.last4}` : "",
      createdAt: new Date(k.createdAt).toISOString(),
      createdBy: k.createdBy,
      unreadable: !k.secret,
      recordings: used.get(k.id) ?? 0,
      active: k.id === active,
    })),
    max: RING_MAX,
  };
}

/** GrowthValley's checks for a typed key; null when fine. */
export function recordingKeyError(secret: string, existing: string[] = []): string | null {
  if (secret.length < 32) return "Use at least 32 characters, or leave it empty to create a strong key automatically.";
  if (secret.length > 300) return "Use at most 300 characters.";
  if (existing.includes(secret)) return "This key is already in the list.";
  return null;
}

/**
 * Adds a key (new recordings use it; older keys stay to play older ones). `secret`: typed by HR
 * (32+ characters) or empty to generate a strong random one. Returns the new key's id.
 */
export async function addRecordingKey(secret: string, by: string): Promise<string> {
  await refreshRecordingKeys();
  const value = secret.trim() || randomBytes(32).toString("base64url");
  const err = recordingKeyError(value, (g._recRing?.keys ?? []).map((k) => k.secret ?? ""));
  if (err) throw new RecordingKeyError(err);
  const doc = await col().findOne({ _id: DOC_ID });
  const keys = doc?.keys ?? [];
  if (keys.length >= RING_MAX) throw new RecordingKeyError(`At most ${RING_MAX} keys. Remove keys no recording uses first.`);
  const id = randomBytes(4).toString("hex");
  keys.push({ id, enc: encrypt(value), last4: value.slice(-4), createdAt: new Date(), createdBy: by });
  await col().updateOne({ _id: DOC_ID }, { $set: { active: id, keys, updatedAt: new Date(), updatedBy: by } }, { upsert: true });
  await refreshRecordingKeys();
  return id;
}

/** Removes a key no stored recording uses (a key in use would make those recordings unplayable). */
export async function removeRecordingKey(id: string, by: string) {
  const doc = await col().findOne({ _id: DOC_ID });
  const keys = doc?.keys ?? [];
  if (!keys.some((k) => k.id === id)) throw new RecordingKeyError("Key not found");
  const inUse = (await chunks().distinct("interviewId", { kid: id })).length;
  if (inUse) throw new RecordingKeyError(`This key is still needed to play ${inUse} recording(s). It can be removed once they are deleted (retention period, or Delete recording).`);
  const rest = keys.filter((k) => k.id !== id);
  const active = doc?.active === id ? (rest.at(-1)?.id ?? null) : (doc?.active ?? null);
  await col().updateOne({ _id: DOC_ID }, { $set: { active, keys: rest, updatedAt: new Date(), updatedBy: by } });
  await refreshRecordingKeys();
}
