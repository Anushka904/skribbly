import { describe, expect, it } from "vitest";
import { validateProductionServerUrl } from "./validateProductionServerUrl";
describe("validateProductionServerUrl", () => {
  it("accepts and normalizes a public HTTPS backend origin", () => {
    expect(validateProductionServerUrl("https://api.skribbly.dev/"))
      .toBe("https://api.skribbly.dev");
  });
  it("does not reject unrelated globally routed 192/8 addresses", () => {
    expect(validateProductionServerUrl("https://192.1.1.1")).toBe("https://192.1.1.1");
  });

  it.each([
    undefined, "", "http://api.skribbly.dev", "http://127.0.0.1:3001",
    "https://localhost:3001", "https://192.168.1.10:3001",
    "https://api.skribbly.dev/socket.io",
    "https://user:secret@api.skribbly.dev",
    "https://api.skribbly.dev?token=bad",
    "https://100.64.0.1",
    "https://169.254.1.1",
    "https://api.internal",
    "https://api.localhost",
    "https://[fd00::1]",
    "https://api.example.com",
    "https://example.com",
    "https://example.net",
    "https://example.org",
    "https://api.invalid",
    "https://192.0.0.10",
    "https://192.0.2.10",
    "https://198.18.0.1",
    "https://203.0.113.10",
    "https://[2001:db8::1]",
    "https://[::ffff:7f00:1]",
  ])("rejects unsafe or missing URLs: %s", (value) => {
    expect(() => validateProductionServerUrl(value)).toThrow(/VITE_SERVER_URL/);
  });
});
