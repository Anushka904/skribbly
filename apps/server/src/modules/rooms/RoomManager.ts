import { randomBytes, randomInt, randomUUID } from "node:crypto";
import {
  defaultRoomSettings,
  roomSettingsSchema,
  type GuestProfile,
  type RoomActionResult,
  type RoomErrorCode,
  type RoomPlayer,
  type RoomSettings,
  type RoomSettingsPatch,
  type RoomSnapshot,
} from "@skribbly/contracts";

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_LENGTH = 6;

interface InternalPlayer {
  playerId: string;
  sessionToken: string;
  nickname: string;
  avatarId: string;
  connectionStatus: "connected" | "disconnected";
  ready: boolean;
  joinedAt: number;
  socketId: string | null;
}

interface InternalRoom {
  roomId: string;
  roomCode: string;
  createdAt: number;
  status: "waiting";
  gameActive: boolean;
  ownerPlayerId: string;
  settings: RoomSettings;
  players: InternalPlayer[];
}

interface SessionReference {
  roomId: string;
  playerId: string;
}

export interface DisconnectedPlayer {
  roomId: string;
  roomCode: string;
  playerId: string;
  nickname: string;
  wasHost: boolean;
  room: RoomSnapshot;
}

export interface ResumedPlayer {
  roomId: string;
  roomCode: string;
  playerId: string;
  previousSocketId: string | null;
  room: RoomSnapshot;
}

export interface RemovedPlayer {
  roomId: string;
  roomCode: string;
  playerId: string;
  nickname: string;
  room: RoomSnapshot | null;
  closed: boolean;
  newOwnerPlayerId: string | null;
}

export interface KickedPlayer {
  targetSocketId: string | null;
  targetPlayerId: string;
  targetNickname: string;
  room: RoomSnapshot;
}

function failure(code: RoomErrorCode, message: string): RoomActionResult {
  return { ok: false, error: { code, message } };
}

function normalizeRoomCode(value: string): string {
  return value.trim().toUpperCase().replace(/[\s-]/g, "");
}

function createRoomCode(): string {
  let code = "";
  for (let index = 0; index < ROOM_CODE_LENGTH; index += 1) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

function createSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export class RoomManager {
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly roomIdsByCode = new Map<string, string>();
  private readonly sessions = new Map<string, SessionReference>();
  private readonly socketMembership = new Map<string, SessionReference>();

  constructor(
    private readonly codeFactory: () => string = createRoomCode,
    private readonly now: () => number = Date.now,
  ) {}

  createRoom(socketId: string, profile: GuestProfile): RoomActionResult {
    if (this.socketMembership.has(socketId)) {
      return failure("ALREADY_IN_ROOM", "Leave your current room before creating another one.");
    }

    const roomCode = this.generateUniqueCode();
    if (!roomCode) {
      return failure("INTERNAL_ERROR", "A unique room code could not be generated. Please try again.");
    }

    const roomId = randomUUID();
    const player = this.createPlayer(profile, socketId);
    const room: InternalRoom = {
      roomId,
      roomCode,
      createdAt: this.now(),
      status: "waiting",
      gameActive: false,
      ownerPlayerId: player.playerId,
      settings: { ...defaultRoomSettings, customWords: [] },
      players: [player],
    };

    this.rooms.set(roomId, room);
    this.roomIdsByCode.set(roomCode, roomId);
    this.sessions.set(player.sessionToken, { roomId, playerId: player.playerId });
    this.socketMembership.set(socketId, { roomId, playerId: player.playerId });

    return {
      ok: true,
      room: this.toSnapshot(room),
      sessionToken: player.sessionToken,
      playerId: player.playerId,
    };
  }

  joinRoom(socketId: string, rawRoomCode: string, profile: GuestProfile): RoomActionResult {
    if (this.socketMembership.has(socketId)) {
      return failure("ALREADY_IN_ROOM", "You are already in a room.");
    }

    const roomCode = normalizeRoomCode(rawRoomCode);
    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(roomCode)) {
      return failure("INVALID_ROOM_CODE", "Enter a valid six-character room code.");
    }

    const roomId = this.roomIdsByCode.get(roomCode);
    if (!roomId) return failure("ROOM_NOT_FOUND", "That room does not exist or has expired.");

    const room = this.rooms.get(roomId);
    if (!room || room.status !== "waiting" || room.gameActive) {
      return failure("ROOM_UNAVAILABLE", "That room is no longer accepting players.");
    }

    if (room.players.length >= room.settings.maximumPlayers) {
      return failure("ROOM_FULL", "That room has reached its player limit.");
    }

    const player = this.createPlayer(profile, socketId);
    room.players.push(player);
    this.sessions.set(player.sessionToken, { roomId, playerId: player.playerId });
    this.socketMembership.set(socketId, { roomId, playerId: player.playerId });

    return {
      ok: true,
      room: this.toSnapshot(room),
      sessionToken: player.sessionToken,
      playerId: player.playerId,
    };
  }

  setReady(socketId: string, ready: boolean): RoomActionResult {
    const membership = this.socketMembership.get(socketId);
    if (!membership) return failure("NOT_IN_ROOM", "Join a room before changing your ready status.");

    const room = this.rooms.get(membership.roomId);
    const player = room?.players.find((entry) => entry.playerId === membership.playerId);
    if (!room || !player || player.connectionStatus !== "connected") {
      return failure("NOT_IN_ROOM", "Your room membership is no longer active.");
    }

    player.ready = ready;
    return { ok: true, room: this.toSnapshot(room) };
  }

  updateSettings(socketId: string, patch: RoomSettingsPatch): RoomActionResult {
    const membership = this.socketMembership.get(socketId);
    if (!membership) return failure("NOT_IN_ROOM", "Join a room before changing its settings.");

    const room = this.rooms.get(membership.roomId);
    if (!room) return failure("ROOM_NOT_FOUND", "This room is no longer available.");
    if (room.ownerPlayerId !== membership.playerId) {
      return failure("NOT_HOST", "Only the room host can change game settings.");
    }
    if (room.gameActive) {
      return failure("ROOM_UNAVAILABLE", "Room settings are locked after the game starts.");
    }

    const parsed = roomSettingsSchema.safeParse({
      ...room.settings,
      ...patch,
    });
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? "The room settings are invalid.";
      return failure("INVALID_SETTINGS", message);
    }

    if (parsed.data.maximumPlayers < room.players.length) {
      return failure(
        "CAPACITY_BELOW_CURRENT",
        "Maximum players cannot be lower than the number of players already in the room.",
      );
    }

    room.settings = parsed.data;
    return { ok: true, room: this.toSnapshot(room) };
  }

  leaveRoom(socketId: string): RoomActionResult {
    const membership = this.socketMembership.get(socketId);
    if (!membership) return failure("NOT_IN_ROOM", "You are not currently in a room.");

    const room = this.rooms.get(membership.roomId);
    const player = room?.players.find((entry) => entry.playerId === membership.playerId);
    if (!room || !player) {
      this.socketMembership.delete(socketId);
      return failure("NOT_IN_ROOM", "Your room membership is no longer active.");
    }

    this.removePlayer(room, player);
    if (room.players.length === 0) {
      this.deleteRoom(room);
      return { ok: true, room: null };
    }

    if (room.ownerPlayerId === player.playerId) {
      room.ownerPlayerId = this.selectNextOwner(room).playerId;
    }

    return { ok: true, room: this.toSnapshot(room) };
  }

  disconnectPlayer(socketId: string): DisconnectedPlayer | null {
    const membership = this.socketMembership.get(socketId);
    if (!membership) return null;

    const room = this.rooms.get(membership.roomId);
    const player = room?.players.find((entry) => entry.playerId === membership.playerId);
    if (!room || !player || player.socketId !== socketId) {
      this.socketMembership.delete(socketId);
      return null;
    }

    this.socketMembership.delete(socketId);
    player.socketId = null;
    player.connectionStatus = "disconnected";
    player.ready = false;

    return {
      roomId: room.roomId,
      roomCode: room.roomCode,
      playerId: player.playerId,
      nickname: player.nickname,
      wasHost: room.ownerPlayerId === player.playerId,
      room: this.toSnapshot(room),
    };
  }

  resumeSession(sessionToken: string, socketId: string): ResumedPlayer | null {
    const reference = this.sessions.get(sessionToken);
    if (!reference) return null;

    const room = this.rooms.get(reference.roomId);
    const player = room?.players.find((entry) => entry.playerId === reference.playerId);
    if (!room || !player) {
      this.sessions.delete(sessionToken);
      return null;
    }

    if (this.socketMembership.has(socketId)) return null;

    const previousSocketId = player.socketId;
    if (previousSocketId) this.socketMembership.delete(previousSocketId);

    player.socketId = socketId;
    player.connectionStatus = "connected";
    player.ready = false;
    this.socketMembership.set(socketId, reference);

    return {
      roomId: room.roomId,
      roomCode: room.roomCode,
      playerId: player.playerId,
      previousSocketId,
      room: this.toSnapshot(room),
    };
  }

  transferHostIfDisconnected(roomId: string, playerId: string): RoomSnapshot | null {
    const room = this.rooms.get(roomId);
    if (!room || room.ownerPlayerId !== playerId) return null;

    const currentHost = room.players.find((player) => player.playerId === playerId);
    if (!currentHost || currentHost.connectionStatus !== "disconnected") return null;

    const nextHost = room.players
      .filter((player) => player.playerId !== playerId && player.connectionStatus === "connected")
      .sort((left, right) => left.joinedAt - right.joinedAt)[0];

    if (!nextHost) return null;
    room.ownerPlayerId = nextHost.playerId;
    return this.toSnapshot(room);
  }

  removeExpiredPlayer(roomId: string, playerId: string): RemovedPlayer | null {
    const room = this.rooms.get(roomId);
    const player = room?.players.find((entry) => entry.playerId === playerId);
    if (!room || !player || player.connectionStatus !== "disconnected") return null;

    const wasHost = room.ownerPlayerId === playerId;
    const nickname = player.nickname;
    this.removePlayer(room, player);

    if (room.players.length === 0) {
      const removed = {
        roomId,
        roomCode: room.roomCode,
        playerId,
        nickname,
        room: null,
        closed: true,
        newOwnerPlayerId: null,
      } satisfies RemovedPlayer;
      this.deleteRoom(room);
      return removed;
    }

    if (wasHost) room.ownerPlayerId = this.selectNextOwner(room).playerId;
    return {
      roomId,
      roomCode: room.roomCode,
      playerId,
      nickname,
      room: this.toSnapshot(room),
      closed: false,
      newOwnerPlayerId: wasHost ? room.ownerPlayerId : null,
    };
  }

  kickPlayer(socketId: string, targetPlayerId: string): { result: RoomActionResult; kicked?: KickedPlayer } {
    const membership = this.socketMembership.get(socketId);
    if (!membership) {
      return { result: failure("NOT_IN_ROOM", "Join a room before managing players.") };
    }

    const room = this.rooms.get(membership.roomId);
    if (!room) return { result: failure("ROOM_NOT_FOUND", "This room is no longer available.") };
    if (room.ownerPlayerId !== membership.playerId) {
      return { result: failure("NOT_HOST", "Only the room host can remove players.") };
    }
    if (targetPlayerId === room.ownerPlayerId) {
      return { result: failure("CANNOT_KICK_HOST", "The room host cannot remove themselves.") };
    }

    const target = room.players.find((player) => player.playerId === targetPlayerId);
    if (!target) return { result: failure("PLAYER_NOT_FOUND", "That player is no longer in the room.") };

    const kicked: KickedPlayer = {
      targetSocketId: target.socketId,
      targetPlayerId: target.playerId,
      targetNickname: target.nickname,
      room: this.toSnapshot(room),
    };
    this.removePlayer(room, target);
    kicked.room = this.toSnapshot(room);

    return {
      result: { ok: true, room: kicked.room },
      kicked,
    };
  }

  getRoomSnapshotByRoomId(roomId: string): RoomSnapshot | null {
    const room = this.rooms.get(roomId);
    return room ? this.toSnapshot(room) : null;
  }

  getPlayerIdBySocket(socketId: string): string | null {
    return this.socketMembership.get(socketId)?.playerId ?? null;
  }

  getSocketIdForPlayer(roomId: string, playerId: string): string | null {
    const room = this.rooms.get(roomId);
    const player = room?.players.find((entry) => entry.playerId === playerId);
    return player?.socketId ?? null;
  }

  resetReady(roomId: string): RoomSnapshot | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    for (const player of room.players) player.ready = false;
    return this.toSnapshot(room);
  }

  setGameActive(roomId: string, active: boolean): boolean {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    room.gameActive = active;
    return true;
  }

  isGameActive(roomId: string): boolean {
    return this.rooms.get(roomId)?.gameActive ?? false;
  }

  getRoomSnapshotBySocket(socketId: string): RoomSnapshot | null {
    const membership = this.socketMembership.get(socketId);
    const room = membership ? this.rooms.get(membership.roomId) : undefined;
    return room ? this.toSnapshot(room) : null;
  }

  getRoomIdBySocket(socketId: string): string | null {
    return this.socketMembership.get(socketId)?.roomId ?? null;
  }

  getRoomIdBySession(sessionToken: string): string | null {
    return this.sessions.get(sessionToken)?.roomId ?? null;
  }

  private generateUniqueCode(): string | null {
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const candidate = this.codeFactory();
      if (/^[A-HJ-NP-Z2-9]{6}$/.test(candidate) && !this.roomIdsByCode.has(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  private createPlayer(profile: GuestProfile, socketId: string): InternalPlayer {
    return {
      playerId: randomUUID(),
      sessionToken: createSessionToken(),
      nickname: profile.nickname,
      avatarId: profile.avatarId,
      connectionStatus: "connected",
      ready: false,
      joinedAt: this.now(),
      socketId,
    };
  }

  private removePlayer(room: InternalRoom, player: InternalPlayer): void {
    room.players = room.players.filter((entry) => entry.playerId !== player.playerId);
    this.sessions.delete(player.sessionToken);
    if (player.socketId) this.socketMembership.delete(player.socketId);
  }

  private deleteRoom(room: InternalRoom): void {
    this.rooms.delete(room.roomId);
    this.roomIdsByCode.delete(room.roomCode);
    for (const player of room.players) {
      this.sessions.delete(player.sessionToken);
      if (player.socketId) this.socketMembership.delete(player.socketId);
    }
  }

  private selectNextOwner(room: InternalRoom): InternalPlayer {
    return [...room.players].sort((left, right) => {
      if (left.connectionStatus !== right.connectionStatus) {
        return left.connectionStatus === "connected" ? -1 : 1;
      }
      return left.joinedAt - right.joinedAt;
    })[0]!;
  }

  private toSnapshot(room: InternalRoom): RoomSnapshot {
    const players: RoomPlayer[] = room.players.map((player) => ({
      playerId: player.playerId,
      nickname: player.nickname,
      avatarId: player.avatarId,
      connectionStatus: player.connectionStatus,
      ready: player.ready,
      joinedAt: player.joinedAt,
      isHost: player.playerId === room.ownerPlayerId,
    }));

    return {
      roomId: room.roomId,
      roomCode: room.roomCode,
      createdAt: room.createdAt,
      status: room.status,
      ownerPlayerId: room.ownerPlayerId,
      settings: { ...room.settings, customWords: [...room.settings.customWords] },
      players,
      playerCount: players.length,
    };
  }
}
