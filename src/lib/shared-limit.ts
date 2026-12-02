import "server-only";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { makeLimiter } from "@/lib/ai-interview/rate-limit";
import { LIMITS_COLLECTION, hitSharedLimit, type LimitCollection, type LimitDoc } from "@/lib/shared-limit-core";

// Rate limits shared by every server instance and kept across restarts (shared-limit-core.ts):
// the "rateLimits" collection, with a TTL index on the window end. Server-only.

const g = globalThis as unknown as { _rateLimitIndex?: Promise<void>; _rateLimitLocal?: Map<string, (key: string) => boolean> };
const col = () => getDb().collection<LimitDoc>(LIMITS_COLLECTION);

function ensureIndex(): Promise<void> {
  g._rateLimitIndex ??= col()
    .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    .then(
      () => undefined,
      (e) => {
        g._rateLimitIndex = undefined;
        console.error("[rate-limit] could not create the TTL index:", e instanceof Error ? e.message : e);
      }
    );
  return g._rateLimitIndex;
}

/**
 * Counts one request of `key` under `scope` and returns true when it is over `max` in the window.
 * Without a database (local tests) an in-memory limiter of this process is used; on a database
 * error the action is allowed (fail open) and the error is logged.
 */
export async function sharedLimited(scope: string, key: string, windowMs: number, max: number): Promise<boolean> {
  if (!hasDatabaseUrl()) {
    const local = (g._rateLimitLocal ??= new Map());
    const id = `${scope}:${windowMs}:${max}`;
    if (!local.has(id)) local.set(id, makeLimiter(windowMs, max));
    return local.get(id)!(key.toLowerCase());
  }
  await ensureIndex();
  return hitSharedLimit(col() as unknown as LimitCollection, scope, key, windowMs, max);
}
