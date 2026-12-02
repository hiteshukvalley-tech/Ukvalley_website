import "server-only";
import { randomUUID } from "node:crypto";
import { hasDatabaseUrl } from "@/lib/db/client";
import {
  INTEGRATION_KEYS_DOC_ID, decrypt, encrypt, integrationKey, integrationKeysCollection, refreshIntegrationKeys,
  type StoredClaudeKey,
} from "@/lib/integration-keys";
import { AI_KEYS_MAX, LEGACY_KEY_ID, orderKeys, type AiKeyView, type AiStatus } from "@/lib/ai-keys-shared";

// Settings → AI assistant (GrowthValley's System → Settings → AI assistant):
// several saved Claude API keys, one "In use", with automatic fallback to the
// others. Server-only. Stored in the API keys document (integration-keys.ts),
// each key encrypted like every other secret there; the key in use is what
// integrationKey("ANTHROPIC_API_KEY") returns, so the AI interviews and the
// HR AI helpers use it without any change.
//
// A single Claude key saved earlier in Site settings → API keys (values.
// ANTHROPIC_API_KEY) shows here as "Main key" (id "legacy") until it is edited
// or removed; editing it turns it into a normal saved key.

const col = integrationKeysCollection;
const ID = INTEGRATION_KEYS_DOC_ID;

async function readDoc() {
  return col().findOne({ _id: ID });
}

async function afterWrite() {
  await refreshIntegrationKeys();
}

const history = (action: "set" | "removed", by: string) => ({
  $push: { history: { $each: [{ name: "ANTHROPIC_API_KEY", action, by, at: new Date() }], $slice: -200 } },
});

/** Everything the AI assistant section shows. Never a key itself (only its last 4 characters). */
export async function aiStatus(): Promise<AiStatus> {
  await refreshIntegrationKeys().catch(() => {});
  const doc = hasDatabaseUrl() ? await readDoc().catch(() => null) : null;
  const saved = doc?.claudeKeys ?? [];
  const keys: AiKeyView[] = saved.map((k) => ({
    id: k.id, label: k.label, hint: `••••${k.last4}`, createdAt: new Date(k.createdAt).toISOString(), createdBy: k.createdBy,
    updatedAt: new Date(k.updatedAt).toISOString(), active: k.id === doc?.claudeActive,
    unreadable: decrypt(k.enc) === null,
    lastTest: k.lastTest ? { ok: k.lastTest.ok, at: new Date(k.lastTest.at).toISOString(), message: k.lastTest.message } : null,
  }));
  const legacy = doc?.values?.ANTHROPIC_API_KEY;
  if (legacy) {
    keys.push({
      id: LEGACY_KEY_ID, label: "Main key", hint: `••••${legacy.last4}`, createdAt: new Date(legacy.updatedAt).toISOString(),
      createdBy: legacy.updatedBy, updatedAt: new Date(legacy.updatedAt).toISOString(),
      active: !keys.some((k) => k.active), unreadable: decrypt(legacy.enc) === null, lastTest: null,
    });
  }
  const using = keys.find((k) => k.active);
  const envKey = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  return {
    keys: orderKeys(keys),
    configured: Boolean(integrationKey("ANTHROPIC_API_KEY")) || Boolean(process.env.ANTHROPIC_AUTH_TOKEN?.trim()),
    source: using && !using.unreadable ? "saved" : envKey ? "env" : "none",
    envKey,
    model: integrationKey("AI_INTERVIEW_MODEL") || "claude-opus-5-5",
    autoFallback: doc?.claudeAutoFallback !== false,
    maxKeys: AI_KEYS_MAX,
    mockMode: integrationKey("AI_INTERVIEW_PROVIDER") === "mock",
  };
}

/** The plain key of a saved key (for Test), or null. */
export async function readAiKey(id: string): Promise<string | null> {
  const doc = await readDoc();
  if (id === LEGACY_KEY_ID) return doc?.values?.ANTHROPIC_API_KEY ? decrypt(doc.values.ANTHROPIC_API_KEY.enc) : null;
  const k = doc?.claudeKeys?.find((x) => x.id === id);
  return k ? decrypt(k.enc) : null;
}

export async function countAiKeys(): Promise<number> {
  const doc = await readDoc();
  return (doc?.claudeKeys?.length ?? 0) + (doc?.values?.ANTHROPIC_API_KEY ? 1 : 0);
}

/** Adds a key. The first one (or `activate`) is used straight away. */
export async function addAiKey(input: { label: string; apiKey: string; activate: boolean; test?: { ok: boolean; message?: string } }, by: string): Promise<string> {
  const now = new Date();
  const doc = await readDoc();
  const id = randomUUID();
  const key: StoredClaudeKey = {
    id, label: input.label, enc: encrypt(input.apiKey), last4: input.apiKey.slice(-4), createdAt: now, createdBy: by, updatedAt: now,
    ...(input.test ? { lastTest: { ...input.test, at: now } } : {}),
  };
  const first = !doc?.claudeKeys?.length && !doc?.values?.ANTHROPIC_API_KEY;
  await col().updateOne(
    { _id: ID },
    {
      $push: { claudeKeys: key, ...history("set", by).$push },
      $set: { updatedAt: now, ...(first || input.activate ? { claudeActive: id } : {}) },
      $setOnInsert: { values: {} },
    } as never,
    { upsert: true }
  );
  await afterWrite();
  return id;
}

/**
 * Renames a key and / or replaces it. The older single key ("legacy") becomes
 * a normal saved key here, keeping its "In use" state.
 */
export async function editAiKey(id: string, input: { label: string; apiKey?: string; test?: { ok: boolean; message?: string } }, by: string): Promise<boolean> {
  const now = new Date();
  const doc = await readDoc();
  if (id === LEGACY_KEY_ID) {
    const legacy = doc?.values?.ANTHROPIC_API_KEY;
    const plain = input.apiKey || (legacy ? decrypt(legacy.enc) : null);
    if (!legacy || !plain) return false;
    const wasActive = !doc?.claudeKeys?.some((k) => k.id === doc.claudeActive);
    const newId = randomUUID();
    const key: StoredClaudeKey = {
      id: newId, label: input.label, enc: encrypt(plain), last4: plain.slice(-4), createdAt: new Date(legacy.updatedAt), createdBy: legacy.updatedBy, updatedAt: now,
      ...(input.test ? { lastTest: { ...input.test, at: now } } : {}),
    };
    await col().updateOne(
      { _id: ID },
      {
        $push: { claudeKeys: key, ...(input.apiKey ? history("set", by).$push : {}) },
        $unset: { "values.ANTHROPIC_API_KEY": "" },
        $set: { updatedAt: now, ...(wasActive ? { claudeActive: newId } : {}) },
      } as never
    );
    await afterWrite();
    return true;
  }
  const set: Record<string, unknown> = { "claudeKeys.$.label": input.label, "claudeKeys.$.updatedAt": now, updatedAt: now };
  if (input.apiKey) {
    set["claudeKeys.$.enc"] = encrypt(input.apiKey);
    set["claudeKeys.$.last4"] = input.apiKey.slice(-4);
    set["claudeKeys.$.lastTest"] = input.test ? { ...input.test, at: now } : null;
  }
  const res = await col().updateOne(
    { _id: ID, "claudeKeys.id": id },
    { $set: set, ...(input.apiKey ? history("set", by) : {}) } as never
  );
  await afterWrite();
  return res.matchedCount > 0;
}

/** Marks a key "In use". */
export async function activateAiKey(id: string): Promise<boolean> {
  const doc = await readDoc();
  if (id === LEGACY_KEY_ID) {
    if (!doc?.values?.ANTHROPIC_API_KEY) return false;
    await col().updateOne({ _id: ID }, { $unset: { claudeActive: "" }, $set: { updatedAt: new Date() } });
  } else {
    if (!doc?.claudeKeys?.some((k) => k.id === id)) return false;
    await col().updateOne({ _id: ID }, { $set: { claudeActive: id, updatedAt: new Date() } });
  }
  await afterWrite();
  return true;
}

/**
 * Removes a key. When it was in use, the newest other saved key is used
 * instead (else the older single key, else .env). Returns the label of the
 * key now in use, "" when none, or null when the key didn't exist.
 */
export async function removeAiKey(id: string, by: string): Promise<string | null> {
  const doc = await readDoc();
  const now = new Date();
  if (id === LEGACY_KEY_ID) {
    if (!doc?.values?.ANTHROPIC_API_KEY) return null;
    // It was in use when no saved key is marked: the newest saved key takes over.
    const keys = [...(doc.claudeKeys ?? [])].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    const next = keys.some((k) => k.id === doc.claudeActive) ? null : keys[0];
    await col().updateOne(
      { _id: ID },
      { $unset: { "values.ANTHROPIC_API_KEY": "" }, $set: { updatedAt: now, ...(next ? { claudeActive: next.id } : {}) }, ...history("removed", by) } as never
    );
  } else {
    const k = doc?.claudeKeys?.find((x) => x.id === id);
    if (!k) return null;
    const others = (doc!.claudeKeys ?? []).filter((x) => x.id !== id).sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    const wasActive = doc!.claudeActive === id;
    await col().updateOne(
      { _id: ID },
      {
        $pull: { claudeKeys: { id } },
        ...(wasActive && others[0] ? { $set: { claudeActive: others[0].id, updatedAt: now } } : { $set: { updatedAt: now } }),
        ...(wasActive && !others[0] ? { $unset: { claudeActive: "" } } : {}),
        ...history("removed", by),
      } as never
    );
  }
  await afterWrite();
  const after = await aiStatus();
  return after.keys.find((x) => x.active)?.label ?? "";
}

/** Notes the result of a Test on a saved key. */
export async function recordAiKeyTest(id: string, result: { ok: boolean; message?: string }) {
  if (id === LEGACY_KEY_ID) return;
  await col().updateOne({ _id: ID, "claudeKeys.id": id }, { $set: { "claudeKeys.$.lastTest": { ...result, at: new Date() } } });
}

/** Automatic fallback on / off. */
export async function saveAiFallback(on: boolean) {
  await col().updateOne({ _id: ID }, { $set: { claudeAutoFallback: on, updatedAt: new Date() }, $setOnInsert: { values: {} } } as never, { upsert: true });
  await afterWrite();
}
