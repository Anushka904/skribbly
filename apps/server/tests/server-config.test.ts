import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";

describe("server network defaults", () => {
  it("binds on all interfaces so other devices on the LAN can reach the server", () => {
    expect(loadConfig({ NODE_ENV: "test" }).host).toBe("0.0.0.0");
  });

  it("still allows an explicit host override for restricted deployments and tests", () => {
    expect(loadConfig({ NODE_ENV: "test", HOST: "127.0.0.1" }).host).toBe("127.0.0.1");
  });
});

describe("production server configuration", () => {
  it("parses a comma-separated list of exact origins and de-duplicates them", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://skribbly.example, https://www.skribbly.example, https://skribbly.example",
      HOST: "0.0.0.0",
      GAME_DRAWING_DURATION_OVERRIDE_MS: "0",
    });
    expect(config.clientOrigins).toEqual([
      "https://skribbly.example",
      "https://www.skribbly.example",
    ]);
  });

  it("rejects a missing production origin allowlist", () => {
    expect(() => loadConfig({
      NODE_ENV: "production",
      HOST: "0.0.0.0",
    })).toThrow(/CLIENT_ORIGIN must be explicitly configured/);
  });

  it("rejects non-HTTPS origins in production", () => {
    expect(() => loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "http://skribbly.example",
      HOST: "0.0.0.0",
    })).toThrow(/must use HTTPS/);
  });

  it("rejects paths in an allowed origin", () => {
    expect(() => loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://skribbly.example/not-an-origin",
      HOST: "0.0.0.0",
    })).toThrow(/origin only/);
  });

  it("rejects the game duration override in production", () => {
    expect(() => loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://skribbly.example",
      HOST: "0.0.0.0",
      GAME_DRAWING_DURATION_OVERRIDE_MS: "12000",
    })).toThrow(/must be 0 in production/);
  });

  it("validates reverse proxy hops and event limits", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://skribbly.example",
      HOST: "0.0.0.0",
      TRUST_PROXY_HOPS: "1",
      MAX_SOCKET_CONNECTIONS: "500",
      ROOM_CREATE_RATE_LIMIT: "7",
    });
    expect(config.trustProxyHops).toBe(1);
    expect(config.maxSocketConnections).toBe(500);
    expect(config.roomCreateRateLimit).toBe(7);
  });
});
