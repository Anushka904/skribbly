import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

function validateProductionBackendUrl(mode: string): void {
  if (mode !== "production") return;
  const configured = loadEnv(mode, repositoryRoot, "").VITE_SERVER_URL?.trim();
  if (!configured) {
    throw new Error("VITE_SERVER_URL must be set when building the production frontend.");
  }

  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error("VITE_SERVER_URL must be a valid absolute HTTPS URL in production.");
  }

  if (
    url.protocol !== "https:"
    || !url.hostname
    || url.username
    || url.password
    || url.pathname !== "/"
    || url.search
    || url.hash
    || ["localhost", "127.0.0.1", "0.0.0.0", "::1"].includes(url.hostname.toLowerCase())
    || /^10\./.test(url.hostname)
    || /^192\.168\./.test(url.hostname)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname)
  ) {
    throw new Error("VITE_SERVER_URL must be a public HTTPS origin only (no path, query, credentials, localhost or private IP) in production.");
  }
}

export default defineConfig(({ mode }) => {
  validateProductionBackendUrl(mode);
  return {
    envDir: repositoryRoot,
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    build: { manifest: true },
    server: { port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
  };
});
