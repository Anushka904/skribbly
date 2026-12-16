export interface SocketEventRateLimitOptions {
  windowMs: number;
  maxEventsPerWindow: number;
  roomCreateMaxPerMinute: number;
  roomJoinMaxPerMinute: number;
  chatMaxPerWindow: number;
}
const DEFAULTS: SocketEventRateLimitOptions = {
  windowMs: 10_000, maxEventsPerWindow: 240,
  roomCreateMaxPerMinute: 5, roomJoinMaxPerMinute: 12, chatMaxPerWindow: 12,
};
interface Bucket { startedAt: number; count: number; }
interface Rule { key: string; windowMs: number; maximum: number; }
export class SocketEventRateLimiter {
  private readonly buckets = new Map<string, Map<string, Bucket>>();
  private readonly options: SocketEventRateLimitOptions;
  constructor(options: Partial<SocketEventRateLimitOptions> = {}, private readonly now: () => number = Date.now) {
    this.options = { ...DEFAULTS, ...options };
  }
  allow(socketId: string, eventName: string): boolean {
    // DrawingSessionManager has its own drawer authorization and stricter rate/size limits.
    if (eventName.startsWith("drawing:")) return true;
    const rules: Rule[] = [{ key: "all", windowMs: this.options.windowMs, maximum: this.options.maxEventsPerWindow }];
    if (eventName === "room:create") rules.push({ key: "room:create", windowMs: 60_000, maximum: this.options.roomCreateMaxPerMinute });
    else if (eventName === "room:join") rules.push({ key: "room:join", windowMs: 60_000, maximum: this.options.roomJoinMaxPerMinute });
    else if (eventName === "game:chat:send") rules.push({ key: "game:chat:send", windowMs: this.options.windowMs, maximum: this.options.chatMaxPerWindow });
    const now = this.now();
    const socketBuckets = this.buckets.get(socketId) ?? new Map<string, Bucket>();
    for (const rule of rules) {
      const bucket = socketBuckets.get(rule.key);
      if (bucket && now >= bucket.startedAt && now - bucket.startedAt < rule.windowMs && bucket.count >= rule.maximum) {
        this.buckets.set(socketId, socketBuckets);
        return false;
      }
    }
    for (const rule of rules) {
      let bucket = socketBuckets.get(rule.key);
      if (!bucket || now < bucket.startedAt || now - bucket.startedAt >= rule.windowMs) {
        bucket = { startedAt: now, count: 0 };
        socketBuckets.set(rule.key, bucket);
      }
      bucket.count += 1;
    }
    this.buckets.set(socketId, socketBuckets);
    return true;
  }
  removeSocket(socketId: string): void { this.buckets.delete(socketId); }
  clear(): void { this.buckets.clear(); }
}
