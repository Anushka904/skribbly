import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: fileURLToPath(new URL("../../../../.env", import.meta.url)) });

const serverEnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
  HOST: z.string().min(1).default("127.0.0.1"),
  CLIENT_ORIGIN: z.string().url().default("http://localhost:5173"),
});

export interface ServerConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  host: string;
  clientOrigin: string;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): ServerConfig {
  const result = serverEnvironmentSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => issue.path.join(".") + ": " + issue.message)
      .join("; ");
    throw new Error("Invalid server environment configuration: " + details);
  }

  return {
    nodeEnv: result.data.NODE_ENV,
    port: result.data.PORT,
    host: result.data.HOST,
    clientOrigin: result.data.CLIENT_ORIGIN,
  };
}
