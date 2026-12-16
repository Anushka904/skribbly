import { createApplicationServer } from "./app.js";
import { loadConfig } from "./config/env.js";
import { log } from "./utils/logger.js";
const config = loadConfig();
let acceptingConnections = true;
const application = createApplicationServer({
  clientOrigin: config.clientOrigin,
  allowDevelopmentLanOrigins: config.nodeEnv === "development",
  production: config.nodeEnv === "production",
  isReady: () => acceptingConnections,
  maxHttpBufferSize: config.socketMaxHttpBufferBytes,
  maxSocketConnections: config.socketMaxConnections,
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
  log("info", "server.started", { environment: config.nodeEnv, host: config.host, port: config.port, instanceCount: 1 });
});
function shutdown(signal: NodeJS.Signals): void {
  if (!acceptingConnections) return;
  acceptingConnections = false;
  log("info", "server.shutdown.started", { signal });
  application.disposeSocketRuntime();
  const forceExit = setTimeout(() => {
    log("error", "server.shutdown.timeout", { signal });
    process.exit(1);
  }, 25_000);
  forceExit.unref();
  application.io.close(() => {
    clearTimeout(forceExit);
    log("info", "server.shutdown.completed", { signal });
    process.exitCode = 0;
  });
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
