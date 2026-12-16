interface WindowBucket {
  windowStartedAt: number;
  count: number;
  lastSeenAt: number;
}

/**
 * Small bounded per-process fixed-window limiter. It is appropriate only while
 * Skribbly runs one backend instance; keys and counters are lost on restart.
 */
export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, WindowBucket>();

  constructor(
    private readonly maxKeys = 20_000,
    private readonly now: () => number = Date.now,
  ) {}

  allow(key: string, limit: number, windowMs: number): boolean {
    const currentTime = this.now();
    let bucket = this.buckets.get(key);
    if (!bucket || currentTime - bucket.windowStartedAt >= windowMs || currentTime < bucket.windowStartedAt) {
      bucket = { windowStartedAt: currentTime, count: 0, lastSeenAt: currentTime };
    }

    bucket.count += 1;
    bucket.lastSeenAt = currentTime;
    // Reinsert to keep the map ordered by most recently used key.
    this.buckets.delete(key);
    this.buckets.set(key, bucket);

    if (this.buckets.size > this.maxKeys) this.prune(currentTime, windowMs);
    return bucket.count <= limit;
  }

  removePrefix(prefix: string): void {
    for (const key of this.buckets.keys()) {
      if (key.startsWith(prefix)) this.buckets.delete(key);
    }
  }

  get size(): number {
    return this.buckets.size;
  }

  clear(): void {
    this.buckets.clear();
  }

  private prune(currentTime: number, windowMs: number): void {
    for (const [key, bucket] of this.buckets) {
      if (currentTime - bucket.lastSeenAt > windowMs * 2) this.buckets.delete(key);
      if (this.buckets.size <= this.maxKeys) return;
    }
    while (this.buckets.size > this.maxKeys) {
      const oldest = this.buckets.keys().next().value as string | undefined;
      if (oldest === undefined) return;
      this.buckets.delete(oldest);
    }
  }
}
