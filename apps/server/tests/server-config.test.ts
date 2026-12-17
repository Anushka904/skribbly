import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { isAllowedSocketOrigin } from "../src/app.js";

describe("server network defaults", () => {
  it("requires the configured frontend origin for production Socket.IO handshakes", () => {
    expect(isAllowedSocketOrigin("https://skribbly-smoke.dev", "https://skribbly-smoke.dev", false, false)).toBe(true);
    expect(isAllowedSocketOrigin("https://attacker.example", "https://skribbly-smoke.dev", false, false)).toBe(false);
    expect(isAllowedSocketOrigin(undefined, "https://skribbly-smoke.dev", false, false)).toBe(false);
  });

  it("keeps no-Origin clients and development LAN origins compatible outside production", () => {
    expect(isAllowedSocketOrigin(undefined, "http://localhost:5173", false, true)).toBe(true);
    expect(isAllowedSocketOrigin("http://192.168.1.22:5173", "http://localhost:5173", true, true)).toBe(true);
  });
  it("binds on all interfaces so other devices on the LAN can reach the server", () => {
    expect(loadConfig({ NODE_ENV: "test" }).host).toBe("0.0.0.0");
  });

  it("requires an explicit HTTPS origin in production", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(/explicit HTTPS origin/);
    expect(() => loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "http://skribbly.example.com",
    })).toThrow(/explicit HTTPS origin/);
  });

  it.each([
    "https://localhost",
    "https://skribbly.local",
    "https://10.0.0.10",
    "https://172.16.0.1",
    "https://192.168.1.10",
    "https://100.64.0.1",
    "https://[fd00::1]",
    "https://internal-server",
    "https://skribbly.example.com",
    "https://example.com",
    "https://example.net",
    "https://example.org",
    "https://api.example.net",
    "https://api.invalid",
    "https://192.0.0.10",
    "https://192.0.2.10",
    "https://198.18.0.1",
    "https://203.0.113.10",
    "https://[2001:db8::1]",
    "https://[::ffff:7f00:1]",
  ])("rejects non-public production frontend origin: %s", (origin) => {
    expect(() => loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: origin,
    })).toThrow(/public hostname/);
  });

  it("requires the production bind address and disables test drawing overrides", () => {
    expect(() => loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://skribbly-smoke.dev",
      HOST: "127.0.0.1",
    })).toThrow(/HOST must be 0.0.0.0/);
    expect(() => loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://skribbly-smoke.dev",
      GAME_DRAWING_DURATION_OVERRIDE_MS: "1000",
    })).toThrow(/must be 0 in production/);
  });

  it("does not reject unrelated globally routed 192/8 addresses", () => {
    expect(loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://192.1.1.1",
    }).clientOrigin).toBe("https://192.1.1.1");
  });

  it("accepts a clean HTTPS origin in production", () => {
    expect(loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://skribbly-smoke.dev",
    }).clientOrigin).toBe("https://skribbly-smoke.dev");
  });

  it("rejects paths and credentials in the configured origin", () => {
    expect(() => loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://user:password@skribbly.example.com/path",
    })).toThrow(/origin only/);
  });

  it("configures a bounded single-process Socket.IO connection ceiling", () => {
    expect(loadConfig({ NODE_ENV: "test" }).socketMaxConnections).toBe(200);
    expect(loadConfig({
      NODE_ENV: "test",
      SOCKET_MAX_CONNECTIONS: "75",
    }).socketMaxConnections).toBe(75);
    expect(() => loadConfig({
      NODE_ENV: "test",
      SOCKET_MAX_CONNECTIONS: "5",
    })).toThrow(/SOCKET_MAX_CONNECTIONS/);
  });

  it("still allows an explicit host override for restricted deployments and tests", () => {
    expect(loadConfig({ NODE_ENV: "test", HOST: "127.0.0.1" }).host).toBe("127.0.0.1");
  });
});
