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
  return {
    envDir,
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    build: { manifest: true },
    server: { port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
  };
});
