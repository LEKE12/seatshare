/**
 * An in-memory sliding-window limiter: at most `limit` takes per key in any `windowMs`. Per process only, so on a
 * serverless host it is a soft cap per warm instance, not a global one. Keys are capped (oldest evicted) to bound memory.
 */
export function createRateLimiter(opts: { limit: number; windowMs: number; now?: () => number; maxKeys?: number }) {
  const now = opts.now ?? Date.now;
  const maxKeys = opts.maxKeys ?? 10_000;
  const hits = new Map<string, number[]>();
  return {
    /** Records a take and returns true, or returns false (recording nothing) when the key is over the limit. */
    take(key: string): boolean {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((at) => t - at < opts.windowMs);
      hits.delete(key);
      if (recent.length >= opts.limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(t);
      hits.set(key, recent);
      while (hits.size > maxKeys) hits.delete(hits.keys().next().value!);
      return true;
    },
    size: () => hits.size,
    reset: () => hits.clear(),
  };
}
