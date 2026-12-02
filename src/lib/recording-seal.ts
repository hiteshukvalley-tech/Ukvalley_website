import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// The sealed form of one AI interview recording chunk, with the id of the key that sealed it
// (GrowthValley's recordingStorage.js, "key ring"). No database code: crypto.ts supplies the keys,
// the tests call it directly.
//
//   New chunks:  "UKR2" + key-id length (1 byte) + key id + IV (12) + tag (16) + ciphertext
//   Older ones:  IV (12) + tag (16) + ciphertext, sealed with the original key (id "env")
//
// So the recording key can change at any time: new chunks use the newest key of the ring, and
// every older chunk still names (or implies) the key it needs.

export const MAGIC = Buffer.from("UKR2");
/** The key used before key rings existed (made from AUTH_SECRET and RECORDING_ENCRYPTION_KEY). */
export const LEGACY_KEY_ID = "env";
export const KEY_ID_RE = /^[0-9a-f]{8}$/;

/** A 32-byte AES key from a ring secret. */
export const deriveRingKey = (secret: string) => createHash("sha256").update(`ai-interview|recording-ring|${secret}`).digest();

/** Seals `plain` with `key`, naming key `kid` in the header. */
export function sealWithKey(plain: Uint8Array, key: Buffer, kid: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(plain), c.final()]);
  const id = Buffer.from(kid, "utf8");
  if (id.length > 255) throw new Error("Key id too long");
  return Buffer.concat([MAGIC, Buffer.from([id.length]), id, iv, c.getAuthTag(), data]);
}

/** The key id named in a sealed chunk ("env" for a chunk from before key rings) and the rest. */
export function parseSealed(sealed: Uint8Array): { kid: string; body: Buffer; tagged: boolean } {
  const b = Buffer.from(sealed);
  if (b.length > 5 + 28 && b.subarray(0, 4).equals(MAGIC)) {
    const n = b[4];
    const kid = b.subarray(5, 5 + n).toString("utf8");
    if (n > 0 && (kid === LEGACY_KEY_ID || KEY_ID_RE.test(kid))) return { kid, body: b.subarray(5 + n), tagged: true };
  }
  return { kid: LEGACY_KEY_ID, body: b, tagged: false };
}

/** Opens "IV + tag + ciphertext" with `key`; throws when the key is wrong or the bytes changed. */
export function openBody(body: Buffer, key: Buffer): Buffer {
  const d = createDecipheriv("aes-256-gcm", key, body.subarray(0, 12));
  d.setAuthTag(body.subarray(12, 28));
  return Buffer.concat([d.update(body.subarray(28)), d.final()]);
}

/**
 * Opens a sealed chunk. `keyById` returns the key of an id (null when that key was removed). A chunk
 * from before key rings whose random IV happens to start with "UKR2" is still opened with the
 * original key.
 */
export function openSealed(sealed: Uint8Array, keyById: (id: string) => Buffer | null): Buffer {
  const p = parseSealed(sealed);
  const key = keyById(p.kid);
  if (p.tagged) {
    if (key) {
      try {
        return openBody(p.body, key);
      } catch (e) {
        const legacy = keyById(LEGACY_KEY_ID);
        if (legacy) {
          try {
            return openBody(Buffer.from(sealed), legacy);
          } catch {
            /* not an old chunk either */
          }
        }
        throw e;
      }
    }
    const legacy = keyById(LEGACY_KEY_ID);
    if (legacy) {
      try {
        return openBody(Buffer.from(sealed), legacy);
      } catch {
        /* really a ring chunk */
      }
    }
    throw new Error(`The encryption key "${p.kid}" of this recording was removed, so it cannot be played.`);
  }
  if (!key) throw new Error("The original recording key is not available.");
  return openBody(p.body, key);
}
