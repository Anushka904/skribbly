import { createApplicationServer } from "./app.js";
import { loadConfig } from "./config/env.js";
import { log } from "./utils/logger.js";

const deployTarget = process.env.SKRIBBLY_DEPLOY_TARGET;
const vercelHost = process.env.VERCEL_ENV === "production"
  ? process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL
  : process.env.VERCEL_URL;
const clientOrigin = deployTarget === "vercel" && vercelHost
  ? "https://" + vercelHost
  : process.env.CLIENT_ORIGIN;

const config = loadConfig({
  ...process.env,
  ...(clientOrigin ? { CLIENT_ORIGIN: clientOrigin } : {}),
});
let acceptingConnections = true;
const application = createApplicationServer({
  clientOrigin: config.clientOrigin,
  allowDevelopmentLanOrigins: config.nodeEnv === "development",
  production: config.nodeEnv === "production",
  isReady: () => acceptingConnections,
  maxHttpBufferSize: config.socketMaxHttpBufferBytes,
  maxSocketConnections: config.socketMaxConnections,
  ...(deployTarget === "vercel" ? { socketPath: "/api/socket-io/socket.io" } : {}),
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
    ...(config.gameDrawingDurationOverrideMs > 0 ? { drawingDurationOverrideMs: config.gameDrawingDurationOverrideMs } : {}),
  },
});
application.httpServer.listen(config.port, config.host, () => {
  log("info", "server.started", {
    environment: config.nodeEnv,
    host: config.host,
    port: config.port,
    runtime: deployTarget === "vercel" ? "vercel-container" : "node",
    socketPath: deployTarget === "vercel" ? "/api/socket-io/socket.io" : "/socket.io",
  });
});
function shutdown(signal: NodeJS.Signals, exitCode = 0): void {
  if (!acceptingConnections) return;
  acceptingConnections = false;
  log("info", "server.shutdown.started", { signal });
  // Tell browsers to schedule a fresh connection explicitly. Socket.IO does
  // not automatically reconnect after an "io server disconnect".
  application.announceRestarting(2_500);
  application.disposeSocketRuntime();
  const forceExit = setTimeout(() => {
    log("error", "server.shutdown.timeout", { signal });
    process.exit(1);
  }, 25_000);
  forceExit.unref();
  application.io.close(() => {
    clearTimeout(forceExit);
    log("info", "server.shutdown.completed", { signal });
    process.exitCode = exitCode;
  });
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

process.once("uncaughtException", (error: Error) => {
  log("error", "process.uncaught_exception", { errorName: error.name });
  shutdown("SIGTERM", 1);
});

process.once("unhandledRejection", (reason: unknown) => {
  log("error", "process.unhandled_rejection", {
    reasonType: reason instanceof Error ? reason.name : typeof reason,
  });
  shutdown("SIGTERM", 1);
});
