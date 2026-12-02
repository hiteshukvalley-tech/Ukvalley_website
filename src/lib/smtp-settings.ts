import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { authSecret } from "@/lib/admin-auth";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import {
  INTEGRATION_KEYS_DOC_ID, activeSetValues, encrypt as encryptKey, ensureIntegrationKeys, integrationKeysCollection, refreshIntegrationKeys, setGroupChangedAt,
} from "@/lib/integration-keys";
import { smtpSecurityOf, type StoredGroup } from "@/lib/integration-keys-sets-shared";

// Outgoing email (SMTP) settings. Server-only. Two kinds:
//   • The company email (HR SMTP) — Settings → Connected services → Company
//     email (SMTP), several saved sets with one in use (integration-keys-sets.ts,
//     as on GrowthValley). Sends every automatic email (application notices,
//     thank-yous, password-reset codes) and is the fallback for everyone. The
//     set in use wins over the SMTP_* env vars, which stay as its fallback. The
//     single HR setting saved before ("settings" → "smtp") becomes the set
//     "Main" once (migrateHrSmtpToSets) and is kept, marked migrated, as a backup.
//   • A user's own SMTP — Admin → Settings (each user), or Admin → Users → edit.
//     Emails that user sends (status updates, manual emails) go out through it.
// Passwords are encrypted at rest (AES-256-GCM, key derived from AUTH_SECRET)
// and never sent back to the browser.

export type SmtpSecurity = "ssl" | "starttls" | "none";

export type SmtpConfig = {
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string;
  pass: string;
  /** sender display name, e.g. "Ukvalley Technologies" (optional) */
  fromName: string;
  /** sender address; empty = the username */
  fromEmail: string;
};

export type SmtpSource = "admin" | "env" | "user";

/** Whose settings: the HR (site-wide) ones, or one admin user's own. */
export type SmtpScope = { kind: "hr" } | { kind: "user"; userId: string };

/** "hr" or "user:<id>" — the form's way of naming a scope. */
export const scopeKey = (s: SmtpScope) => (s.kind === "hr" ? "hr" : `user:${s.userId}`);
export function parseScope(key: string): SmtpScope | null {
  if (key === "hr") return { kind: "hr" };
  const id = /^user:(.{1,100})$/.exec(key)?.[1];
  return id ? { kind: "user", userId: id } : null;
}

type SmtpDoc = Omit<SmtpConfig, "pass"> & {
  _id: string;
  passEnc: string;
  updatedAt: Date;
  updatedBy: string;
};

// HR settings live in "settings" (id "smtp", as before); users' in "userSmtp" (id = user id).
const where = (s: SmtpScope) =>
  s.kind === "hr"
    ? { col: getDb().collection<SmtpDoc>("settings"), id: "smtp" }
    : { col: getDb().collection<SmtpDoc>("userSmtp"), id: s.userId };

// --- password encryption ------------------------------------------------------

// Throws without a proper AUTH_SECRET: saving fails, and a saved password reads as unreadable.
const key = () => createHash("sha256").update(`smtp-password|${authSecret()}`).digest();

function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}

/** null when it can't be decrypted (e.g. AUTH_SECRET changed since it was saved, or is missing). */
function decrypt(stored: string): string | null {
  try {
    const [iv, tag, data] = stored.split(".").map((s) => Buffer.from(s, "base64"));
    const decipher = createDecipheriv("aes-256-gcm", key(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// --- env fallback ---------------------------------------------------------------

/** The SMTP_* env vars as a config, or null when they're incomplete. */
export function envSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SMTP_PORT) || 465;
  const from = process.env.MAIL_FROM ?? "";
  // SMTP_SECURITY overrides the guess from the port (e.g. "none" for the QA
  // suites' plain fake server on 127.0.0.1:2525).
  const set = process.env.SMTP_SECURITY?.trim().toLowerCase();
  return {
    host,
    port,
    security: set === "ssl" || set === "starttls" || set === "none" ? set : port === 465 ? "ssl" : "starttls",
    user,
    pass,
    fromName: from.match(/^\s*"?([^"<]+?)"?\s*</)?.[1]?.trim() ?? "",
    fromEmail: from.match(/<([^>]+)>/)?.[1] ?? (from.includes("@") ? from.trim() : ""),
  };
}

// --- reading ----------------------------------------------------------------------

// Read on every email, so keep it briefly in memory; saving clears it.
const CACHE_MS = 30_000;
type Resolved = { config: SmtpConfig; source: SmtpSource } | null;
const g = globalThis as unknown as { _smtpCache?: Map<string, { at: number; value: Resolved }> };
const cache = () => (g._smtpCache ??= new Map());

async function readSaved(s: SmtpScope): Promise<SmtpDoc | null> {
  if (!hasDatabaseUrl()) return null;
  try {
    const { col, id } = where(s);
    return await col.findOne({ _id: id });
  } catch {
    return null;
  }
}

const toConfig = (doc: SmtpDoc, pass: string): SmtpConfig => {
  const { host, port, security, user, fromName, fromEmail } = doc;
  return { host, port, security, user, pass, fromName, fromEmail };
};

/** The company email from its set in use, else the env vars (no cache: the keys are in memory already). */
async function resolveHr(): Promise<Resolved> {
  await migrateHrSmtpToSets().catch(() => {});
  await ensureIntegrationKeys();
  const set = activeSetValues("smtp");
  if (set) {
    const v = set.values;
    // A set whose password can't be read (or that is incomplete) sends nothing: never the .env password to its server.
    if (set.unreadable.length || !v.SMTP_HOST || !v.SMTP_USER || !v.SMTP_PASS) return null;
    return {
      source: "admin",
      config: {
        host: v.SMTP_HOST.toLowerCase(), port: Number(v.SMTP_PORT) || 465, security: smtpSecurityOf(v.SMTP_SECURITY, v.SMTP_PORT),
        user: v.SMTP_USER, pass: v.SMTP_PASS, fromName: v.SMTP_FROM_NAME ?? "", fromEmail: v.SMTP_FROM_EMAIL ?? "",
      },
    };
  }
  const env = envSmtpConfig();
  return env ? { config: env, source: "env" } : null;
}

/** The company email for the email-health note: the mailbox in use, where it is saved and when it last changed. */
export async function hrSmtpStatus(): Promise<{ resolved: Resolved; source: "panel" | "env" | "none"; changedAt: Date | null; setLabel: string }> {
  const resolved = await resolveHr();
  const set = activeSetValues("smtp");
  return { resolved, source: set ? "panel" : resolved ? "env" : "none", changedAt: setGroupChangedAt("smtp"), setLabel: set?.label ?? "" };
}

type LegacyDoc = SmtpDoc & { migratedAt?: Date };
const gm = globalThis as unknown as { _smtpMigration?: Promise<void> };

/**
 * Moves the single company email saved before sets existed (Site settings → HR email (SMTP),
 * "settings" → "smtp") into Connected services as the set "Main", in use, so nothing breaks.
 * Once per server (and a no-op once done): the old document is kept as a backup, marked migrated.
 */
export function migrateHrSmtpToSets(): Promise<void> {
  if (!hasDatabaseUrl()) return Promise.resolve();
  gm._smtpMigration ??= (async () => {
    const legacyCol = getDb().collection<LegacyDoc>("settings");
    const legacy = await legacyCol.findOne({ _id: "smtp" });
    if (!legacy || legacy.migratedAt) return;
    const keys = integrationKeysCollection();
    const existing = await keys.findOne({ _id: INTEGRATION_KEYS_DOC_ID }, { projection: { "sets.smtp": 1 } });
    if (!existing?.sets?.smtp) {
      const pass = decrypt(legacy.passEnc);
      const plain: Record<string, string> = {
        SMTP_HOST: legacy.host, SMTP_PORT: String(legacy.port || 465), SMTP_SECURITY: legacy.security, SMTP_USER: legacy.user,
        SMTP_PASS: pass ?? "", SMTP_FROM_NAME: legacy.fromName ?? "", SMTP_FROM_EMAIL: legacy.fromEmail ?? "",
      };
      const at = legacy.updatedAt ? new Date(legacy.updatedAt) : new Date();
      const by = legacy.updatedBy || "";
      const state: StoredGroup = {
        active: "hr-smtp",
        changedAt: at,
        sets: [{
          id: "hr-smtp", label: "Main",
          values: Object.fromEntries(Object.entries(plain).filter(([, v]) => v).map(([n, v]) => [n, { enc: encryptKey(v), last4: v.slice(-4) }])),
          createdAt: at, createdBy: by, updatedAt: at, updatedBy: by, lastTest: null,
        }],
      };
      try {
        // Only while no sets are saved (a second server may be doing the same).
        await keys.updateOne(
          { _id: INTEGRATION_KEYS_DOC_ID, "sets.smtp": { $exists: false } } as never,
          { $set: { "sets.smtp": state }, $push: { history: { $each: [{ name: "Company email (SMTP): “Main” (moved from Site settings)", action: "set", by: by || "system", at: new Date() }], $slice: -200 } } } as never,
          { upsert: true }
        );
      } catch (e) {
        if ((e as { code?: number })?.code !== 11000) throw e; // 11000: saved meanwhile by another server
      }
    }
    await legacyCol.updateOne({ _id: "smtp" }, { $set: { migratedAt: new Date() } });
    await refreshIntegrationKeys();
  })().catch((e) => {
    gm._smtpMigration = undefined;
    console.error("[smtp] could not move the company email to Connected services:", e instanceof Error ? e.message : e);
  });
  return gm._smtpMigration;
}

async function resolve(s: SmtpScope): Promise<Resolved> {
  if (s.kind === "hr") return resolveHr();
  const k = scopeKey(s);
  const hit = cache().get(k);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const doc = await readSaved(s);
  const pass = doc ? decrypt(doc.passEnc) : null;
  let value: Resolved = null;
  if (doc && pass !== null) value = { config: toConfig(doc, pass), source: "user" };
  cache().set(k, { at: Date.now(), value });
  return value;
}

/** The company email (its set in use in Connected services), else the env vars, else null. */
export const getSmtpConfig = () => resolve({ kind: "hr" });

/**
 * The settings an email from this admin user goes out with: their own SMTP
 * when they set one, else the HR settings.
 */
export async function getSmtpConfigFor(userId?: string): Promise<Resolved> {
  if (userId) {
    const own = await resolve({ kind: "user", userId });
    if (own) return own;
  }
  return getSmtpConfig();
}

export const clearSmtpCache = (s?: SmtpScope) => {
  if (s) cache().delete(scopeKey(s));
  else cache().clear();
};

/** What the admin page shows: the saved settings without the password (and, for HR, the env fallback). */
export async function getSmtpForAdmin(s: SmtpScope): Promise<{
  saved: (Omit<SmtpConfig, "pass"> & { hasPassword: boolean; passwordUnreadable: boolean; updatedAt: Date; updatedBy: string }) | null;
  env: Omit<SmtpConfig, "pass"> | null;
  dbError?: string;
}> {
  const envCfg = s.kind === "hr" ? envSmtpConfig() : null;
  const env = envCfg ? (({ pass, ...rest }) => (void pass, rest))(envCfg) : null;
  if (!hasDatabaseUrl()) return { saved: null, env, dbError: "MONGODB_URI is not set." };
  try {
    const { col, id } = where(s);
    const doc = await col.findOne({ _id: id });
    if (!doc) return { saved: null, env };
    const { host, port, security, user, fromName, fromEmail, passEnc, updatedAt, updatedBy } = doc;
    return {
      saved: { host, port, security, user, fromName, fromEmail, hasPassword: !!passEnc, passwordUnreadable: decrypt(passEnc) === null, updatedAt, updatedBy },
      env,
    };
  } catch (e) {
    return { saved: null, env, dbError: e instanceof Error ? e.message : "Could not read the email settings." };
  }
}

/**
 * The saved password (for "keep the current password" on save or test), or
 * null. Only given out for the same server, port, security and username it was
 * saved with, so pointing the form at another server — or the same one without
 * encryption — can't send the saved password there.
 */
export async function savedSmtpPassword(
  s: SmtpScope,
  target: { host: string; port: number; security: SmtpSecurity; user: string }
): Promise<string | null> {
  const doc = await readSaved(s);
  if (
    !doc ||
    doc.host.toLowerCase() !== target.host.toLowerCase() ||
    doc.port !== target.port ||
    doc.security !== target.security ||
    doc.user.trim() !== target.user.trim()
  ) return null;
  return decrypt(doc.passEnc);
}

// --- writing ----------------------------------------------------------------------

export async function saveSmtpSettings(s: SmtpScope, config: SmtpConfig, by: string) {
  const { pass, ...rest } = config;
  const { col, id } = where(s);
  await col.updateOne(
    { _id: id },
    { $set: { ...rest, passEnc: encrypt(pass), updatedAt: new Date(), updatedBy: by } },
    { upsert: true }
  );
  clearSmtpCache(s);
}

/** Removes saved settings: HR falls back to the SMTP_* env vars, a user to the HR settings. */
export async function deleteSmtpSettings(s: SmtpScope) {
  const { col, id } = where(s);
  await col.deleteOne({ _id: id });
  clearSmtpCache(s);
}
