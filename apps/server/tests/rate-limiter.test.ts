import { describe, expect, it } from "vitest";
import { FixedWindowRateLimiter } from "../src/utils/rateLimiter.js";

describe("bounded fixed-window rate limiter", () => {
  it("limits one key while keeping other keys independent", () => {
    let now = 1_000;
    const limiter = new FixedWindowRateLimiter(10, () => now);

    expect(limiter.allow("socket-a:create", 2, 1_000)).toBe(true);
    expect(limiter.allow("socket-a:create", 2, 1_000)).toBe(true);
    expect(limiter.allow("socket-a:create", 2, 1_000)).toBe(false);
    expect(limiter.allow("socket-b:create", 2, 1_000)).toBe(true);

    now += 1_000;
    expect(limiter.allow("socket-a:create", 2, 1_000)).toBe(true);
  });

  it("handles clock rollback and bounds retained keys", () => {
    let now = 10_000;
    const limiter = new FixedWindowRateLimiter(2, () => now);
    expect(limiter.allow("a", 1, 1_000)).toBe(true);
    now = 9_000;
    expect(limiter.allow("a", 1, 1_000)).toBe(true);
    limiter.allow("b", 1, 1_000);
    limiter.allow("c", 1, 1_000);
    expect(limiter.size).toBeLessThanOrEqual(2);
  });

  it("removes all keys in a socket namespace", () => {
    const limiter = new FixedWindowRateLimiter();
    limiter.allow("socket-1:create", 1, 1_000);
    limiter.allow("socket-1:join", 1, 1_000);
    limiter.allow("socket-2:create", 1, 1_000);
    limiter.removePrefix("socket-1:");
    expect(limiter.size).toBe(1);
  });
});
