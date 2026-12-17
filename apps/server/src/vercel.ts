import { createApplicationServer } from "./app.js";
import { loadConfig } from "./config/env.js";
import { log } from "./utils/logger.js";

/**
 * Vercel Functions entrypoint.
 *
 * Unlike the local Node process in index.ts, this module deliberately does not
 * call server.listen(). Vercel owns the HTTP listener and forwards both REST
 * requests and WebSocket upgrades to the exported Node HTTP server.
 */
const vercelHost = process.env.VERCEL_ENV === "production"
  ? process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL
  : process.env.VERCEL_URL;

const config = loadConfig({
  ...process.env,
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN
    ?? (vercelHost ? "https://" + vercelHost : undefined),
});

const application = createApplicationServer({
  clientOrigin: config.clientOrigin,
  allowDevelopmentLanOrigins: false,
  production: config.nodeEnv === "production",
  maxHttpBufferSize: config.socketMaxHttpBufferBytes,
  maxSocketConnections: config.socketMaxConnections,
  socketPath: "/api/socket-io/socket.io",
  eventRateLimits: {
    windowMs: config.socketEventWindowMs,
    maxEventsPerWindow: config.socketMaxEventsPerWindow,
    roomCreateMaxPerMinute: config.socketRoomCreateMaxPerMinute,
    roomJoinMaxPerMinute: config.socketRoomJoinMaxPerMinute,
    chatMaxPerWindow: config.socketChatMaxPerWindow,
  },
  gameOptions: {
    wordSelectionMs: config.gameWordSelectionMs,
    roundResultsMs: config.gameRoundResultsMs,
    drawerReconnectGraceMs: config.gameDrawerReconnectGraceMs,
    ...(config.gameDrawingDurationOverrideMs > 0
      ? { drawingDurationOverrideMs: config.gameDrawingDurationOverrideMs }
      : {}),
  },
});

log("info", "server.vercel.initialized", {
  environment: config.nodeEnv,
  socketPath: "/api/socket-io/socket.io",
  vercelEnvironment: process.env.VERCEL_ENV ?? "unknown",
});

// Vercel requires the Node HTTP server to be the default export for WebSockets.
const vercelHttpServer: unknown = application.httpServer;
export default vercelHttpServer;
