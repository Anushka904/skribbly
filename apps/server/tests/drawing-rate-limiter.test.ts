import { describe, expect, it } from "vitest";
import { DrawingRateLimiter } from "../src/modules/game/DrawingSessionManager.js";

describe("drawing token-bucket rate limiter", () => {
  it("allows a short burst, refills steadily and isolates players", () => {
    let now = 1_000;
    const limiter = new DrawingRateLimiter(2, () => now);

    expect(limiter.allow("player-a")).toBe(true);
    expect(limiter.allow("player-a")).toBe(true);
    expect(limiter.allow("player-a")).toBe(true);
    expect(limiter.allow("player-a")).toBe(true);
    expect(limiter.allow("player-a")).toBe(false);

    expect(limiter.allow("player-b")).toBe(true);

    now += 500;
    expect(limiter.allow("player-a")).toBe(true);
    expect(limiter.allow("player-a")).toBe(false);

    now += 1_000;
    expect(limiter.allow("player-a")).toBe(true);
  });

  it("releases a player's bucket when their room membership is removed", () => {
    const limiter = new DrawingRateLimiter(1, () => 10);
    expect(limiter.allow("player-a")).toBe(true);
    expect(limiter.allow("player-a")).toBe(true);
    expect(limiter.allow("player-a")).toBe(false);

    limiter.remove("player-a");
    expect(limiter.allow("player-a")).toBe(true);

    limiter.clear();
    expect(limiter.allow("player-a")).toBe(true);
  });
});
