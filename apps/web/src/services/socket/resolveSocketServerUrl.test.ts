import { describe, expect, it } from "vitest";
import {
  resolveSocketServerUrl,
  validateProductionSocketServerUrl,
} from "./resolveSocketServerUrl";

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

describe("validateProductionSocketServerUrl", () => {
  it("accepts an explicit public HTTPS origin", () => {
    expect(validateProductionSocketServerUrl("https://api.skribbly.example")).toBe(true);
  });

  it.each([
    undefined,
    "",
    "http://api.skribbly.example",
    "http://localhost:3001",
    "https://localhost:3001",
    "https://127.0.0.1:3001",
    "https://192.168.1.20:3001",
    "https://10.0.0.5:3001",
    "https://172.16.0.2:3001",
    "https://api.skribbly.example/socket.io",
    "https://user:password@api.skribbly.example",
    "not a URL",
  ])("rejects unsafe or invalid production URL %s", (value) => {
    expect(validateProductionSocketServerUrl(value)).toBe(false);
  });
});
