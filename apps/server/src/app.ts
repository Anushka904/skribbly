import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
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
  type RoomSocketRateLimits,
} from "./socket/handlers/index.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { logEvent } from "./utils/logger.js";

export interface ApplicationOptions {
  /** Backwards-compatible single-origin option for tests and local callers. */
  clientOrigin?: string;
  /** Exact HTTPS origins allowed to use the public browser client. */
  clientOrigins?: string[];
  nodeEnv?: "development" | "test" | "production";
  trustProxyHops?: number;
  allowDevelopmentLanOrigins?: boolean;
  maxSocketConnections?: number;
  socketRateLimits?: RoomSocketRateLimits;
  hostReconnectGraceMs?: number;
  playerReconnectGraceMs?: number;
  gameOptions?: GameSessionManagerOptions;
  drawingOptions?: DrawingSessionManagerOptions;
}

interface ExpressAppOptions {
  nodeEnv?: "development" | "test" | "production";
  trustProxyHops?: number;
  isShuttingDown?: () => boolean;
}

export interface SkribblyApplication {
  app: Express;
  httpServer: ReturnType<typeof createHttpServer>;
  io: SocketIOServer<ClientToServerEvents, ServerToClientEvents>;
  roomManager: RoomManager;
  gameSessionManager: GameSessionManager;
  drawingSessionManager: DrawingSessionManager;
  beginShutdown: () => void;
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

function originList(values: string | readonly string[]): string[] {
  const entries = typeof values === "string" ? [values] : [...values];
  if (entries.length === 0) throw new Error("At least one CLIENT_ORIGIN is required.");
  return [...new Set(entries.map((value) => new URL(value).origin))];
}

function createOriginPolicy(
  clientOrigins: readonly string[],
  allowDevelopmentLanOrigins: boolean,
) {
  const configuredOrigins = new Set(clientOrigins);
  return (
    origin: string | undefined,
    callback: (error: Error | null, allow?: boolean | string | string[]) => void,
  ) => {
    // Requests without Origin are needed for health probes and same-process clients.
    // Browser Socket.IO handshakes are separately required to provide Origin in production.
    if (
      !origin
      || configuredOrigins.has(origin)
      || (allowDevelopmentLanOrigins && isDevelopmentLanOrigin(origin))
    ) {
      callback(null, true);
      return;
    }

    const error = new Error("This origin is not allowed to connect to Skribbly.");
    Object.assign(error, { status: 403 });
    callback(error);
  };
}

function applySecurityHeaders(
  app: Express,
  options: ExpressAppOptions,
): void {
  if ((options.trustProxyHops ?? 0) > 0) {
    app.set("trust proxy", options.trustProxyHops);
  }

  app.disable("x-powered-by");
  app.use((_request: Request, response: Response, next) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    response.setHeader("Cache-Control", "no-store");

    if (options.nodeEnv === "production" && _request.secure) {
      response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  });
}

export function createExpressApp(
  clientOrigin: string | readonly string[],
  allowDevelopmentLanOrigins = false,
  options: ExpressAppOptions = {},
): Express {
  const app = express();
  const origins = originList(clientOrigin);
  const originPolicy = createOriginPolicy(origins, allowDevelopmentLanOrigins);
  applySecurityHeaders(app, options);

  app.use(cors({
    origin: originPolicy,
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type"],
    maxAge: 600,
    optionsSuccessStatus: 204,
  }));
  app.use(express.json({ limit: "32kb", strict: true }));

  const liveness = (_request: Request, response: Response) => {
    response.status(200).json({ status: "ok" });
  };
  const isReady = () => !options.isShuttingDown?.();
  const readiness = (_request: Request, response: Response) => {
    if (!isReady()) {
      response.setHeader("Retry-After", "3");
      response.status(503).json({ status: "not_ready" });
      return;
    }
    response.status(200).json({ status: "ready" });
  };
  const legacyHealth = (_request: Request, response: Response) => {
    if (!isReady()) {
      response.setHeader("Retry-After", "3");
      response.status(503).json({ status: "not_ready", service: "skribbly-server" });
      return;
    }
    response.status(200).json({ status: "ok", service: "skribbly-server", timestamp: Date.now() });
  };

  app.get("/livez", liveness);
  app.get("/readyz", readiness);
  // Retain the exact Phase 1 response contract used by the frontend diagnostic.
  app.get("/health", legacyHealth);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export function createApplicationServer(
  options: ApplicationOptions = {},
): SkribblyApplication {
  const clientOrigins = originList(options.clientOrigins ?? options.clientOrigin ?? "http://localhost:5173");
  const allowDevelopmentLanOrigins = options.allowDevelopmentLanOrigins ?? false;
  const allowMissingSocketOrigin = options.nodeEnv !== "production";
  const originPolicy = createOriginPolicy(clientOrigins, allowDevelopmentLanOrigins);
  let shuttingDown = false;

  const app = createExpressApp(clientOrigins, allowDevelopmentLanOrigins, {
    ...(options.nodeEnv === undefined ? {} : { nodeEnv: options.nodeEnv }),
    ...(options.trustProxyHops === undefined ? {} : { trustProxyHops: options.trustProxyHops }),
    isShuttingDown: () => shuttingDown,
  });
  const httpServer = createHttpServer(app);
  // Socket.IO polling can keep a request open for a heartbeat interval. These
  // limits protect HTTP parsing without imposing a short timeout on upgraded WebSockets.
  httpServer.requestTimeout = 30_000;
  httpServer.headersTimeout = 25_000;
  httpServer.keepAliveTimeout = 65_000;
  httpServer.maxRequestsPerSocket = 10_000;

  const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: originPolicy, methods: ["GET", "POST"], allowedHeaders: ["Content-Type"] },
    allowRequest: (request, callback) => {
      const origin = request.headers.origin;
      if (!origin && !allowMissingSocketOrigin) {
        callback("An Origin header is required for production Socket.IO connections.", false);
        return;
      }
      originPolicy(origin, (error, allowed) => {
        callback(error ? error.message : null, !error && Boolean(allowed));
      });
    },
    transports: ["websocket", "polling"],
    pingInterval: 25_000,
    pingTimeout: 20_000,
    connectTimeout: 45_000,
    maxHttpBufferSize: 32 * 1024,
    perMessageDeflate: false,
  });

  // Reject new Socket.IO handshakes while a deployment is draining.
  io.use((_socket, next) => {
    if (shuttingDown) {
      next(new Error("The server is restarting. Reconnect shortly."));
      return;
    }
    if (io.engine.clientsCount >= (options.maxSocketConnections ?? 300)) {
      next(new Error("The server is at capacity. Please retry shortly."));
      return;
    }
    next();
  });

  // Do not log raw request URLs, query strings, handshake auth, or client payloads.
  io.engine.on("connection_error", (error) => {
    const requestUrl = new URL(error.req.url ?? "/", "http://localhost");
    logEvent("warn", "socket.connection_error", {
      code: error.code,
      method: error.req.method ?? null,
      path: requestUrl.pathname,
      transport: requestUrl.searchParams.get("transport"),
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
    ...(options.socketRateLimits === undefined ? {} : { rateLimits: options.socketRateLimits }),
  });

  return {
    app,
    httpServer,
    io,
    roomManager: runtime.roomManager,
    gameSessionManager: runtime.gameSessionManager,
    drawingSessionManager: runtime.drawingSessionManager,
    beginShutdown: () => {
      if (shuttingDown) return;
      shuttingDown = true;
      io.emit("server:restarting", { retryAfterMs: 2_500 });
      logEvent("info", "server.draining");
    },
    disposeSocketRuntime: () => {
      shuttingDown = true;
      runtime.dispose();
    },
  };
}
