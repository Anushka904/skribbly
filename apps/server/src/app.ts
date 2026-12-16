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
  allowDevelopmentLanOrigins?: boolean;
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

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;

  const octets = parts.map(Number);
  if (octets.some((part) => part < 0 || part > 255)) return false;

  const [first, second] = octets;
  return first === 10
    || (first === 172 && second !== undefined && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
}

function isDevelopmentLanOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" || url.port !== "5173" || url.pathname !== "/" || url.search || url.hash) {
      return false;
    }
    return isPrivateIpv4(url.hostname) || url.hostname.toLowerCase().endsWith(".local");
  } catch {
    return false;
  }
}

function createOriginPolicy(clientOrigin: string, allowDevelopmentLanOrigins: boolean) {
  const configuredOrigin = new URL(clientOrigin).origin;
  return (
    origin: string | undefined,
    callback: (error: Error | null, allow?: boolean | string | string[]) => void,
  ) => {
    if (
      !origin
      || origin === configuredOrigin
      || (allowDevelopmentLanOrigins && isDevelopmentLanOrigin(origin))
    ) {
      callback(null, true);
      return;
    }
    callback(new Error("This origin is not allowed to connect to Skribbly."));
  };
}

export function createExpressApp(
  clientOrigin: string,
  allowDevelopmentLanOrigins = false,
): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({
    origin: createOriginPolicy(clientOrigin, allowDevelopmentLanOrigins),
    methods: ["GET", "POST"],
  }));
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
  const originPolicy = createOriginPolicy(clientOrigin, options.allowDevelopmentLanOrigins ?? false);
  const app = createExpressApp(clientOrigin, options.allowDevelopmentLanOrigins ?? false);
  const httpServer = createHttpServer(app);
  const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: originPolicy, methods: ["GET", "POST"] },
    transports: ["websocket", "polling"],
  });

  // Log the Engine.IO failure stage without logging query strings (which may
  // include a session ID) or authentication payloads.
  io.engine.on("connection_error", (error) => {
    const requestUrl = new URL(error.req.url ?? "/", "http://localhost");
    console.error("[socket] Engine.IO connection error", {
      code: error.code,
      message: error.message,
      method: error.req.method,
      path: requestUrl.pathname,
      transport: requestUrl.searchParams.get("transport"),
      origin: error.req.headers.origin ?? null,
    });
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
