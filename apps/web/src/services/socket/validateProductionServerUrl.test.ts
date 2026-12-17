import { describe, expect, it } from "vitest";
import { validateProductionServerUrl } from "./validateProductionServerUrl";
describe("validateProductionServerUrl", () => {
  it("accepts and normalizes a public HTTPS backend origin", () => {
    expect(validateProductionServerUrl("https://api.skribbly.example.com/"))
      .toBe("https://api.skribbly.example.com");
  });
  it.each([
    undefined, "", "http://api.skribbly.example.com", "http://127.0.0.1:3001",
    "https://localhost:3001", "https://192.168.1.10:3001",
    "https://api.skribbly.example.com/socket.io",
    "https://user:secret@api.skribbly.example.com",
    "https://api.skribbly.example.com?token=bad",
    "https://100.64.0.1",
    "https://169.254.1.1",
    "https://api.internal",
    "https://api.localhost",
    "https://[fd00::1]",
  ])("rejects unsafe or missing URLs: %s", (value) => {
    expect(() => validateProductionServerUrl(value)).toThrow(/VITE_SERVER_URL/);
  });
});
