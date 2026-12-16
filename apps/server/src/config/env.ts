import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: fileURLToPath(new URL("../../../../.env", import.meta.url)) });

const originSchema = z.string().url().refine((value) => {
  try {
    const parsed = new URL(value);
    return parsed.pathname === "/" && !parsed.search && !parsed.hash
      && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}, "Each client origin must be an origin only, without a path, query, or credentials.");

const clientOriginsSchema = z.string().min(1)
  .transform((value) => value.split(",").map((origin) => origin.trim()).filter(Boolean))
  .pipe(z.array(originSchema).min(1).max(20))
  .transform((origins) => [...new Set(origins.map((origin) => new URL(origin).origin))]);

const serverEnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
  HOST: z.string().min(1).default("0.0.0.0"),
  CLIENT_ORIGIN: clientOriginsSchema.default(["http://localhost:5173"]),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  MAX_SOCKET_CONNECTIONS: z.coerce.number().int().min(10).max(10_000).default(300),
  SOCKET_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).max(300_000).default(60_000),
  ROOM_CREATE_RATE_LIMIT: z.coerce.number().int().min(1).max(100).default(5),
  ROOM_JOIN_RATE_LIMIT: z.coerce.number().int().min(1).max(300).default(15),
  ROOM_SETTINGS_RATE_LIMIT: z.coerce.number().int().min(1).max(300).default(30),
  ROOM_READY_RATE_LIMIT: z.coerce.number().int().min(1).max(300).default(30),
  GAME_ACTION_RATE_LIMIT: z.coerce.number().int().min(1).max(300).default(30),
  GAME_STATE_RATE_LIMIT: z.coerce.number().int().min(1).max(300).default(20),
  CHAT_HISTORY_RATE_LIMIT: z.coerce.number().int().min(1).max(300).default(20),
  GAME_WORD_SELECTION_MS: z.coerce.number().int().min(1_000).max(60_000).default(15_000),
  GAME_ROUND_RESULTS_MS: z.coerce.number().int().min(100).max(15_000).default(3_000),
  GAME_DRAWER_RECONNECT_GRACE_MS: z.coerce.number().int().min(100).max(30_000).default(5_000),
  GAME_DRAWING_DURATION_OVERRIDE_MS: z.coerce.number().int().min(0).max(180_000).default(0),
});

export interface ServerConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  host: string;
  clientOrigins: string[];
  trustProxyHops: number;
  maxSocketConnections: number;
  socketRateLimitWindowMs: number;
  roomCreateRateLimit: number;
  roomJoinRateLimit: number;
  roomSettingsRateLimit: number;
  roomReadyRateLimit: number;
  gameActionRateLimit: number;
  gameStateRateLimit: number;
  chatHistoryRateLimit: number;
  gameWordSelectionMs: number;
  gameRoundResultsMs: number;
  gameDrawerReconnectGraceMs: number;
  gameDrawingDurationOverrideMs: number;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): ServerConfig {
  const result = serverEnvironmentSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => issue.path.join(".") + ": " + issue.message)
      .join("; ");
    throw new Error("Invalid server environment configuration: " + details);
  }

  if (result.data.NODE_ENV === "production") {
    if (!source.CLIENT_ORIGIN?.trim()) {
      throw new Error("Invalid server environment configuration: CLIENT_ORIGIN must be explicitly configured in production.");
    }
    if (result.data.CLIENT_ORIGIN.some((origin) => new URL(origin).protocol !== "https:")) {
      throw new Error("Invalid server environment configuration: every production CLIENT_ORIGIN must use HTTPS.");
    }
    if (result.data.HOST !== "0.0.0.0") {
      throw new Error("Invalid server environment configuration: production HOST must be 0.0.0.0 so the platform proxy can reach the service.");
    }
    if (result.data.GAME_DRAWING_DURATION_OVERRIDE_MS !== 0) {
      throw new Error("Invalid server environment configuration: GAME_DRAWING_DURATION_OVERRIDE_MS must be 0 in production.");
    }
  }

  return {
    nodeEnv: result.data.NODE_ENV,
    port: result.data.PORT,
    host: result.data.HOST,
    clientOrigins: result.data.CLIENT_ORIGIN,
    trustProxyHops: result.data.TRUST_PROXY_HOPS,
    maxSocketConnections: result.data.MAX_SOCKET_CONNECTIONS,
    socketRateLimitWindowMs: result.data.SOCKET_RATE_LIMIT_WINDOW_MS,
    roomCreateRateLimit: result.data.ROOM_CREATE_RATE_LIMIT,
    roomJoinRateLimit: result.data.ROOM_JOIN_RATE_LIMIT,
    roomSettingsRateLimit: result.data.ROOM_SETTINGS_RATE_LIMIT,
    roomReadyRateLimit: result.data.ROOM_READY_RATE_LIMIT,
    gameActionRateLimit: result.data.GAME_ACTION_RATE_LIMIT,
    gameStateRateLimit: result.data.GAME_STATE_RATE_LIMIT,
    chatHistoryRateLimit: result.data.CHAT_HISTORY_RATE_LIMIT,
    gameWordSelectionMs: result.data.GAME_WORD_SELECTION_MS,
    gameRoundResultsMs: result.data.GAME_ROUND_RESULTS_MS,
    gameDrawerReconnectGraceMs: result.data.GAME_DRAWER_RECONNECT_GRACE_MS,
    gameDrawingDurationOverrideMs: result.data.GAME_DRAWING_DURATION_OVERRIDE_MS,
  };
}
