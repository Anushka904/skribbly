import { createApplicationServer } from "./app.js";
import { loadConfig } from "./config/env.js";

const config = loadConfig();
const application = createApplicationServer({
  clientOrigin: config.clientOrigin,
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

application.httpServer.listen(config.port, config.host, () => {
  console.info("[server] Skribbly API listening at http://" + config.host + ":" + config.port);
  console.info("[server] Environment:", config.nodeEnv);
});

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info("[server] Received " + signal + "; closing active connections.");

  application.disposeSocketRuntime();
  const forceExit = setTimeout(() => {
    console.error("[server] Graceful shutdown timed out.");
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  application.io.close(() => {
    clearTimeout(forceExit);
    console.info("[server] Shutdown complete.");
    process.exitCode = 0;
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
