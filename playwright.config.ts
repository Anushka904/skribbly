import { defineConfig } from "@playwright/test";

const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./apps/web/tests",
  fullyParallel: false,
  ...(isCI
    ? { forbidOnly: true, retries: 1, workers: 1, reporter: "github" as const }
    : { reporter: "list" as const }),
  use: {
    baseURL: "http://127.0.0.1:5173",
    browserName: "chromium",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "pnpm dev:server",
      url: "http://127.0.0.1:3001/health",
      reuseExistingServer: !isCI,
      timeout: 60_000,
      env: {
        HOST: "127.0.0.1",
        PORT: "3001",
        CLIENT_ORIGIN: "http://127.0.0.1:5173",
        GAME_WORD_SELECTION_MS: "5000",
        GAME_ROUND_RESULTS_MS: "5000",
        GAME_DRAWER_RECONNECT_GRACE_MS: "500",
        GAME_DRAWING_DURATION_OVERRIDE_MS: "12000",
      },
    },
    {
      command: "pnpm dev:web",
      url: "http://127.0.0.1:5173",
      reuseExistingServer: !isCI,
      timeout: 60_000,
      env: {
        VITE_SERVER_URL: "http://127.0.0.1:3001",
      },
    },
  ],
});
