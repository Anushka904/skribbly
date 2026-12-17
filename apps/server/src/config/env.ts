import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: fileURLToPath(new URL("../../../../.env", import.meta.url)) });

const LOCAL_HOST_SUFFIXES = [".localhost", ".local", ".test", ".internal", ".lan", ".home", ".intranet", ".corp", ".example", ".invalid", ".example.com", ".example.net", ".example.org", ".onion", ".arpa"];

function isNonPublicIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;
  const octets = parts.map(Number);
  if (octets.some((part) => part < 0 || part > 255)) return false;
  const [first, second, third] = octets;
  return first === 0 || first === 10 || first === 127
    || (first === 100 && second !== undefined && second >= 64 && second <= 127)
    || (first === 169 && second === 254)
    || (first === 172 && second !== undefined && second >= 16 && second <= 31)
    || (first === 192 && (
      (second === 0 && (third === 0 || third === 2))
      || second === 168
      || (second === 88 && third === 99)
    ))
    || (first === 198 && (
      second === 18 || second === 19 || (second === 51 && third === 100)
    ))
    || (first === 203 && second === 0 && third === 113)
    || (first !== undefined && first >= 224);
}

function isNonPublicProductionHostname(rawHostname: string): boolean {
  const hostname = rawHostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const reservedExampleDomain = hostname === "example.com"
    || hostname === "example.net"
    || hostname === "example.org";
  if (
    hostname === "localhost"
    || reservedExampleDomain
    || LOCAL_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) return true;

  if (hostname.includes(":")) {
    return hostname === "::"
      || hostname === "::1"
      || hostname.startsWith("::ffff:")
      || hostname.startsWith("fc")
      || hostname.startsWith("fd")
      || hostname.startsWith("ff")
      || hostname.startsWith("2001:db8:")
      || hostname.startsWith("fec")
      || /^fe[89ab]/.test(hostname);
  }

  if (isNonPublicIpv4(hostname)) return true;
  // A production browser origin must be a fully qualified public hostname,
  // not a single-label host resolved only by an internal network.
  return !hostname.includes(".");
}

const serverEnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
  HOST: z.string().min(1).default("0.0.0.0"),
  CLIENT_ORIGIN: z.string().url().optional(),
  GAME_WORD_SELECTION_MS: z.coerce.number().int().min(1_000).max(60_000).default(15_000),
  GAME_ROUND_RESULTS_MS: z.coerce.number().int().min(100).max(15_000).default(3_000),
  GAME_DRAWER_RECONNECT_GRACE_MS: z.coerce.number().int().min(100).max(30_000).default(5_000),
  GAME_DRAWING_DURATION_OVERRIDE_MS: z.coerce.number().int().min(0).max(180_000).default(0),
  SOCKET_EVENT_WINDOW_MS: z.coerce.number().int().min(1_000).max(60_000).default(10_000),
  SOCKET_MAX_EVENTS_PER_WINDOW: z.coerce.number().int().min(30).max(2_000).default(240),
  SOCKET_ROOM_CREATE_MAX_PER_MINUTE: z.coerce.number().int().min(1).max(30).default(5),
  SOCKET_ROOM_JOIN_MAX_PER_MINUTE: z.coerce.number().int().min(1).max(60).default(12),
  SOCKET_CHAT_MAX_PER_WINDOW: z.coerce.number().int().min(1).max(120).default(12),
  SOCKET_MAX_HTTP_BUFFER_BYTES: z.coerce.number().int().min(8_192).max(262_144).default(65_536),
  SOCKET_MAX_CONNECTIONS: z.coerce.number().int().min(10).max(2_000).default(200),
}).superRefine((config, context) => {
  const clientOrigin = config.CLIENT_ORIGIN ?? "http://localhost:5173";
  const originUrl = new URL(clientOrigin);
  if (originUrl.pathname !== "/" || originUrl.search.length > 0 || originUrl.hash.length > 0 || originUrl.username.length > 0 || originUrl.password.length > 0) {
    context.addIssue({ code: "custom", path: ["CLIENT_ORIGIN"], message: "CLIENT_ORIGIN must be an origin only (no path, query, fragment or credentials)." });
  }
  if (config.NODE_ENV === "production") {
    if (!config.CLIENT_ORIGIN || originUrl.protocol !== "https:") {
      context.addIssue({ code: "custom", path: ["CLIENT_ORIGIN"], message: "Production requires CLIENT_ORIGIN to be an explicit HTTPS origin." });
    } else if (isNonPublicProductionHostname(originUrl.hostname)) {
      context.addIssue({ code: "custom", path: ["CLIENT_ORIGIN"], message: "Production CLIENT_ORIGIN must use a public hostname, not localhost, a private IP or an internal-only hostname." });
    }
    if (config.HOST !== "0.0.0.0") {
      context.addIssue({ code: "custom", path: ["HOST"], message: "Production HOST must be 0.0.0.0 so the hosting platform proxy can reach the service." });
    }
    if (config.GAME_DRAWING_DURATION_OVERRIDE_MS !== 0) {
      context.addIssue({ code: "custom", path: ["GAME_DRAWING_DURATION_OVERRIDE_MS"], message: "GAME_DRAWING_DURATION_OVERRIDE_MS must be 0 in production; the room setting controls drawing duration." });
    }
  }
});

export interface ServerConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  host: string;
  clientOrigin: string;
  gameWordSelectionMs: number;
  gameRoundResultsMs: number;
  gameDrawerReconnectGraceMs: number;
  gameDrawingDurationOverrideMs: number;
  socketEventWindowMs: number;
  socketMaxEventsPerWindow: number;
  socketRoomCreateMaxPerMinute: number;
  socketRoomJoinMaxPerMinute: number;
  socketChatMaxPerWindow: number;
  socketMaxHttpBufferBytes: number;
  socketMaxConnections: number;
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
    clientOrigin: result.data.CLIENT_ORIGIN ?? "http://localhost:5173",
    gameWordSelectionMs: result.data.GAME_WORD_SELECTION_MS,
    gameRoundResultsMs: result.data.GAME_ROUND_RESULTS_MS,
    gameDrawerReconnectGraceMs: result.data.GAME_DRAWER_RECONNECT_GRACE_MS,
    gameDrawingDurationOverrideMs: result.data.GAME_DRAWING_DURATION_OVERRIDE_MS,
    socketEventWindowMs: result.data.SOCKET_EVENT_WINDOW_MS,
    socketMaxEventsPerWindow: result.data.SOCKET_MAX_EVENTS_PER_WINDOW,
    socketRoomCreateMaxPerMinute: result.data.SOCKET_ROOM_CREATE_MAX_PER_MINUTE,
    socketRoomJoinMaxPerMinute: result.data.SOCKET_ROOM_JOIN_MAX_PER_MINUTE,
    socketChatMaxPerWindow: result.data.SOCKET_CHAT_MAX_PER_WINDOW,
    socketMaxHttpBufferBytes: result.data.SOCKET_MAX_HTTP_BUFFER_BYTES,
    socketMaxConnections: result.data.SOCKET_MAX_CONNECTIONS,
  };
}
