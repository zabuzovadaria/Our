interface Bucket {
  tokens: number;
  at: number;
}

const buckets = new Map<string, Bucket>();

/** Ведро с жетонами: capacity — всплеск, perSec — восстановление. */
export function allow(key: string, capacity: number, perSec: number): boolean {
  const t = Date.now();
  const b = buckets.get(key) ?? { tokens: capacity, at: t };
  b.tokens = Math.min(capacity, b.tokens + ((t - b.at) / 1000) * perSec);
  b.at = t;
  const ok = b.tokens >= 1;
  if (ok) b.tokens -= 1;
  buckets.set(key, b);
  return ok;
}

const sweep = setInterval(() => {
  const cutoff = Date.now() - 60 * 60_000;
  for (const [k, b] of buckets) if (b.at < cutoff) buckets.delete(k);
}, 10 * 60_000);
sweep.unref();
