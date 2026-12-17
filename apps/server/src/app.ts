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
import type { SocketEventRateLimitOptions } from "./socket/middleware/rateLimit.js";
import { log } from "./utils/logger.js";

export interface ApplicationOptions {
  clientOrigin?: string;
  allowDevelopmentLanOrigins?: boolean;
  hostReconnectGraceMs?: number;
  playerReconnectGraceMs?: number;
  gameOptions?: GameSessionManagerOptions;
  drawingOptions?: DrawingSessionManagerOptions;
  eventRateLimits?: Partial<SocketEventRateLimitOptions>;
  isReady?: () => boolean;
  production?: boolean;
  maxHttpBufferSize?: number;
  /** Hard cap for concurrent Socket.IO clients in this single process. */
  maxSocketConnections?: number;
  /** Socket.IO transport path; Vercel uses a public /api-prefixed path. */
  socketPath?: string;
}

export interface SkribblyApplication {
  app: Express;
  httpServer: ReturnType<typeof createHttpServer>;
  io: SocketIOServer<ClientToServerEvents, ServerToClientEvents>;
  roomManager: RoomManager;
  gameSessionManager: GameSessionManager;
  drawingSessionManager: DrawingSessionManager;
  /** Broadcasts a graceful-restart notice before the transport is closed. */
  announceRestarting: (retryAfterMs?: number) => void;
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

export function isAllowedSocketOrigin(
  origin: string | undefined,
  clientOrigin: string,
  allowDevelopmentLanOrigins = false,
  allowMissingOrigin = true,
): boolean {
  if (!origin) return allowMissingOrigin;
  const configuredOrigin = new URL(clientOrigin).origin;
  return origin === configuredOrigin
    || (allowDevelopmentLanOrigins && isDevelopmentLanOrigin(origin));
}

function createOriginPolicy(
  clientOrigin: string,
  allowDevelopmentLanOrigins: boolean,
  allowMissingOrigin = true,
) {
  return (
    origin: string | undefined,
    callback: (error: Error | null, allow?: boolean | string | string[]) => void,
  ) => {
    if (isAllowedSocketOrigin(origin, clientOrigin, allowDevelopmentLanOrigins, allowMissingOrigin)) {
      callback(null, true);
      return;
    }
    const error = new Error("This origin is not allowed to connect to Skribbly.");
    Object.assign(error, { status: 403 });
    callback(error);
  };
}

export interface ExpressAppOptions { isReady?: () => boolean; production?: boolean; }
export function createExpressApp(
  clientOrigin: string,
  allowDevelopmentLanOrigins = false,
  options: ExpressAppOptions = {},
): Express {
  const isReady = options.isReady ?? (() => true);
  const production = options.production ?? false;
  const app = express();
  if (production) app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use((request, response, next) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    // API and error responses may contain transient session/game state; never cache them.
    response.setHeader("Cache-Control", "no-store");
    if (production && request.secure) response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });
  app.use(cors({
    origin: createOriginPolicy(clientOrigin, allowDevelopmentLanOrigins),
    methods: ["GET", "POST"],
  }));
  app.use(express.json({ limit: "32kb" }));

  const liveResponse = () => ({ status: "ok", service: "skribbly-server", timestamp: Date.now() });
  app.get(["/health/live", "/api/health/live"], (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.status(200).json(liveResponse());
  });
  app.get(["/health/ready", "/api/health/ready"], (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const ready = isReady();
    response.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "not_ready", service: "skribbly-server", timestamp: Date.now(),
    });
  });
  app.get(["/health", "/api/health"], (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.status(200).json(liveResponse());
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export function createApplicationServer(
  options: ApplicationOptions = {},
): SkribblyApplication {
  const clientOrigin = options.clientOrigin ?? "http://localhost:5173";
  const allowDevelopmentLanOrigins = options.allowDevelopmentLanOrigins ?? false;
  const production = options.production ?? false;
  const originPolicy = createOriginPolicy(clientOrigin, allowDevelopmentLanOrigins, !production);
  const isReady = options.isReady ?? (() => true);
  const maxSocketConnections = options.maxSocketConnections ?? 200;
  if (!Number.isSafeInteger(maxSocketConnections) || maxSocketConnections < 1) {
    throw new Error("maxSocketConnections must be a positive integer.");
  }
  const app = createExpressApp(clientOrigin, options.allowDevelopmentLanOrigins ?? false, {
    isReady, production: options.production ?? false,
  });
  const httpServer = createHttpServer(app);
  const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    path: options.socketPath ?? "/socket.io",
    cors: { origin: originPolicy, methods: ["GET", "POST"] },
    transports: ["websocket", "polling"],
    maxHttpBufferSize: options.maxHttpBufferSize ?? 65_536,
    // CORS protects polling in browsers, but WebSocket upgrades need their own
    // Origin check. Production requires the configured frontend for both.
    allowRequest: (request, callback) => {
      // Engine.IO checks this before accepting a new client. The cap bounds
      // per-process room, session and rate-limit state on the single instance.
      if (io.engine.clientsCount >= maxSocketConnections) {
        log("warn", "socket.capacity.rejected", { maxSocketConnections });
        callback("Skribbly is at capacity. Please retry shortly.", false);
        return;
      }
      const origin = request.headers.origin;
      originPolicy(origin, (error, allowed) => {
        callback(error ? error.message : null, !error && allowed === true);
      });
    },
  });
  io.use((_socket, next) => {
    if (!isReady()) {
      next(new Error("Skribbly is shutting down and is not accepting new connections."));
      return;
    }
    next();
  });

  // Log the Engine.IO failure stage without logging query strings (which may
  // include a session ID) or authentication payloads.
  io.engine.on("connection_error", (error) => {
    const requestUrl = new URL(error.req.url ?? "/", "http://localhost");
    log("warn", "socket.engine.connection_error", {
      code: error.code, message: error.message, method: error.req.method ?? null,
      path: requestUrl.pathname, transport: requestUrl.searchParams.get("transport"),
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
    ...(options.eventRateLimits === undefined ? {} : { eventRateLimits: options.eventRateLimits }),
  });
  return {
    app,
    httpServer,
    io,
    roomManager: runtime.roomManager,
    gameSessionManager: runtime.gameSessionManager,
    drawingSessionManager: runtime.drawingSessionManager,
    announceRestarting: (retryAfterMs = 2_500) => {
      io.emit("server:restarting", { retryAfterMs });
      log("info", "server.restarting.announced", { retryAfterMs });
    },
    disposeSocketRuntime: runtime.dispose,
  };
}
