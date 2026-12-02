import "server-only";
import { randomBytes } from "node:crypto";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { hasDatabaseUrl } from "@/lib/db/client";
import { keyDef } from "@/lib/integration-keys-shared";
import {
  INTEGRATION_KEYS_DOC_ID, decrypt, encrypt, envKeyValue, groupStateOf, integrationKey, integrationKeysCollection,
  refreshIntegrationKeys, type KeysDoc, type StoredGroup, type StoredSet,
} from "@/lib/integration-keys";
import {
  SETS_MAX, SET_GROUPS, newestSet, setGroupDef, setReady, setValuesFromForm, type GroupView, type SetGroup, type SetView,
} from "@/lib/integration-keys-sets-shared";
import { SpeechError, grantToken } from "@/lib/ai-interview/speech";
import { hostProblem } from "@/lib/mail-host-guard";
import { verifySmtpLogin } from "@/lib/mailer";
import { smtpSecurityOf } from "@/lib/integration-keys-sets-shared";

// Settings → Connected services (GrowthValley's integrationSettingsService):
// several named sets of keys per service, one in use. Server-only. Stored in
// the API keys document (integration-keys.ts, field `sets`), every value
// encrypted; the set in use is what integrationKey() returns, so the
// interview code reads it without any change. Keys saved one by one before
// sets existed show as the set "Main" and become a real set on the first change.

export class SetError extends Error {
  constructor(message: string, readonly errors?: Record<string, string>, readonly canSaveAnyway = false) {
    super(message);
  }
}

const col = integrationKeysCollection;
const ID = INTEGRATION_KEYS_DOC_ID;
const UNREADABLE = "A secret of this set can’t be read any more (the server’s secret key changed). Edit the set and enter it again.";

const readDoc = async (): Promise<KeysDoc | null> => (hasDatabaseUrl() ? col().findOne({ _id: ID }) : null);
const iso = (d?: Date | string | null) => (d ? new Date(d).toISOString() : null);

/** The plain values of a saved set, and the names that can't be decrypted. */
function openSet(set: StoredSet): { values: Record<string, string>; unreadable: string[] } {
  const values: Record<string, string> = {};
  const unreadable: string[] = [];
  for (const [n, v] of Object.entries(set.values ?? {})) {
    const plain = decrypt(v.enc);
    if (plain === null) unreadable.push(n);
    else values[n] = plain;
  }
  return { values, unreadable };
}

const sealSet = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).filter(([, v]) => v).map(([n, v]) => [n, { enc: encrypt(v), last4: v.slice(-4) }]));

/** The values used when nothing is saved: .env, else the built-in default. */
const envValues = (group: SetGroup) =>
  Object.fromEntries(setGroupDef(group)!.fields.map((n) => [n, envKeyValue(n) || keyDef(n)?.defaultValue || ""]));
/**
 * A set's values with empty fields filled the way integrationKey() fills them (.env, then the default).
 * The company email only takes the built-in defaults: a set is used whole (smtp-settings.ts), so the
 * password in .env is never sent to the server of a set.
 */
const withFallback = (group: SetGroup, values: Record<string, string>) =>
  group === "smtp"
    ? Object.fromEntries(setGroupDef(group)!.fields.map((n) => [n, values[n] || keyDef(n)?.defaultValue || ""]))
    : Object.fromEntries(Object.entries(envValues(group)).map(([n, v]) => [n, values[n] || v]));

// --- what the page shows (never a secret) -------------------------------------------------------

export async function integrationGroups(): Promise<GroupView[]> {
  // The company email saved before it was a set (Site settings → HR email) becomes the set "Main".
  await (await import("@/lib/smtp-settings")).migrateHrSmtpToSets().catch(() => {});
  await refreshIntegrationKeys().catch(() => {});
  const doc = await readDoc().catch(() => null);
  return SET_GROUPS.map((d) => {
    const state = groupStateOf(doc, d.group);
    const env = envValues(d.group);
    const active = state.sets.find((s) => s.id === state.active);
    // The company email uses its set in use whole, else .env (smtp-settings.ts).
    const inUse = d.group === "smtp" ? (active ? withFallback(d.group, openSet(active).values) : env) : Object.fromEntries(d.fields.map((n) => [n, integrationKey(n)]));
    return {
      group: d.group, title: d.title, about: d.about, noun: d.noun,
      ready: setReady(d.group, inUse),
      source: active ? "set" : setReady(d.group, env) ? "env" : "none",
      envReady: setReady(d.group, env),
      maxSets: SETS_MAX,
      fields: d.fields.map((n) => {
        const k = keyDef(n)!;
        return {
          name: n, label: k.label, secret: k.secret, required: d.required.includes(n), hint: k.hint,
          placeholder: k.placeholder ?? k.defaultValue ?? "", options: k.options,
          envValue: k.secret ? (envKeyValue(n) ? "set" : "") : envKeyValue(n),
        };
      }),
      sets: state.sets.map((s): SetView => {
        const { values, unreadable } = openSet(s);
        return {
          id: s.id, label: s.label, active: s.id === state.active,
          ready: !unreadable.length && setReady(d.group, withFallback(d.group, values)),
          values: Object.fromEntries(d.fields.filter((n) => !keyDef(n)!.secret).map((n) => [n, values[n] ?? ""])),
          secretHints: Object.fromEntries(d.fields.filter((n) => keyDef(n)!.secret).map((n) => [n, s.values?.[n] ? `••••${s.values[n].last4}` : ""])),
          unreadable,
          createdAt: iso(s.createdAt), createdBy: s.createdBy ?? "", updatedAt: iso(s.updatedAt), updatedBy: s.updatedBy ?? "",
          lastTest: s.lastTest ? { ok: s.lastTest.ok, at: new Date(s.lastTest.at).toISOString(), message: s.lastTest.message } : null,
        };
      }),
    };
  });
}

// --- connection checks --------------------------------------------------------------------------

const CHECKS: Record<SetGroup, (v: Record<string, string>) => Promise<string>> = {
  // A temporary token: what every interview answer needs.
  speech: async (v) => {
    try {
      await grantToken(v.DEEPGRAM_API_KEY);
    } catch (e) {
      throw new SetError(e instanceof SpeechError ? e.message : "The Deepgram test failed.", undefined, true);
    }
    return `Deepgram works: the key is valid and can start live speech-to-text (model ${v.DEEPGRAM_MODEL || "nova-3"}).`;
  },
  // Google answers a made-up sign-in code with invalid_client when the client ID or secret is wrong,
  // and with invalid_grant (or a redirect error) when both are right.
  google: async (v) => {
    let res: Response;
    try {
      res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: v.GOOGLE_CLIENT_ID, client_secret: v.GOOGLE_CLIENT_SECRET, code: "connection-test", grant_type: "authorization_code", redirect_uri: "https://localhost/connection-test" }),
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
    } catch {
      throw new SetError("Could not reach Google (oauth2.googleapis.com). Check the server’s internet connection.", undefined, true);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string };
    if (json.error === "invalid_client" || json.error === "unauthorized_client") {
      throw new SetError(`Google refused the client ID or the client secret (${json.error_description || json.error}). Check both in Google Cloud Console → Credentials.`, undefined, true);
    }
    return "Google accepted the client ID and secret. Now connect the calendar: AI interviews → Settings → Connect Google Calendar.";
  },
  whatsapp: async (v) => {
    const version = v.WHATSAPP_API_VERSION || "v21.0";
    let res: Response;
    try {
      res = await fetch(`https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(v.WHATSAPP_PHONE_NUMBER_ID)}?fields=display_phone_number,verified_name`, {
        headers: { Authorization: `Bearer ${v.WHATSAPP_TOKEN}` },
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
    } catch {
      throw new SetError("Could not reach WhatsApp (graph.facebook.com). Check the server’s internet connection.", undefined, true);
    }
    const json = (await res.json().catch(() => ({}))) as { display_phone_number?: string; verified_name?: string; error?: { message?: string } };
    if (!res.ok) throw new SetError(`WhatsApp refused: ${json.error?.message || `status ${res.status}`}`, undefined, true);
    return `WhatsApp works: ${json.verified_name || "the business"} (${json.display_phone_number || v.WHATSAPP_PHONE_NUMBER_ID}).`;
  },
  // Signs in to the mail server (GrowthValley's smtp check): nothing is sent.
  smtp: async (v) => {
    try {
      await verifySmtpLogin({
        host: v.SMTP_HOST.toLowerCase(), port: Number(v.SMTP_PORT) || 465, security: smtpSecurityOf(v.SMTP_SECURITY, v.SMTP_PORT),
        user: v.SMTP_USER, pass: v.SMTP_PASS, fromName: v.SMTP_FROM_NAME, fromEmail: v.SMTP_FROM_EMAIL,
      });
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      const why = /auth|535|534|Invalid login|Username and Password/i.test(m)
        ? "the user name or password was refused (for Gmail use an App password)."
        : /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|Greeting never received|timeout|private network|Could not find/i.test(m)
          ? "the server could not be reached (check the server name and port)."
          : /wrong version number|SSL routines|certificate|ESOCKET|TLS/i.test(m)
            ? "a secure connection could not be started (the security does not match the port: SSL/TLS with 465, STARTTLS with 587)."
            : "unknown error";
      // The raw error stays in the server log: it could describe whatever answered at that address.
      console.error(`[smtp] Login test for ${v.SMTP_HOST}:${v.SMTP_PORT} failed:`, m);
      throw new SetError(`The mail server did not accept the login: ${why}`, undefined, true);
    }
    return "Email works: the mail server accepted the login.";
  },
  // Writes and deletes a tiny test object (the same rights recordings need).
  recordings: async (v) => {
    if (v.RECORDING_STORAGE !== "s3") return "Recordings are stored in MongoDB (GridFS); nothing else to check.";
    const s3 = new S3Client({
      region: v.AWS_REGION || "ap-south-1",
      maxAttempts: 1,
      ...(v.AWS_ACCESS_KEY_ID && v.AWS_SECRET_ACCESS_KEY ? { credentials: { accessKeyId: v.AWS_ACCESS_KEY_ID, secretAccessKey: v.AWS_SECRET_ACCESS_KEY } } : {}),
    });
    const Key = `connection-test/${Date.now()}-${randomBytes(4).toString("hex")}.txt`;
    try {
      await s3.send(new PutObjectCommand({ Bucket: v.S3_RECORDINGS_BUCKET, Key, Body: "Ukvalley connection test", ContentType: "text/plain" }));
      await s3.send(new DeleteObjectCommand({ Bucket: v.S3_RECORDINGS_BUCKET, Key }));
    } catch (err) {
      const e = err as { name?: string; Code?: string; message?: string };
      const why = e?.name === "NoSuchBucket"
        ? "The bucket does not exist (check the name and region)."
        : /AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|Unauthorized|Forbidden|CredentialsProvider/i.test(`${e?.name} ${e?.Code}`)
          ? "The keys were refused (check the access key, the secret and that they may write to this bucket)."
          : /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|fetch failed/i.test(e?.message || "")
            ? "The storage could not be reached (check the region)."
            : e?.message || "Unknown error";
      throw new SetError(`Could not write to the bucket: ${why}`, undefined, true);
    } finally {
      s3.destroy();
    }
    return `Storage works: a test file was written to the bucket “${v.S3_RECORDINGS_BUCKET}” and deleted again.`;
  },
  // Cloudflare R2 (file storage, blob-store.ts): writes and deletes a tiny test object.
  r2: async (v) => {
    const { r2Check } = await import("@/lib/blob-store");
    try {
      return await r2Check(v);
    } catch (e) {
      throw new SetError(e instanceof Error ? e.message : "The R2 test failed.", undefined, true);
    }
  },
};

/**
 * The mail server must be on the internet: loopback, private and cloud metadata addresses are
 * refused, so "Test" can't probe the server's own network (GrowthValley's assertPublicTarget).
 */
async function assertPublicTarget(group: SetGroup, values: Record<string, string>) {
  if (group !== "smtp" || !values.SMTP_HOST) return;
  const problem = await hostProblem(values.SMTP_HOST.toLowerCase());
  if (problem) throw new SetError(problem, { SMTP_HOST: problem });
}

const testResult = (ok: boolean, message: string) => ({ ok, at: new Date(), message: message.slice(0, 300) });

// --- reading and writing the sets ---------------------------------------------------------------

async function readGroup(group: SetGroup): Promise<{ state: StoredGroup; doc: KeysDoc | null }> {
  if (!hasDatabaseUrl()) throw new SetError("The database is not configured (MONGODB_URI).");
  if (group === "smtp") await (await import("@/lib/smtp-settings")).migrateHrSmtpToSets().catch(() => {});
  const doc = await readDoc();
  return { state: groupStateOf(doc, group), doc };
}

function findSet(state: StoredGroup, id: string): StoredSet {
  const s = state.sets.find((x) => x.id === id);
  if (!s) throw new SetError("Saved set not found. Reload the page.");
  return s;
}

const historyName = (group: SetGroup, label: string) => `${setGroupDef(group)!.title}: “${label}”`;

/** Writes a service's sets (and drops the old single values of its keys: they are in the sets now). */
async function writeGroup(group: SetGroup, state: StoredGroup, by: string, history: { label: string; action: "set" | "removed" | "activated" }) {
  const now = new Date();
  const $unset = Object.fromEntries(setGroupDef(group)!.fields.map((n) => [`values.${n}`, ""]));
  await col().updateOne(
    { _id: ID },
    {
      $set: { [`sets.${group}`]: { ...state, changedAt: now }, updatedAt: now },
      $unset,
      $push: { history: { $each: [{ name: historyName(group, history.label), action: history.action, by, at: now }], $slice: -200 } },
    } as never,
    { upsert: true }
  );
  await refreshIntegrationKeys();
}

const newId = () => randomBytes(6).toString("hex");

/**
 * Tests a form without saving. `id`: the set being edited (its saved secrets
 * fill empty secret boxes). Returns the message; throws SetError.
 */
export async function testSetForm(group: SetGroup, form: Record<string, unknown>, id?: string): Promise<string> {
  let saved: Record<string, string> = {};
  if (id) {
    const { state } = await readGroup(group);
    saved = openSet(findSet(state, id)).values;
  }
  const { values, errors } = setValuesFromForm(group, form, saved);
  if (Object.keys(errors).length) throw new SetError(Object.values(errors)[0], errors);
  await assertPublicTarget(group, values);
  return CHECKS[group](withFallback(group, values));
}

/**
 * Adds a set. The connection is tested first and nothing is saved when it
 * fails, unless `saveAnyway`. The first set is used at once; later ones only
 * with `activate`. Returns the message.
 */
export async function addSet(group: SetGroup, input: { label: string; values: Record<string, unknown>; activate?: boolean; saveAnyway?: boolean }, by: string): Promise<string> {
  const { state } = await readGroup(group);
  if (state.sets.length >= SETS_MAX) throw new SetError(`At most ${SETS_MAX} saved sets. Remove one you no longer need first.`, { label: `At most ${SETS_MAX} saved sets.` });
  const { values, errors } = setValuesFromForm(group, input.values);
  if (Object.keys(errors).length) throw new SetError("Please fix the highlighted fields. Nothing was saved.", errors);
  await assertPublicTarget(group, values);
  let message = "Saved.";
  let lastTest: StoredSet["lastTest"] = null;
  if (!input.saveAnyway) {
    message = await CHECKS[group](withFallback(group, values));
    lastTest = testResult(true, message);
  }
  const now = new Date();
  const id = newId();
  state.sets.push({ id, label: input.label.trim(), values: sealSet(values), createdAt: now, createdBy: by, updatedAt: now, updatedBy: by, lastTest });
  const use = !!input.activate || !state.sets.some((s) => s.id === state.active);
  if (use) state.active = id;
  await writeGroup(group, state, by, { label: input.label.trim(), action: "set" });
  return `${message} ${use ? "This set is in use now." : "Saved as a spare set: click “Use this” to switch to it."}`;
}

/** Changes a set's name and / or values (empty secret boxes keep the saved ones). New values are tested first unless `saveAnyway`. */
export async function editSet(group: SetGroup, id: string, input: { label: string; values?: Record<string, unknown>; saveAnyway?: boolean }, by: string): Promise<string> {
  const { state } = await readGroup(group);
  const set = findSet(state, id);
  let message = "Saved.";
  if (input.label.trim()) set.label = input.label.trim();
  if (input.values) {
    const old = openSet(set).values;
    const { values, errors } = setValuesFromForm(group, input.values, old);
    if (Object.keys(errors).length) throw new SetError("Please fix the highlighted fields. Nothing was saved.", errors);
    await assertPublicTarget(group, values);
    if (!input.saveAnyway) {
      message = await CHECKS[group](withFallback(group, values));
      set.lastTest = testResult(true, message);
    } else set.lastTest = null;
    set.values = sealSet(values);
  }
  set.updatedAt = new Date();
  set.updatedBy = by;
  await writeGroup(group, state, by, { label: set.label, action: "set" });
  return message;
}

/** Makes a set the one in use. */
export async function activateSet(group: SetGroup, id: string, by: string): Promise<string> {
  const { state } = await readGroup(group);
  const set = findSet(state, id);
  if (openSet(set).unreadable.length) throw new SetError(UNREADABLE);
  state.active = id;
  await writeGroup(group, state, by, { label: set.label, action: "activated" });
  return `“${set.label}” is in use now.`;
}

/** Tests a saved set; the result is kept on the set ("Worked / Test failed <time>"). */
export async function testSavedSet(group: SetGroup, id: string): Promise<string> {
  const { state, doc } = await readGroup(group);
  const set = findSet(state, id);
  const { values, unreadable } = openSet(set);
  const all = withFallback(group, values);
  let failure: unknown = null;
  let message = "";
  try {
    if (unreadable.length) throw new SetError(UNREADABLE);
    if (!setReady(group, all)) throw new SetError("This set is not complete. Edit it and fill in the required fields.");
    await assertPublicTarget(group, values);
    message = await CHECKS[group](all);
  } catch (e) {
    failure = e;
    message = e instanceof Error ? e.message : "The test failed.";
  }
  set.lastTest = testResult(!failure, message);
  // A test is not a change of keys: no history entry. The legacy "Main" set is written as a real set only when it is stored already.
  if (doc?.sets?.[group]) {
    await col().updateOne({ _id: ID, [`sets.${group}.sets.id`]: id } as never, { $set: { [`sets.${group}.sets.$.lastTest`]: set.lastTest } } as never);
  } else {
    await col().updateOne({ _id: ID }, { $set: { [`sets.${group}`]: state }, $unset: Object.fromEntries(setGroupDef(group)!.fields.map((n) => [`values.${n}`, ""])) } as never);
    await refreshIntegrationKeys();
  }
  if (failure) throw failure instanceof SetError ? failure : new SetError(message);
  return message;
}

/** Removes a set. Removing the one in use makes the newest remaining set active, else .env is used again. */
export async function removeSet(group: SetGroup, id: string, by: string): Promise<string> {
  const { state } = await readGroup(group);
  const set = findSet(state, id);
  if (group === "r2") {
    // Every file remembers its R2 set (blob-store.ts): a set that still holds files can't go.
    const { r2FilesOfSet } = await import("@/lib/blob-store");
    const n = await r2FilesOfSet(id);
    if (n.recordings) throw new SetError(`This set is still needed to play ${n.recordings} recording(s) stored in its bucket. It can be removed once they are deleted (retention period, or Delete recording), or moved (Settings → File storage).`);
    if (n.resumes) throw new SetError(`This set still holds ${n.resumes} resume(s). Move them to another place first (Settings → File storage → Move existing files).`);
  }
  state.sets = state.sets.filter((s) => s.id !== id);
  if (state.active === id) state.active = newestSet(state.sets)?.id ?? null;
  await writeGroup(group, state, by, { label: set.label, action: "removed" });
  const next = state.sets.find((s) => s.id === state.active);
  return `“${set.label}” was removed.${next ? ` “${next.label}” is in use now.` : ""}`;
}

/** The values of one saved set (empty fields filled from .env / defaults), or null when it is gone (blob-store.ts: files saved with an R2 set). */
export async function savedSetValues(group: SetGroup, id: string): Promise<Record<string, string> | null> {
  const doc = await readDoc();
  const set = groupStateOf(doc, group).sets.find((s) => s.id === id);
  return set ? withFallback(group, openSet(set).values) : null;
}

/** The id of the set in use of a service (null: .env / nothing). */
export async function activeSetId(group: SetGroup): Promise<string | null> {
  const doc = await readDoc().catch(() => null);
  const state = groupStateOf(doc, group);
  return state.sets.some((s) => s.id === state.active) ? state.active : null;
}
