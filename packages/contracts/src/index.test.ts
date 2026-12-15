import { describe, expect, it } from "vitest";
import { pingRequestSchema, pongResponseSchema } from "./index.js";

describe("shared socket contracts", () => {
  it("accepts a valid ping request", () => {
    expect(pingRequestSchema.safeParse({
      clientSentAt: 1_765_000_000_000,
      nonce: "test-ping",
    }).success).toBe(true);
  });

  it("rejects malformed ping requests", () => {
    expect(pingRequestSchema.safeParse({
      clientSentAt: -1,
      nonce: "",
    }).success).toBe(false);
  });

  it("accepts a valid pong response", () => {
    expect(pongResponseSchema.safeParse({
      clientSentAt: 1_765_000_000_000,
      nonce: "test-ping",
      serverTime: 1_765_000_000_050,
    }).success).toBe(true);
  });
});
