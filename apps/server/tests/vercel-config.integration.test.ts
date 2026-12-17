import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const configPath = fileURLToPath(new URL("../../../vercel.json", import.meta.url));
const dockerfilePath = fileURLToPath(new URL("../../../Dockerfile.server", import.meta.url));
const config = JSON.parse(readFileSync(configPath, "utf8")) as {
  services: Record<string, {
    root: string;
    framework?: string;
    entrypoint?: string;
    outputDirectory?: string;
    bindings?: unknown[];
    installCommand?: string;
    buildCommand?: string;
  }>;
  rewrites: Array<{
    source: string;
    destination: { service: string };
  }>;
};
const dockerfile = readFileSync(dockerfilePath, "utf8");

describe("Vercel Services deployment configuration", () => {
  it("uses the Container runtime for the real Node Socket.IO server", () => {
    expect(Object.keys(config.services).sort()).toEqual(["server", "web"]);
    expect(config.services.server).toMatchObject({
      root: ".",
      framework: "container",
      entrypoint: "Dockerfile.server",
    });
    expect(config.services.web).toMatchObject({
      root: "apps/web",
      framework: "vite",
      outputDirectory: "dist",
    });
  });

  it("builds the backend from the monorepo and starts the listening Node server", () => {
    expect(dockerfile).toContain("pnpm install --frozen-lockfile");
    expect(dockerfile).toContain("pnpm --filter @skribbly/contracts build");
    expect(dockerfile).toContain("pnpm --filter @skribbly/game-engine build");
    expect(dockerfile).toContain("pnpm --filter @skribbly/server build");
    expect(dockerfile).toContain('CMD ["node", "apps/server/dist/index.js"]');
    expect(dockerfile).toContain("ENV SKRIBBLY_DEPLOY_TARGET=vercel");
    expect(dockerfile).toContain("EXPOSE 3000");
  });

  it("routes the public API and frontend to their respective services", () => {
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