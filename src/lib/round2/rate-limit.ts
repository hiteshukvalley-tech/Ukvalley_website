// Per-visitor request budgets for the public booking page (in memory, per
// server), as GrowthValley: 300 page reads and 40 changes per 15 minutes,
// counted over every token (guessing links is pointless anyway).

const WINDOW_MS = 15 * 60_000;
const MAX_KEYS = 5000;
const g = globalThis as unknown as { _round2Hits?: Map<string, number[]> };

/** True when this key has used up `limit` requests in the window (the request is counted). */
export function limited(key: string, limit: number, now = Date.now()): boolean {
  const hits = (g._round2Hits ??= new Map<string, number[]>());
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.delete(key);
  hits.set(key, recent);
  if (hits.size > MAX_KEYS) {
    for (const [k, v] of hits) if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
    // Still full: drop the oldest keys (Map keeps insertion order).
    for (const k of hits.keys()) {
      if (hits.size <= MAX_KEYS) break;
      if (k !== key) hits.delete(k);
    }
  }
  return recent.length > limit;
}

export const READ_LIMIT = 300;
export const WRITE_LIMIT = 40;
