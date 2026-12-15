import cors from "cors";
import express, { type Express } from "express";
import { createServer as createHttpServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import type { ClientToServerEvents, ServerToClientEvents } from "@skribbly/contracts";
import type { RoomManager } from "./modules/rooms/RoomManager.js";
import type {
  DrawingSessionManager,
  DrawingSessionManagerOptions,
} from "./modules/game/DrawingSessionManager.js";
import type { GameSessionManager, GameSessionManagerOptions } from "./modules/game/GameSessionManager.js";
import {
  registerSocketHandlers,
  type RoomSocketRuntime,
} from "./socket/handlers/index.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";

export interface ApplicationOptions {
  clientOrigin?: string;
  hostReconnectGraceMs?: number;
  playerReconnectGraceMs?: number;
  gameOptions?: GameSessionManagerOptions;
  drawingOptions?: DrawingSessionManagerOptions;
}

export interface SkribblyApplication {
  app: Express;
  httpServer: ReturnType<typeof createHttpServer>;
  io: SocketIOServer<ClientToServerEvents, ServerToClientEvents>;
  roomManager: RoomManager;
  gameSessionManager: GameSessionManager;
  drawingSessionManager: DrawingSessionManager;
  disposeSocketRuntime: () => void;
}

export function createExpressApp(clientOrigin: string): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({ origin: clientOrigin, methods: ["GET", "POST"] }));
  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_request, response) => {
    response.status(200).json({
      status: "ok",
      service: "skribbly-server",
      timestamp: Date.now(),
    });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export function createApplicationServer(
  options: ApplicationOptions = {},
): SkribblyApplication {
  const clientOrigin = options.clientOrigin ?? "http://localhost:5173";
  const app = createExpressApp(clientOrigin);
  const httpServer = createHttpServer(app);
  const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: clientOrigin, methods: ["GET", "POST"] },
    transports: ["websocket", "polling"],
  });

  const runtime: RoomSocketRuntime = registerSocketHandlers(io, {
    ...(options.hostReconnectGraceMs === undefined
      ? {}
      : { hostReconnectGraceMs: options.hostReconnectGraceMs }),
    ...(options.playerReconnectGraceMs === undefined
      ? {}
      : { playerReconnectGraceMs: options.playerReconnectGraceMs }),
    ...(options.gameOptions === undefined ? {} : { gameOptions: options.gameOptions }),
    ...(options.drawingOptions === undefined ? {} : { drawingOptions: options.drawingOptions }),
  });
  return {
    app,
    httpServer,
    io,
    roomManager: runtime.roomManager,
    gameSessionManager: runtime.gameSessionManager,
    drawingSessionManager: runtime.drawingSessionManager,
    disposeSocketRuntime: runtime.dispose,
  };
}
