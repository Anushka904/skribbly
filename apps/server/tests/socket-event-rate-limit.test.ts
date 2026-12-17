import { describe, expect, it } from "vitest";
import { SocketEventRateLimiter } from "../src/socket/middleware/rateLimit.js";

describe("SocketEventRateLimiter", () => {
  it("limits room creation and resets its window", () => {
    let now = 1_000;
    const limiter = new SocketEventRateLimiter({ roomCreateMaxPerMinute: 2 }, () => now);
    expect(limiter.allow("socket-a", "room:create")).toBe(true);
    expect(limiter.allow("socket-a", "room:create")).toBe(true);
    expect(limiter.allow("socket-a", "room:create")).toBe(false);
    now += 60_000;
    expect(limiter.allow("socket-a", "room:create")).toBe(true);
  });
  it("isolates limits by socket and applies a general event window", () => {
    let now = 1_000;
    const limiter = new SocketEventRateLimiter({ windowMs: 10_000, maxEventsPerWindow: 2 }, () => now);
    expect(limiter.allow("socket-a", "ping")).toBe(true);
    expect(limiter.allow("socket-a", "room:ready:set")).toBe(true);
    expect(limiter.allow("socket-a", "game:state:request")).toBe(false);
    expect(limiter.allow("socket-b", "ping")).toBe(true);
    now += 10_000;
    expect(limiter.allow("socket-a", "ping")).toBe(true);
  });
  it("leaves drawing packets to the drawing session's dedicated limits", () => {
    const limiter = new SocketEventRateLimiter({ maxEventsPerWindow: 1 });
    expect(limiter.allow("socket-a", "drawing:stroke:start")).toBe(true);
    expect(limiter.allow("socket-a", "drawing:stroke:points")).toBe(true);
    expect(limiter.allow("socket-a", "drawing:history:request")).toBe(true);
    expect(limiter.allow("socket-a", "ping")).toBe(true);
    expect(limiter.allow("socket-a", "room:ready:set")).toBe(false);
  });
  it("clears a disconnected socket's buckets", () => {
    const limiter = new SocketEventRateLimiter({ maxEventsPerWindow: 1 });
    expect(limiter.allow("socket-a", "ping")).toBe(true);
    limiter.removeSocket("socket-a");
    expect(limiter.allow("socket-a", "ping")).toBe(true);
  });
});
