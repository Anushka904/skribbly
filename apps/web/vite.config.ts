import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import { validateProductionServerUrl } from "./src/services/socket/validateProductionServerUrl.ts";

const envDir = fileURLToPath(new URL("../../", import.meta.url));
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, envDir, "");
  if (command === "build" && process.env.SKRIBBLY_DEPLOY_TARGET === "production") {
    validateProductionServerUrl(process.env.VITE_SERVER_URL ?? env.VITE_SERVER_URL);
  }
  if (
    command === "build"
    && process.env.SKRIBBLY_DEPLOY_TARGET === "vercel"
    && (process.env.VITE_SERVER_URL ?? env.VITE_SERVER_URL)?.trim() !== "same-origin"
  ) {
    throw new Error('Vercel production builds require VITE_SERVER_URL="same-origin" so browser traffic uses the same-origin /api route.');
  }
  return {
    envDir,
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    build: { manifest: true },
    server: { port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
  };
});
