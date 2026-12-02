// A small in-memory sliding-window limiter (per server process), for the
// shared report links and "Ask AI". Pure, so the unit tests use it.

export function makeLimiter(windowMs: number, max: number, maxKeys = 5000) {
  const hits = new Map<string, number[]>();
  /** True when `key` has used up its requests in the window (this one is counted). */
  return function limited(key: string, now = Date.now()): boolean {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return true;
    }
    recent.push(now);
    hits.delete(key);
    hits.set(key, recent);
    // Bounded memory: drop the least recently used keys.
    for (const k of hits.keys()) {
      if (hits.size <= maxKeys) break;
      hits.delete(k);
    }
    return false;
  };
}
