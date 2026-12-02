// Rate limits kept in MongoDB, so they survive a restart and every server instance counts the same
// requests (GrowthValley keeps its HR limits per server; a restart must not reset them here).
// Pure, with the collection passed in, so the unit tests use a fake one. shared-limit.ts wires it.
//
// A fixed window per key: one small document "<scope>:<key>:<window number>" whose count goes up
// with an atomic $inc (upsert), and whose expiresAt (the end of the window) lets MongoDB's TTL
// index remove it afterwards.

export const LIMITS_COLLECTION = "rateLimits";

export type LimitDoc = { _id: string; count: number; expiresAt: Date };

/** The part of a MongoDB collection the limiter uses. */
export type LimitCollection = {
  findOneAndUpdate(
    filter: { _id: string },
    update: { $inc: { count: number }; $setOnInsert: { expiresAt: Date } },
    options: { upsert: true; returnDocument: "after" }
  ): Promise<LimitDoc | null>;
};

/** The counter document of `key` in the window holding `now`: its id and when the window ends. */
export function limitSlot(scope: string, key: string, windowMs: number, now = Date.now()): { id: string; expiresAt: Date } {
  const n = Math.floor(now / windowMs);
  return { id: `${scope}:${key.toLowerCase()}:${n}`, expiresAt: new Date((n + 1) * windowMs) };
}

/**
 * Counts this request and says whether `key` has gone over `max` in the window (true = refuse).
 * Fails open: when the database errors, the action is allowed and the error is logged.
 */
export async function hitSharedLimit(
  col: LimitCollection,
  scope: string,
  key: string,
  windowMs: number,
  max: number,
  now = Date.now(),
  log: (msg: string) => void = (m) => console.error(m)
): Promise<boolean> {
  const { id, expiresAt } = limitSlot(scope, key, windowMs, now);
  try {
    const doc = await col.findOneAndUpdate({ _id: id }, { $inc: { count: 1 }, $setOnInsert: { expiresAt } }, { upsert: true, returnDocument: "after" });
    return (doc?.count ?? 0) > max;
  } catch (e) {
    log(`[rate-limit] ${scope}: the counter could not be read, the action is allowed: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}
