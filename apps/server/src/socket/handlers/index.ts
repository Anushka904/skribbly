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
import { registerDrawingSocketHandlers } from "./drawingHandlers.js";
import { registerPingHandler } from "./pingHandler.js";
import { SocketEventRateLimiter, type SocketEventRateLimitOptions } from "../middleware/rateLimit.js";
import { log } from "../../utils/logger.js";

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

export interface RoomSocketOptions {
  hostReconnectGraceMs?: number;
  playerReconnectGraceMs?: number;
  gameOptions?: GameSessionManagerOptions;
  drawingOptions?: DrawingSessionManagerOptions;
  eventRateLimits?: Partial<SocketEventRateLimitOptions>;
}

export function registerSocketHandlers(
  io: SkribblyServer,
  options: RoomSocketOptions = {},
): RoomSocketRuntime {
  const hostReconnectGraceMs = options.hostReconnectGraceMs ?? 20_000;
  const playerReconnectGraceMs = options.playerReconnectGraceMs ?? 60_000;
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
  const rateLimiter = new SocketEventRateLimiter(options.eventRateLimits);
  let isDisposing = false;
  io.on("connection", (socket) => {
    socket.use(([eventName], next) => {
      if (rateLimiter.allow(socket.id, String(eventName))) {
        next();
        return;
      }
      socket.emit("server:error", {
        code: "RATE_LIMITED",
        message: "You're sending actions too quickly. Please slow down and try again.",
      } satisfies ErrorPayload);
      next(new Error("RATE_LIMITED"));
    });
    log("info", "socket.connected", { socketId: socket.id });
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
      const parsed = createRoomRequestSchema.safeParse(payload);
      if (!parsed.success) {
        sendFailure(acknowledgement, "INVALID_PROFILE", parsed.error.issues[0]?.message ?? "Your profile is invalid.");
        return;
      }

      const result = rooms.createRoom(socket.id, parsed.data.profile);
      if (result.ok && result.room && result.playerId) log("info", "room.created", { roomId: result.room.roomId, playerId: result.playerId });
      if (!result.ok || !result.room || !result.playerId) {
        acknowledgement(result);
        return;
      }

      socket.data.playerId = result.playerId;
      socket.data.roomId = result.room.roomId;
      await socket.join(socketRoom(result.room.roomId));
      socket.emit("room:snapshot", roomSnapshotForPlayer(result.room, result.playerId));
      acknowledgement(roomResultForPlayer(result, result.playerId));
    });

    socket.on("room:join", async (payload, acknowledgement) => {
      if (typeof acknowledgement !== "function") return;
      const parsed = joinRoomRequestSchema.safeParse(payload);
      if (!parsed.success) {
        sendFailure(acknowledgement, "INVALID_PAYLOAD", parsed.error.issues[0]?.message ?? "The join request is invalid.");
        return;
      }

      const result = rooms.joinRoom(socket.id, parsed.data.roomCode, parsed.data.profile);
      if (result.ok && result.room && result.playerId) log("info", "room.joined", { roomId: result.room.roomId, playerId: result.playerId });
      if (!result.ok || !result.room || !result.playerId) {
        acknowledgement(result);
        return;
      }

      socket.data.playerId = result.playerId;
      socket.data.roomId = result.room.roomId;
      await socket.join(socketRoom(result.room.roomId));
      emitRoomSnapshot(io, rooms, result.room.roomId, result.room);
      socket.to(socketRoom(result.room.roomId)).emit("room:player:joined", {
        playerId: result.playerId,
        nickname: parsed.data.profile.nickname,
      });
      acknowledgement(roomResultForPlayer(result, result.playerId));
    });

    socket.on("room:ready:set", (payload, acknowledgement) => {
      if (typeof acknowledgement !== "function") return;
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
      const previous = rooms.getRoomSnapshotBySocket(socket.id);
      const player = previous?.players.find((entry) => entry.playerId === socket.data.playerId);
      const roomId = socket.data.roomId;
      const playerId = rooms.getPlayerIdBySocket(socket.id);

      const result = rooms.leaveRoom(socket.id);
      if (result.ok && roomId && playerId) log("info", "room.left", { roomId, playerId });
      if (result.ok) {
        if (roomId) await socket.leave(socketRoom(roomId));
        delete socket.data.playerId;
        delete socket.data.roomId;

        if (roomId && playerId) {
          games.onPlayerRemoved(roomId, playerId);
          drawingSessions.onPlayerRemoved(roomId, playerId);
        }
        if (roomId && !result.room) {
          log("info", "room.closed", { roomId, reason: "last_player_left" });
          drawingSessions.onRoomClosed(roomId);
        }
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
      const result = games.startGame(socket.id);
      if (result.ok) log("info", "game.started", { roomId: socket.data.roomId ?? null });
      if (!result.ok) socket.emit("game:error", result.error);
      acknowledgement(result);
    });

    socket.on("game:reset", (payload, acknowledgement: GameResetActionAcknowledgement) => {
      if (typeof acknowledgement !== "function") return;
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
      if (result.ok) log("info", "game.reset", { roomId: result.room.roomId, mode: result.mode });
      if (!result.ok) {
        socket.emit("game:error", result.error);
        acknowledgement(result);
        return;
      }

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
      rateLimiter.removeSocket(socket.id);
      log("info", "socket.disconnected", { socketId: socket.id, reason });
      // A process shutdown ends all in-memory rooms. Do not start reconnect,
      // host-transfer or player-expiry timers while the transport is closing.
      if (isDisposing) return;
      const disconnected = rooms.disconnectPlayer(socket.id);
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
          log("info", "room.closed", { roomId: removed.roomId, reason: "empty_room_expired" });
          drawingSessions.onRoomClosed(removed.roomId);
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
      isDisposing = true;
      games.dispose();
      drawingSessions.dispose();
      for (const timer of hostTransferTimers.values()) clearTimeout(timer);
      for (const timer of playerCleanupTimers.values()) clearTimeout(timer);
      hostTransferTimers.clear();
      playerCleanupTimers.clear();
    },
  };
}
