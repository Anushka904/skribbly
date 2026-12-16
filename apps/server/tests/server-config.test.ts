import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";

describe("server network defaults", () => {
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

  it("accepts a clean HTTPS origin in production", () => {
    expect(loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://skribbly.example.com",
    }).clientOrigin).toBe("https://skribbly.example.com");
  });

  it("rejects paths and credentials in the configured origin", () => {
    expect(() => loadConfig({
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://user:password@skribbly.example.com/path",
    })).toThrow(/origin only/);
  });

  it("still allows an explicit host override for restricted deployments and tests", () => {
    expect(loadConfig({ NODE_ENV: "test", HOST: "127.0.0.1" }).host).toBe("127.0.0.1");
  });
});
