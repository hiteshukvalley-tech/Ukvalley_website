// Settings → AI assistant: the shapes and checks shared by the page, the server
// actions and the tests. Client-safe (no database code). See ai-keys.ts.

export const AI_KEYS_MAX = 5;
export const AI_KEY_LABEL_MAX = 60;
/** The single Claude key saved before several keys could be kept (Site settings → API keys). */
export const LEGACY_KEY_ID = "legacy";

/** A Claude API key: sk-ant-… with no spaces (the same rule as GrowthValley). */
export const AI_KEY_RE = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;

export type AiKeyView = {
  id: string;
  label: string;
  /** "••••" + last 4 characters */
  hint: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  active: boolean;
  /** saved, but it can't be decrypted any more (AUTH_SECRET changed) */
  unreadable: boolean;
  lastTest: { ok: boolean; at: string; message?: string } | null;
};

export type AiStatus = {
  keys: AiKeyView[];
  configured: boolean;
  /** where the key in use comes from */
  source: "saved" | "env" | "none";
  /** a key is also set in the server's .env (the last fallback) */
  envKey: boolean;
  model: string;
  autoFallback: boolean;
  maxKeys: number;
  /** AI mode is "test mode" (Site settings → API keys): Claude isn't called */
  mockMode: boolean;
};

/** The key in use first, then the newest. */
export function orderKeys<T extends { active: boolean; createdAt: string }>(keys: T[]): T[] {
  return [...keys].sort((a, b) => (a.active === b.active ? b.createdAt.localeCompare(a.createdAt) : a.active ? -1 : 1));
}

/** Field errors for the add / edit form; empty when it is fine. `forTest`: only the key is needed. */
export function aiKeyFormErrors(v: { label: string; apiKey: string }, opts: { editing: boolean; forTest?: boolean }): Record<string, string> {
  const e: Record<string, string> = {};
  const label = v.label.trim();
  if (!opts.forTest) {
    if (!label) e.label = "Give it a name, e.g. Main key or Backup key.";
    else if (label.length > AI_KEY_LABEL_MAX) e.label = `Use ${AI_KEY_LABEL_MAX} characters or fewer.`;
  }
  if (v.apiKey && !AI_KEY_RE.test(v.apiKey)) e.apiKey = "A Claude API key starts with sk-ant- (copy it from console.anthropic.com → API keys).";
  else if (!v.apiKey && (!opts.editing || opts.forTest)) e.apiKey = "Enter the Claude API key.";
  return e;
}

/**
 * What happens to the AI when this key is removed (the confirm message, as on
 * GrowthValley): the next key used, the .env key, or the AI stops.
 */
export function afterRemoveText(keys: AiKeyView[], id: string, envKey: boolean): string {
  const k = keys.find((x) => x.id === id);
  if (!k || !k.active) return "";
  const next = keys.filter((x) => x.id !== id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (next) return ` “${next.label}” will be used instead.`;
  if (envKey) return " The key in the server settings (.env) will be used again.";
  return " AI interviews and the AI writing help stop working until a new key is added.";
}
