interface Bucket {
  count: number;
  resetAt: number;
}

interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

const buckets = new Map<string, Bucket>();

// A key can hold a name that the caller picks (`outside:<host>`), so ended buckets go away.
const SWEEP_MS = 60_000;
let nextSweep = 0;
function sweep(now: number): void {
  if (now < nextSweep) return;
  nextSweep = now + SWEEP_MS;
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
}

export function checkRateLimit(key: string, options: RateLimitOptions): RateLimitResult {
  const now = Date.now();
  sweep(now);
  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + options.windowMs });
    return { allowed: true, remaining: options.limit - 1, retryAfterMs: 0 };
  }

  if (bucket.count >= options.limit) {
    return { allowed: false, remaining: 0, retryAfterMs: bucket.resetAt - now };
  }

  bucket.count += 1;
  return {
    allowed: true,
    remaining: options.limit - bucket.count,
    retryAfterMs: 0
  };
}

/** Test-only — clears all buckets. Do not call from production code. */
export function __resetRateLimiterForTests(): void {
  buckets.clear();
  nextSweep = 0;
}

/** Test-only. */
export function __bucketCountForTests(): number {
  return buckets.size;
}
