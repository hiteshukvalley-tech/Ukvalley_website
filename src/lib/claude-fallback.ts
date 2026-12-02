import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { claudeKeyCandidates } from "@/lib/integration-keys";

// Automatic fallback between saved Claude keys (Settings → AI assistant):
// when Claude refuses a key (invalid key, rate limit, or 402 out of credit),
// the same request is tried once with each further key from
// claudeKeyCandidates() — the key in use first, then the other saved keys,
// then the .env key. claudeKeyCandidates() lists only the key in use when the
// fallback setting is off, so this then behaves like a single key.

/** A refusal of the key itself, which another key may not have. */
export const isKeyFailure = (e: unknown) =>
  e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.RateLimitError || (e instanceof Anthropic.APIError && e.status === 402);

/** One client per key, rebuilt only when the options change (kept per caller). */
export function clientCache(options: { maxRetries: number; timeout: number }) {
  const clients = new Map<string, Anthropic>();
  return (apiKey: string | undefined): Anthropic => {
    const k = apiKey ?? "";
    let c = clients.get(k);
    if (!c) {
      c = new Anthropic({ ...options, ...(apiKey ? { apiKey } : {}) });
      if (clients.size > 20) clients.clear();
      clients.set(k, c);
    }
    return c;
  };
}

/** Runs `run` with the key in use; on a key failure, once with each further key. */
export async function withClaudeKeys<T>(client: (apiKey: string | undefined) => Anthropic, run: (c: Anthropic) => Promise<T>): Promise<T> {
  const keys = claudeKeyCandidates();
  const list: (string | undefined)[] = keys.length ? keys : [undefined];
  let last: unknown;
  for (let n = 0; n < list.length; n++) {
    try {
      return await run(client(list[n]));
    } catch (e) {
      last = e;
      if (!isKeyFailure(e) || n === list.length - 1) throw e;
      console.warn(`[claude] key ${n + 1} of ${list.length} was refused (${(e as { status?: number }).status ?? "error"}); trying the next saved key.`);
    }
  }
  throw last;
}
