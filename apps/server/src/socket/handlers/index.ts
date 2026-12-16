import type { Server } from "socket.io";
import type {
  ClientToServerEvents,
  ErrorPayload,
  GameActionAcknowledgement,
  GameChatActionAcknowledgement,
  GameResetActionAcknowledgement,
  RoomActionResult,
  RoomErrorCode,
  RoomSnapshot,
  ServerToClientEvents,
} from "@skribbly/contracts";
import {
  chooseGameWordRequestSchema,
  gameChatHistoryRequestSchema,
  gameChatSendRequestSchema,
  gameResetRequestSchema,
  createRoomRequestSchema,
  joinRoomRequestSchema,
  kickPlayerRequestSchema,
  readyRequestSchema,
  requestGameStateSchema,
  updateRoomSettingsRequestSchema,
  type RoomActionAcknowledgement,
} from "@skribbly/contracts";
import {
  DrawingSessionManager,
  type DrawingSessionManagerOptions,
} from "../../modules/game/DrawingSessionManager.js";
import { GameSessionManager, type GameSessionManagerOptions } from "../../modules/game/GameSessionManager.js";
import { RoomManager } from "../../modules/rooms/RoomManager.js";
import { FixedWindowRateLimiter } from "../../utils/rateLimiter.js";
import { logEvent } from "../../utils/logger.js";
import { registerDrawingSocketHandlers } from "./drawingHandlers.js";
import { registerPingHandler } from "./pingHandler.js";

type SkribblyServer = Server<ClientToServerEvents, ServerToClientEvents>;

function socketRoom(roomId: string): string {
  return "room:" + roomId;
}

function sendFailure(
  acknowledgement: RoomActionAcknowledgement,
  code: RoomErrorCode,
  message: string,
): void {
  acknowledgement({ ok: false, error: { code, message } });
}

function clearPlayerTimers(
  playerId: string,
  hostTimers: Map<string, NodeJS.Timeout>,
  playerTimers: Map<string, NodeJS.Timeout>,
): void {
  const hostTimer = hostTimers.get(playerId);
  if (hostTimer) clearTimeout(hostTimer);
  hostTimers.delete(playerId);

  const playerTimer = playerTimers.get(playerId);
  if (playerTimer) clearTimeout(playerTimer);
  playerTimers.delete(playerId);
}

function roomSnapshotForPlayer(snapshot: RoomSnapshot, playerId: string): RoomSnapshot {
  if (snapshot.ownerPlayerId === playerId) return snapshot;
  return {
    ...snapshot,
    settings: {
      ...snapshot.settings,
      customWords: [],
    },
  };
}

function roomResultForPlayer(result: RoomActionResult, playerId: string | null): RoomActionResult {
  if (!result.ok || !result.room || !playerId) return result;
  return {
    ...result,
    room: roomSnapshotForPlayer(result.room, playerId),
  };
}

function emitRoomSnapshot(
  io: SkribblyServer,
  rooms: RoomManager,
  roomId: string,
  snapshot: RoomSnapshot,
): void {
  for (const player of snapshot.players) {
    const socketId = rooms.getSocketIdForPlayer(roomId, player.playerId);
    if (!socketId) continue;
    io.to(socketId).emit("room:snapshot", roomSnapshotForPlayer(snapshot, player.playerId));
  }
}

function emitRoomSettingsUpdated(
  io: SkribblyServer,
  rooms: RoomManager,
  roomId: string,
  snapshot: RoomSnapshot,
): void {
  for (const player of snapshot.players) {
    const socketId = rooms.getSocketIdForPlayer(roomId, player.playerId);
    if (!socketId) continue;
    io.to(socketId).emit(
      "room:settings:updated",
      roomSnapshotForPlayer(snapshot, player.playerId).settings,
    );
  }
}

export interface RoomSocketRuntime {
  roomManager: RoomManager;
  gameSessionManager: GameSessionManager;
  drawingSessionManager: DrawingSessionManager;
  dispose: () => void;
}

export interface RoomSocketRateLimits {
  windowMs: number;
  createRoom: number;
  joinRoom: number;
  setReady: number;
  updateSettings: number;
  kickPlayer: number;
  gameActions: number;
  gameStateRequests: number;
  chatHistoryRequests: number;
}

const DEFAULT_SOCKET_RATE_LIMITS: RoomSocketRateLimits = {
  windowMs: 60_000,
  createRoom: 5,
  joinRoom: 15,
  setReady: 30,
  updateSettings: 30,
  kickPlayer: 10,
  gameActions: 30,
  gameStateRequests: 20,
  chatHistoryRequests: 20,
};

export interface RoomSocketOptions {
  hostReconnectGraceMs?: number;
  playerReconnectGraceMs?: number;
  gameOptions?: GameSessionManagerOptions;
  drawingOptions?: DrawingSessionManagerOptions;
  rateLimits?: Partial<RoomSocketRateLimits>;
}

export function registerSocketHandlers(
  io: SkribblyServer,
  options: RoomSocketOptions = {},
): RoomSocketRuntime {
  const hostReconnectGraceMs = options.hostReconnectGraceMs ?? 20_000;
  const playerReconnectGraceMs = options.playerReconnectGraceMs ?? 60_000;
  const rateLimits = { ...DEFAULT_SOCKET_RATE_LIMITS, ...options.rateLimits };
  const rateLimiter = new FixedWindowRateLimiter();
  let disposing = false;
  const rooms = new RoomManager();
  let drawings: DrawingSessionManager | null = null;
  const games = new GameSessionManager(io, rooms, {
    ...(options.gameOptions ?? {}),
    onStateChanged: (roomId, snapshot) => drawings?.onGameStateChanged(roomId, snapshot),
  });
  drawings = new DrawingSessionManager(io, rooms, games, {
    ...(options.drawingOptions ?? {}),
    // Drawing authorization must evaluate the same absolute server deadline
    // against the exact clock source used by the authoritative game engine.
    ...(options.gameOptions?.now === undefined ? {} : { now: options.gameOptions.now }),
  });
  const drawingSessions = drawings;
  const hostTransferTimers = new Map<string, NodeJS.Timeout>();
  const playerCleanupTimers = new Map<string, NodeJS.Timeout>();
  const allowEvent = (socketId: string, event: string, limit: number): boolean => {
    const allowed = rateLimiter.allow("socket:" + socketId + ":" + event, limit, rateLimits.windowMs);
    if (!allowed) logEvent("warn", "socket.rate_limit_exceeded", { event });
    return allowed;
  };

  io.on("connection", (socket) => {
    if (disposing) {
      socket.disconnect(true);
      return;
    }
    logEvent("info", "socket.connected", { transport: socket.conn.transport.name });
    registerPingHandler(socket);
    registerDrawingSocketHandlers(socket, drawingSessions);

    const sessionToken =
      typeof socket.handshake.auth?.sessionToken === "string"
        ? socket.handshake.auth.sessionToken
        : null;

    if (sessionToken) {
      const resumed = rooms.resumeSession(sessionToken, socket.id);
      if (!resumed) {
        socket.emit("room:session:expired", {
          reason: "Your previous room session is no longer available. Join the room again.",
        });
      } else {
        clearPlayerTimers(resumed.playerId, hostTransferTimers, playerCleanupTimers);
        socket.data.playerId = resumed.playerId;
        socket.data.roomId = resumed.roomId;
        const previousSocket = resumed.previousSocketId
          ? io.sockets.sockets.get(resumed.previousSocketId)
          : undefined;

        if (previousSocket && previousSocket.id !== socket.id) {
          previousSocket.disconnect(true);
        }

        void socket.join(socketRoom(resumed.roomId));
        socket.emit("room:snapshot", roomSnapshotForPlayer(resumed.room, resumed.playerId));
        emitRoomSnapshot(io, rooms, resumed.roomId, resumed.room);
        io.to(socketRoom(resumed.roomId)).emit("presence:update", {
          playerId: resumed.playerId,
          status: "connected",
        });
        games.onPlayerReconnected(resumed.roomId, resumed.playerId, socket.id);
        if (!rooms.isGameActive(resumed.roomId)) {
          // A player may have been offline when the host returned the room to lobby.
          // Clear any stale local GAME_OVER snapshot on their next session restore.
          socket.emit("game:lobby", { gameId: null, roomCode: resumed.roomCode });
        }
        drawingSessions.onPlayerReconnected(resumed.roomId, resumed.playerId, socket.id);
      }
    }

    socket.on("room:create", async (payload, acknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "room:create", rateLimits.createRoom)) {
        sendFailure(acknowledgement, "RATE_LIMITED", "Too many room-creation attempts. Please wait before trying again.");
        return;
      }
      const parsed = createRoomRequestSchema.safeParse(payload);
      if (!parsed.success) {
        sendFailure(acknowledgement, "INVALID_PROFILE", parsed.error.issues[0]?.message ?? "Your profile is invalid.");
        return;
      }

      const result = rooms.createRoom(socket.id, parsed.data.profile);
      if (!result.ok || !result.room || !result.playerId) {
        acknowledgement(result);
        return;
      }

      socket.data.playerId = result.playerId;
      socket.data.roomId = result.room.roomId;
      await socket.join(socketRoom(result.room.roomId));
      socket.emit("room:snapshot", roomSnapshotForPlayer(result.room, result.playerId));
      logEvent("info", "room.created", { playerId: result.playerId, roomId: result.room.roomId, playerCount: result.room.playerCount });
      acknowledgement(roomResultForPlayer(result, result.playerId));
    });

    socket.on("room:join", async (payload, acknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "room:join", rateLimits.joinRoom)) {
        sendFailure(acknowledgement, "RATE_LIMITED", "Too many room-join attempts. Please wait before trying again.");
        return;
      }
      const parsed = joinRoomRequestSchema.safeParse(payload);
      if (!parsed.success) {
        sendFailure(acknowledgement, "INVALID_PAYLOAD", parsed.error.issues[0]?.message ?? "The join request is invalid.");
        return;
      }

      const result = rooms.joinRoom(socket.id, parsed.data.roomCode, parsed.data.profile);
      if (!result.ok || !result.room || !result.playerId) {
        acknowledgement(result);
        return;
      }

      socket.data.playerId = result.playerId;
      socket.data.roomId = result.room.roomId;
      await socket.join(socketRoom(result.room.roomId));
      emitRoomSnapshot(io, rooms, result.room.roomId, result.room);
      logEvent("info", "room.player_joined", { playerId: result.playerId, roomId: result.room.roomId, playerCount: result.room.playerCount });
      socket.to(socketRoom(result.room.roomId)).emit("room:player:joined", {
        playerId: result.playerId,
        nickname: parsed.data.profile.nickname,
      });
      acknowledgement(roomResultForPlayer(result, result.playerId));
    });

    socket.on("room:ready:set", (payload, acknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "room:ready:set", rateLimits.setReady)) {
        sendFailure(acknowledgement, "RATE_LIMITED", "You're changing ready status too quickly.");
        return;
      }
      const parsed = readyRequestSchema.safeParse(payload);
      if (!parsed.success) {
        sendFailure(acknowledgement, "INVALID_PAYLOAD", "The ready status must be true or false.");
        return;
      }

      const result = rooms.setReady(socket.id, parsed.data.ready);
      if (result.ok && result.room) {
        emitRoomSnapshot(io, rooms, result.room.roomId, result.room);
        io.to(socketRoom(result.room.roomId)).emit("room:player:ready", {
          playerId: rooms.getPlayerIdBySocket(socket.id) ?? "",
          ready: parsed.data.ready,
        });
      }
      acknowledgement(roomResultForPlayer(result, rooms.getPlayerIdBySocket(socket.id)));
    });

    socket.on("room:settings:update", (payload, acknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "room:settings:update", rateLimits.updateSettings)) {
        sendFailure(acknowledgement, "RATE_LIMITED", "Room settings are being changed too quickly.");
        return;
      }
      const parsed = updateRoomSettingsRequestSchema.safeParse(payload);
      if (!parsed.success) {
        sendFailure(acknowledgement, "INVALID_SETTINGS", parsed.error.issues[0]?.message ?? "The room settings are invalid.");
        return;
      }

      const result = rooms.updateSettings(socket.id, parsed.data.settings);
      if (result.ok && result.room) {
        emitRoomSnapshot(io, rooms, result.room.roomId, result.room);
        emitRoomSettingsUpdated(io, rooms, result.room.roomId, result.room);
      }
      acknowledgement(result);
    });

    socket.on("room:leave", async (acknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "room:leave", rateLimits.kickPlayer)) {
        sendFailure(acknowledgement, "RATE_LIMITED", "Too many room-leave actions. Please wait.");
        return;
      }
      const previous = rooms.getRoomSnapshotBySocket(socket.id);
      const player = previous?.players.find((entry) => entry.playerId === socket.data.playerId);
      const roomId = socket.data.roomId;
      const playerId = rooms.getPlayerIdBySocket(socket.id);

      const result = rooms.leaveRoom(socket.id);
      if (result.ok) {
        logEvent("info", "room.player_left", { playerId, roomId });
        if (roomId) await socket.leave(socketRoom(roomId));
        delete socket.data.playerId;
        delete socket.data.roomId;

        if (roomId && playerId) {
          games.onPlayerRemoved(roomId, playerId);
          drawingSessions.onPlayerRemoved(roomId, playerId);
        }
        if (roomId && !result.room) drawingSessions.onRoomClosed(roomId);
        if (result.room && roomId) {
          emitRoomSnapshot(io, rooms, roomId, result.room);
          if (player) {
            io.to(socketRoom(roomId)).emit("room:player:left", {
              playerId: player.playerId,
              nickname: player.nickname,
            });
          }
          if (previous && result.room.ownerPlayerId !== previous.ownerPlayerId) {
            io.to(socketRoom(roomId)).emit("room:host:changed", {
              ownerPlayerId: result.room.ownerPlayerId,
            });
          }
        }
      }
      acknowledgement(roomResultForPlayer(result, playerId));
    });

    socket.on("room:player:kick", async (payload, acknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "room:player:kick", rateLimits.kickPlayer)) {
        sendFailure(acknowledgement, "RATE_LIMITED", "Too many player-management actions. Please wait.");
        return;
      }
      const parsed = kickPlayerRequestSchema.safeParse(payload);
      if (!parsed.success) {
        sendFailure(acknowledgement, "INVALID_PAYLOAD", "Select a valid player to remove.");
        return;
      }

      const previous = rooms.getRoomSnapshotBySocket(socket.id);
      const kickedResult = rooms.kickPlayer(socket.id, parsed.data.targetPlayerId);
      if (!kickedResult.result.ok || !kickedResult.kicked) {
        acknowledgement(kickedResult.result);
        return;
      }

      const kicked = kickedResult.kicked;
      clearPlayerTimers(kicked.targetPlayerId, hostTransferTimers, playerCleanupTimers);
      const targetSocket = kicked.targetSocketId
        ? io.sockets.sockets.get(kicked.targetSocketId)
        : undefined;

      if (targetSocket) {
        targetSocket.emit("room:error", {
          code: "KICKED",
          message: "The room host removed you from this room.",
        } satisfies ErrorPayload);
        await targetSocket.leave(socketRoom(kicked.room.roomId));
        delete targetSocket.data.playerId;
        delete targetSocket.data.roomId;
        targetSocket.disconnect(true);
      }

      games.onPlayerRemoved(kicked.room.roomId, kicked.targetPlayerId);
      drawingSessions.onPlayerRemoved(kicked.room.roomId, kicked.targetPlayerId);
      logEvent("info", "room.player_kicked", { roomId: kicked.room.roomId, playerId: kicked.targetPlayerId });
      emitRoomSnapshot(io, rooms, kicked.room.roomId, kicked.room);
      io.to(socketRoom(kicked.room.roomId)).emit("room:player:left", {
        playerId: kicked.targetPlayerId,
        nickname: kicked.targetNickname,
      });
      if (previous && kicked.room.ownerPlayerId !== previous.ownerPlayerId) {
        io.to(socketRoom(kicked.room.roomId)).emit("room:host:changed", {
          ownerPlayerId: kicked.room.ownerPlayerId,
        });
      }
      acknowledgement(kickedResult.result);
    });

    socket.on("game:start", (acknowledgement: GameActionAcknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "game:start", rateLimits.gameActions)) {
        const result = { ok: false as const, error: { code: "RATE_LIMITED" as const, message: "Too many game actions. Please wait." } };
        acknowledgement(result);
        return;
      }
      const result = games.startGame(socket.id);
      if (result.ok) logEvent("info", "game.started", { roomId: rooms.getRoomIdBySocket(socket.id), gameId: result.snapshot.gameId });
      if (!result.ok) socket.emit("game:error", result.error);
      acknowledgement(result);
    });

    socket.on("game:reset", (payload, acknowledgement: GameResetActionAcknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "game:reset", rateLimits.gameActions)) {
        acknowledgement({ ok: false, error: { code: "RATE_LIMITED", message: "Too many game actions. Please wait." } });
        return;
      }
      const parsed = gameResetRequestSchema.safeParse(payload);
      if (!parsed.success) {
        acknowledgement({
          ok: false,
          error: {
            code: "INVALID_PAYLOAD",
            message: parsed.error.issues[0]?.message ?? "The game reset request is invalid.",
          },
        });
        return;
      }

      const result = games.resetGame(socket.id, parsed.data);
      if (!result.ok) {
        socket.emit("game:error", result.error);
        acknowledgement(result);
        return;
      }

      logEvent("info", "game.reset", { roomId: result.room.roomId, mode: result.mode });
      emitRoomSnapshot(io, rooms, result.room.roomId, result.room);
      if (result.mode === "lobby") {
        drawingSessions.onGameReset(result.room.roomId, parsed.data.gameId);
        io.to(socketRoom(result.room.roomId)).emit("game:lobby", {
          gameId: parsed.data.gameId,
          roomCode: result.room.roomCode,
        });
      }
      acknowledgement(result);
    });

    socket.on("game:word:choose", (payload, acknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "game:word:choose", rateLimits.gameActions)) {
        const result = { ok: false as const, error: { code: "RATE_LIMITED" as const, message: "Too many game actions. Please wait." } };
        acknowledgement(result);
        return;
      }
      const parsed = chooseGameWordRequestSchema.safeParse(payload);
      if (!parsed.success) {
        const result = {
          ok: false as const,
          error: {
            code: "INVALID_PAYLOAD" as const,
            message: parsed.error.issues[0]?.message ?? "The word choice request is invalid.",
          },
        };
        socket.emit("game:error", result.error);
        acknowledgement(result);
        return;
      }
      const result = games.chooseWord(socket.id, parsed.data);
      if (!result.ok) socket.emit("game:error", result.error);
      acknowledgement(result);
    });

    socket.on("game:state:request", (payload, acknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "game:state:request", rateLimits.gameStateRequests)) {
        const result = { ok: false as const, error: { code: "RATE_LIMITED" as const, message: "Game state is being requested too frequently." } };
        acknowledgement(result);
        return;
      }
      const parsed = requestGameStateSchema.safeParse(payload);
      if (!parsed.success) {
        const result = {
          ok: false as const,
          error: {
            code: "INVALID_PAYLOAD" as const,
            message: "The game state request is invalid.",
          },
        };
        acknowledgement(result);
        return;
      }
      const result = games.requestState(socket.id, parsed.data.gameId);
      if (!result.ok) socket.emit("game:error", result.error);
      acknowledgement(result);
    });

        socket.on("game:chat:send", (payload, acknowledgement: GameChatActionAcknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      const parsed = gameChatSendRequestSchema.safeParse(payload);
      if (!parsed.success) {
        acknowledgement({
          ok: false,
          error: { code: "GAME_CHAT_INVALID", message: parsed.error.issues[0]?.message ?? "The chat message is invalid." },
        });
        return;
      }
      acknowledgement(games.submitChat(socket.id, parsed.data));
    });

    socket.on("game:chat:history:request", (payload, acknowledgement: GameChatActionAcknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      if (!allowEvent(socket.id, "game:chat:history:request", rateLimits.chatHistoryRequests)) {
        acknowledgement({ ok: false, error: { code: "GAME_CHAT_RATE_LIMITED", message: "Chat history is being requested too frequently." } });
        return;
      }
      const parsed = gameChatHistoryRequestSchema.safeParse(payload);
      if (!parsed.success) {
        acknowledgement({
          ok: false,
          error: { code: "GAME_CHAT_INVALID", message: "The chat history request is invalid." },
        });
        return;
      }
      acknowledgement(games.requestChatHistory(socket.id, parsed.data.gameId));
    });

socket.on("disconnect", (reason) => {
      const disconnected = rooms.disconnectPlayer(socket.id);
      console.info("[socket] Client disconnected:", socket.id, reason);
      if (!disconnected) return;

      delete socket.data.playerId;
      delete socket.data.roomId;

      games.onPlayerDisconnected(disconnected.roomId, disconnected.playerId);
      drawingSessions.onPlayerDisconnected(disconnected.roomId, disconnected.playerId);
      emitRoomSnapshot(io, rooms, disconnected.roomId, disconnected.room);
      io.to(socketRoom(disconnected.roomId)).emit("presence:update", {
        playerId: disconnected.playerId,
        status: "disconnected",
      });

      const existingPlayerTimer = playerCleanupTimers.get(disconnected.playerId);
      if (existingPlayerTimer) clearTimeout(existingPlayerTimer);

      const cleanupTimer = setTimeout(() => {
        playerCleanupTimers.delete(disconnected.playerId);
        const removed = rooms.removeExpiredPlayer(disconnected.roomId, disconnected.playerId);
        if (!removed) return;

        const hostTimer = hostTransferTimers.get(disconnected.playerId);
        if (hostTimer) clearTimeout(hostTimer);
        hostTransferTimers.delete(disconnected.playerId);

        games.onPlayerRemoved(disconnected.roomId, disconnected.playerId);
        drawingSessions.onPlayerRemoved(disconnected.roomId, disconnected.playerId);
        if (removed.closed) {
          drawingSessions.onRoomClosed(removed.roomId);
          logEvent("info", "room.closed", { roomId: removed.roomId, reason: "empty" });
          io.to(socketRoom(removed.roomId)).emit("room:closed", {
            roomCode: removed.roomCode,
            reason: "The room is now empty.",
          });
          return;
        }

        if (removed.room) {
          emitRoomSnapshot(io, rooms, removed.roomId, removed.room);
          io.to(socketRoom(removed.roomId)).emit("room:player:left", {
            playerId: removed.playerId,
            nickname: removed.nickname,
          });
          if (removed.newOwnerPlayerId) {
            io.to(socketRoom(removed.roomId)).emit("room:host:changed", {
              ownerPlayerId: removed.newOwnerPlayerId,
            });
          }
        }
      }, playerReconnectGraceMs);
      playerCleanupTimers.set(disconnected.playerId, cleanupTimer);

      if (disconnected.wasHost) {
        const existingHostTimer = hostTransferTimers.get(disconnected.playerId);
        if (existingHostTimer) clearTimeout(existingHostTimer);

        const hostTimer = setTimeout(() => {
          hostTransferTimers.delete(disconnected.playerId);
          const snapshot = rooms.transferHostIfDisconnected(
            disconnected.roomId,
            disconnected.playerId,
          );
          if (!snapshot) return;

          emitRoomSnapshot(io, rooms, disconnected.roomId, snapshot);
          io.to(socketRoom(disconnected.roomId)).emit("room:host:changed", {
            ownerPlayerId: snapshot.ownerPlayerId,
          });
        }, hostReconnectGraceMs);
        hostTransferTimers.set(disconnected.playerId, hostTimer);
      }
    });
  });

  return {
    roomManager: rooms,
    gameSessionManager: games,
    drawingSessionManager: drawingSessions,
    dispose: () => {
      if (disposing) return;
      disposing = true;
      rateLimiter.clear();
      games.dispose();
      drawingSessions.dispose();
      for (const timer of hostTransferTimers.values()) clearTimeout(timer);
      for (const timer of playerCleanupTimers.values()) clearTimeout(timer);
      hostTransferTimers.clear();
      playerCleanupTimers.clear();
    },
  };
}
