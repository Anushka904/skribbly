import { describe, expect, it } from "vitest";
import { validateProductionServerUrl } from "./validateProductionServerUrl";
describe("validateProductionServerUrl", () => {
  it("accepts and normalizes a public HTTPS backend origin", () => {
    expect(validateProductionServerUrl("https://api.skribbly.dev/"))
      .toBe("https://api.skribbly.dev");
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
    "https://api.invalid",
  ])("rejects unsafe or missing URLs: %s", (value) => {
    expect(() => validateProductionServerUrl(value)).toThrow(/VITE_SERVER_URL/);
  });
});
