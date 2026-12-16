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
