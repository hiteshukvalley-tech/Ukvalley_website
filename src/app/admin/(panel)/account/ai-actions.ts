"use server";

import Anthropic from "@anthropic-ai/sdk";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { canManageKeys } from "@/lib/admin-access";
import { hasDatabaseUrl } from "@/lib/db/client";
import { keyDef } from "@/lib/integration-keys-shared";
import { integrationKey, saveIntegrationKeys } from "@/lib/integration-keys";
import { AI_KEYS_MAX, aiKeyFormErrors } from "@/lib/ai-keys-shared";
import {
  activateAiKey, addAiKey, aiStatus, countAiKeys, editAiKey, readAiKey, recordAiKeyTest, removeAiKey, saveAiFallback,
} from "@/lib/ai-keys";

// Settings → AI assistant (GrowthValley's AccountSettings → AiSection). Everyone
// sees the status; only admins (canManageKeys) change the keys.

export type AiResult = {
  ok: boolean;
  message: string;
  errors?: Record<string, string>;
  /** the key was refused by Claude: the form offers "Save anyway" */
  canSaveAnyway?: boolean;
};

const NO_DB = "The database is not configured (MONGODB_URI), so keys can't be saved here.";
const LOCKED = "Only admins can change the AI keys.";

async function editor() {
  const me = await requireAdmin();
  return canManageKeys(me.role, me.access) ? me : null;
}

function refresh() {
  revalidatePath("/admin/account");
  revalidatePath("/admin/settings");
  revalidatePath("/admin/settings/api-keys");
}

/** Checks a key with Claude (and that the chosen model exists for it). Never throws. */
async function checkKey(apiKey: string, model = integrationKey("AI_INTERVIEW_MODEL") || "claude-opus-5-5"): Promise<{ ok: boolean; message: string }> {
  try {
    const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 20_000 });
    const info = await client.models.retrieve(model).catch((e) => {
      if (e instanceof Anthropic.NotFoundError) return null;
      throw e;
    });
    return info
      ? { ok: true, message: `The key works, and ${info.display_name ?? model} is available.` }
      : { ok: false, message: `The key works, but the model "${model}" wasn't found. Check the model ID.` };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, message: "Claude refused this key: it is wrong or was deleted." };
    if (e instanceof Anthropic.PermissionDeniedError) return { ok: false, message: "This key isn't allowed to use the API (check its workspace and permissions)." };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, message: "This key hit its rate limit or has no credit left." };
    if (e instanceof Anthropic.APIError && e.status === 402) return { ok: false, message: "This key's account has no credit left." };
    return { ok: false, message: e instanceof Error ? `Claude could not be reached: ${e.message}`.slice(0, 300) : "Claude could not be reached." };
  }
}

const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Test a key typed in the form (not saved). */
export async function testTypedAiKeyAction(apiKey: string): Promise<AiResult> {
  if (!(await editor())) return { ok: false, message: LOCKED };
  const key = clean(apiKey);
  const errors = aiKeyFormErrors({ label: "", apiKey: key }, { editing: false, forTest: true });
  if (Object.keys(errors).length) return { ok: false, message: Object.values(errors)[0], errors };
  const r = await checkKey(key);
  return { ok: r.ok, message: r.ok ? `${r.message} Click “Save” to keep it.` : r.message };
}

/** Adds a new key (checked with Claude first, unless "Save anyway"). */
export async function addAiKeyAction(input: { label: string; apiKey: string; activate: boolean; saveAnyway?: boolean }): Promise<AiResult> {
  const me = await editor();
  if (!me) return { ok: false, message: LOCKED };
  if (!hasDatabaseUrl()) return { ok: false, message: NO_DB };
  const label = clean(input.label);
  const apiKey = clean(input.apiKey);
  const errors = aiKeyFormErrors({ label, apiKey }, { editing: false });
  if (Object.keys(errors).length) return { ok: false, message: "Please fix the highlighted fields.", errors };
  try {
    if ((await countAiKeys()) >= AI_KEYS_MAX) return { ok: false, message: `At most ${AI_KEYS_MAX} keys. Remove one you no longer need first.` };
    const test = await checkKey(apiKey);
    if (!test.ok && !input.saveAnyway) return { ok: false, message: test.message, errors: { apiKey: test.message }, canSaveAnyway: true };
    await addAiKey({ label, apiKey, activate: !!input.activate, test }, me.email);
  } catch (e) {
    return { ok: false, message: `Could not save: ${e instanceof Error ? e.message : "database error"}` };
  }
  refresh();
  const now = await aiStatus();
  const inUse = now.keys.find((k) => k.active)?.label === label;
  return { ok: true, message: inUse ? `“${label}” saved and in use.` : `“${label}” saved as a spare key.` };
}

/** Renames a key and / or replaces it (a new key is checked first). */
export async function editAiKeyAction(id: string, input: { label: string; apiKey?: string; saveAnyway?: boolean }): Promise<AiResult> {
  const me = await editor();
  if (!me) return { ok: false, message: LOCKED };
  if (!hasDatabaseUrl()) return { ok: false, message: NO_DB };
  const label = clean(input.label);
  const apiKey = clean(input.apiKey);
  const errors = aiKeyFormErrors({ label, apiKey }, { editing: true });
  if (Object.keys(errors).length) return { ok: false, message: "Please fix the highlighted fields.", errors };
  try {
    let test: { ok: boolean; message: string } | undefined;
    if (apiKey) {
      test = await checkKey(apiKey);
      if (!test.ok && !input.saveAnyway) return { ok: false, message: test.message, errors: { apiKey: test.message }, canSaveAnyway: true };
    }
    if (!(await editAiKey(String(id), { label, ...(apiKey ? { apiKey } : {}), ...(test ? { test } : {}) }, me.email))) {
      return { ok: false, message: "This key no longer exists. Reload the page." };
    }
  } catch (e) {
    return { ok: false, message: `Could not save: ${e instanceof Error ? e.message : "database error"}` };
  }
  refresh();
  return { ok: true, message: apiKey ? `“${label}” replaced.` : `“${label}” saved.` };
}

export async function activateAiKeyAction(id: string): Promise<AiResult> {
  if (!(await editor())) return { ok: false, message: LOCKED };
  try {
    if (!(await activateAiKey(String(id)))) return { ok: false, message: "This key no longer exists. Reload the page." };
  } catch (e) {
    return { ok: false, message: `Could not switch: ${e instanceof Error ? e.message : "database error"}` };
  }
  refresh();
  const label = (await aiStatus()).keys.find((k) => k.active)?.label ?? "The key";
  return { ok: true, message: `“${label}” is in use now.` };
}

/** Tests a saved key and notes the result on it. */
export async function testSavedAiKeyAction(id: string): Promise<AiResult> {
  if (!(await editor())) return { ok: false, message: LOCKED };
  const key = await readAiKey(String(id)).catch(() => null);
  if (!key) return { ok: false, message: "This key can't be read any more (the server's secret key changed). Edit it and paste the key again." };
  const r = await checkKey(key);
  await recordAiKeyTest(String(id), { ok: r.ok, ...(r.ok ? {} : { message: r.message }) }).catch(() => {});
  refresh();
  return { ok: r.ok, message: r.message };
}

export async function removeAiKeyAction(id: string): Promise<AiResult> {
  const me = await editor();
  if (!me) return { ok: false, message: LOCKED };
  try {
    const now = await removeAiKey(String(id), me.email);
    if (now === null) return { ok: false, message: "This key no longer exists. Reload the page." };
    refresh();
    return { ok: true, message: now ? `Key removed. “${now}” is in use now.` : "Key removed." };
  } catch (e) {
    return { ok: false, message: `Could not remove: ${e instanceof Error ? e.message : "database error"}` };
  }
}

/** Model and automatic fallback. A new model is checked with the key in use. */
export async function saveAiOptionsAction(input: { model: string; autoFallback: boolean }): Promise<AiResult> {
  const me = await editor();
  if (!me) return { ok: false, message: LOCKED };
  if (!hasDatabaseUrl()) return { ok: false, message: NO_DB };
  const model = clean(input.model);
  const err = model ? keyDef("AI_INTERVIEW_MODEL")!.check(model) : null;
  if (err) return { ok: false, message: err, errors: { model: err } };
  const current = integrationKey("AI_INTERVIEW_MODEL") || "claude-opus-5-5";
  try {
    if (model && model !== current) {
      const key = integrationKey("ANTHROPIC_API_KEY");
      if (key && integrationKey("AI_INTERVIEW_PROVIDER") !== "mock") {
        const r = await checkKey(key, model);
        if (!r.ok) return { ok: false, message: r.message, errors: { model: r.message } };
      }
      await saveIntegrationKeys({ set: { AI_INTERVIEW_MODEL: model }, remove: [] }, me.email);
    } else if (!model) {
      await saveIntegrationKeys({ set: {}, remove: ["AI_INTERVIEW_MODEL"] }, me.email);
    }
    await saveAiFallback(!!input.autoFallback);
  } catch (e) {
    return { ok: false, message: `Could not save: ${e instanceof Error ? e.message : "database error"}` };
  }
  refresh();
  revalidatePath("/admin/ai-interviews/settings");
  return { ok: true, message: "AI settings saved." };
}
