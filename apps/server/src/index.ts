import { createApplicationServer } from "./app.js";
import { loadConfig } from "./config/env.js";
import { logEvent } from "./utils/logger.js";

const config = loadConfig();
const application = createApplicationServer({
  clientOrigins: config.clientOrigins,
  nodeEnv: config.nodeEnv,
  trustProxyHops: config.trustProxyHops,
  maxSocketConnections: config.maxSocketConnections,
  socketRateLimits: {
    windowMs: config.socketRateLimitWindowMs,
    createRoom: config.roomCreateRateLimit,
    joinRoom: config.roomJoinRateLimit,
    setReady: config.roomReadyRateLimit,
    updateSettings: config.roomSettingsRateLimit,
    kickPlayer: config.roomJoinRateLimit,
    gameActions: config.gameActionRateLimit,
    gameStateRequests: config.gameStateRateLimit,
    chatHistoryRequests: config.chatHistoryRateLimit,
  },
  allowDevelopmentLanOrigins: config.nodeEnv === "development",
  gameOptions: {
    wordSelectionMs: config.gameWordSelectionMs,
    roundResultsMs: config.gameRoundResultsMs,
    drawerReconnectGraceMs: config.gameDrawerReconnectGraceMs,
    ...(config.gameDrawingDurationOverrideMs > 0
      ? { drawingDurationOverrideMs: config.gameDrawingDurationOverrideMs }
      : {}),
  },
});

let shuttingDown = false;

application.httpServer.on("error", (error: NodeJS.ErrnoException) => {
  logEvent("error", "server.http_error", { code: error.code ?? "UNKNOWN" });
  process.exitCode = 1;
});

application.httpServer.listen(config.port, config.host, () => {
  logEvent("info", "server.started", {
    port: config.port,
    host: config.host,
    environment: config.nodeEnv,
    allowedOriginCount: config.clientOrigins.length,
    maxSocketConnections: config.maxSocketConnections,
  });
});

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logEvent("info", "server.shutdown_started", { signal });

  // Flip readiness first, notify live clients, then stop room timers and
  // close transports. Room/game state is intentionally ephemeral.
  application.beginShutdown();
  application.disposeSocketRuntime();

  const forceExit = setTimeout(() => {
    logEvent("error", "server.shutdown_timeout");
    process.exit(1);
  }, 12_000);
  forceExit.unref();

  application.io.close(() => {
    clearTimeout(forceExit);
    logEvent("info", "server.shutdown_completed", { signal });
    process.exitCode = 0;
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

process.on("uncaughtException", (error) => {
  logEvent("error", "process.uncaught_exception", {
    errorName: error.name,
  });
  shutdown("SIGTERM");
});

process.on("unhandledRejection", (reason) => {
  logEvent("error", "process.unhandled_rejection", {
    reasonType: reason instanceof Error ? reason.name : typeof reason,
  });
  shutdown("SIGTERM");
});
