import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const configPath = fileURLToPath(new URL("../../../vercel.json", import.meta.url));
const rootPackagePath = fileURLToPath(new URL("../../../package.json", import.meta.url));
const serverPackagePath = fileURLToPath(new URL("../package.json", import.meta.url));
const config = JSON.parse(readFileSync(configPath, "utf8")) as {
  services: Record<string, {
    root: string;
    framework?: string;
    entrypoint?: string;
    outputDirectory?: string;
    bindings?: unknown[];
    functions?: Record<string, { maxDuration?: number; includeFiles?: string }>;
  }>;
  rewrites: Array<{
    source: string;
    destination: { service: string };
  }>;
};
const rootPackage = JSON.parse(readFileSync(rootPackagePath, "utf8")) as {
  type?: string;
  dependencies?: Record<string, string>;
};
const serverPackage = JSON.parse(readFileSync(serverPackagePath, "utf8")) as {
  type?: string;
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

describe("Vercel Services deployment configuration", () => {
  it("defines the agreed server and web services", () => {
    expect(Object.keys(config.services).sort()).toEqual(["server", "web"]);
    expect(config.services.server).toMatchObject({
      root: "apps/server",
      framework: "express",
      entrypoint: "src/vercel.entry.mjs",
    });
    expect(config.services.web).toMatchObject({
      root: "apps/web",
      framework: "vite",
      outputDirectory: "dist",
    });
  });

  it("applies the five-minute Hobby Function ceiling to the bundled Socket.IO service", () => {
    expect(config.services.server.functions?.["src/vercel.entry.mjs"]?.maxDuration).toBe(300);
  });

  it("includes the server package manifest for ESM module interpretation", () => {
    expect(config.services.server.functions?.["src/vercel.entry.mjs"]?.includeFiles).toBe("package.json");
    expect(serverPackage.type).toBe("module");
  });

  it("builds a self-contained ESM bundle containing the backend runtime packages", () => {
    expect(serverPackage.scripts?.build).toContain("esbuild src/vercel.ts --bundle");
    expect(serverPackage.scripts?.build).toContain("--packages=bundle");
    expect(serverPackage.scripts?.build).toContain("dist/vercel.bundle.mjs");
    expect(serverPackage.devDependencies?.esbuild).toBe("^0.28.2");
    expect(rootPackage.type).toBe("module");
    expect(rootPackage.dependencies).toMatchObject({
      "@skribbly/contracts": "workspace:*",
      "@skribbly/game-engine": "workspace:*",
      cors: "^2.8.5",
      dotenv: "^16.6.1",
      express: "^5.3.0",
      "socket.io": "^4.8.4",
      zod: "^4.6.7",
    });
  });

  it("exposes only the backend API prefix and the frontend catch-all", () => {
    expect(config.rewrites).toEqual([
      { source: "/api/(.*)", destination: { service: "server" } },
      { source: "/(.*)", destination: { service: "web" } },
    ]);
  });

  it("does not declare unused Vercel service bindings", () => {
    expect(config.services.server.bindings ?? []).toEqual([]);
    expect(config.services.web.bindings ?? []).toEqual([]);
  });
});