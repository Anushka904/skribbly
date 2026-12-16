import { describe, expect, it } from "vitest";
import { resolveSocketServerUrl } from "./resolveSocketServerUrl";

describe("resolveSocketServerUrl", () => {
  it("uses IPv4 loopback for the default local development endpoint", () => {
    expect(resolveSocketServerUrl(undefined, "localhost")).toBe("http://127.0.0.1:3001");
  });

  it("normalizes a configured localhost endpoint on a localhost page", () => {
    expect(resolveSocketServerUrl("http://localhost:3001", "localhost")).toBe("http://127.0.0.1:3001");
  });

  it("rewrites a loopback endpoint to the host serving a private-LAN page", () => {
    expect(resolveSocketServerUrl("http://127.0.0.1:3001", "192.168.1.42"))
      .toBe("http://192.168.1.42:3001");
  });

  it("preserves an explicitly configured non-loopback server", () => {
    expect(resolveSocketServerUrl("https://api.example.test", "localhost"))
      .toBe("https://api.example.test");
  });
});
