import type { Server } from "socket.io";
import type {
  ClientToServerEvents,
  DrawingActionResult,
  DrawingClearEvent,
  DrawingErrorCode,
  DrawingHistorySnapshot,
  DrawingOperation,
  DrawingPoint,
  DrawingStroke,
  DrawingStrokeCancelEvent,
  DrawingStrokeEndEvent,
  DrawingStrokeEvent,
  DrawingStrokePointsEvent,
  DrawingUndoEvent,
  GameSnapshot,
  ServerToClientEvents,
} from "@skribbly/contracts";
import type { RoomManager } from "../rooms/RoomManager.js";
import type { GameSessionManager } from "./GameSessionManager.js";
import { replayDrawingOperations } from "./drawingHistory.js";

type DrawingServer = Server<ClientToServerEvents, ServerToClientEvents>;

export interface DrawingLimits {
  maxPointsPerBatch: number;
  maxPointsPerStroke: number;
  maxStrokesPerTurn: number;
  maxTotalPointsPerTurn: number;
  maxOperationsPerTurn: number;
  maxActiveStrokes: number;
  maxEventBytes: number;
  maxEventsPerSecond: number;
}

export const DEFAULT_DRAWING_LIMITS: Readonly<DrawingLimits> = {
  maxPointsPerBatch: 32,
  maxPointsPerStroke: 1_200,
  maxStrokesPerTurn: 250,
  maxTotalPointsPerTurn: 20_000,
  maxOperationsPerTurn: 6_000,
  maxActiveStrokes: 1,
  maxEventBytes: 8_192,
  maxEventsPerSecond: 90,
};

export interface DrawingSessionManagerOptions {
  now?: () => number;
  limits?: Partial<DrawingLimits>;
}

interface ActiveStroke {
  stroke: DrawingStroke;
  nextBatchIndex: number;
  acceptedBatches: Map<number, { fingerprint: string; sequence: number }>;
}

interface RateBucket {
  tokens: number;
  updatedAt: number;
}

export class DrawingRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();

  constructor(
    private readonly eventsPerSecond: number,
    private readonly now: () => number = Date.now,
  ) {}

  allow(playerId: string): boolean {
    const currentTime = this.now();
    const capacity = this.eventsPerSecond * 2;
    const bucket = this.buckets.get(playerId) ?? {
      tokens: capacity,
      updatedAt: currentTime,
    };
    const elapsedSeconds = Math.max(0, currentTime - bucket.updatedAt) / 1_000;
    bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSeconds * this.eventsPerSecond);
    bucket.updatedAt = currentTime;
    if (bucket.tokens < 1) {
      this.buckets.set(playerId, bucket);
      return false;
    }
    bucket.tokens -= 1;
    this.buckets.set(playerId, bucket);
    return true;
  }

  remove(playerId: string): void {
    this.buckets.delete(playerId);
  }

  clear(): void {
    this.buckets.clear();
  }
}

interface DrawingSession {
  gameId: string;
  stateVersion: number;
  turnNumber: number;
  drawerPlayerId: string;
  sequence: number;
  strokes: DrawingStroke[];
  operations: DrawingOperation[];
  activeStrokeId: string | null;
  activeStrokes: Map<string, ActiveStroke>;
  strokeIds: Set<string>;
  completedStrokeSequences: Map<string, number>;
  totalPointCount: number;
  accepting: boolean;
}

interface AuthorizedAction {
  roomId: string;
  playerId: string;
  game: GameSnapshot;
  session: DrawingSession;
}

function roomChannel(roomId: string): string {
  return "room:" + roomId;
}

type DrawingActionFailure = Extract<DrawingActionResult, { ok: false }>;

type DrawerAuthorizationResult =
  | { authorized: true; value: AuthorizedAction }
  | { authorized: false; result: DrawingActionFailure };

function failure(code: DrawingErrorCode, message: string): DrawingActionFailure {
  return { ok: false, error: { code, message } };
}

function clonePoint(point: DrawingPoint): DrawingPoint {
  return { ...point };
}

function cloneStroke(stroke: DrawingStroke): DrawingStroke {
  return {
    ...stroke,
    points: stroke.points.map(clonePoint),
  };
}

function cloneOperation(operation: DrawingOperation): DrawingOperation {
  switch (operation.type) {
    case "stroke:start":
      return { ...operation, stroke: cloneStroke(operation.stroke) };
    case "stroke:points":
      return { ...operation, points: operation.points.map(clonePoint) };
    default:
      return { ...operation };
  }
}

function byteLength(value: unknown): number {
  const serialized = JSON.stringify(value);
  return Buffer.byteLength(serialized ?? "", "utf8");
}

export class DrawingSessionManager {
  private readonly sessions = new Map<string, DrawingSession>();
  private readonly rateLimiter: DrawingRateLimiter;
  private readonly now: () => number;
  private readonly limits: DrawingLimits;

  constructor(
    private readonly io: DrawingServer,
    private readonly rooms: RoomManager,
    private readonly games: GameSessionManager,
    options: DrawingSessionManagerOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.limits = {
      ...DEFAULT_DRAWING_LIMITS,
      ...options.limits,
      maxPointsPerBatch: Math.min(32, options.limits?.maxPointsPerBatch ?? DEFAULT_DRAWING_LIMITS.maxPointsPerBatch),
      maxPointsPerStroke: Math.min(1_200, options.limits?.maxPointsPerStroke ?? DEFAULT_DRAWING_LIMITS.maxPointsPerStroke),
      maxStrokesPerTurn: Math.min(250, options.limits?.maxStrokesPerTurn ?? DEFAULT_DRAWING_LIMITS.maxStrokesPerTurn),
      maxOperationsPerTurn: Math.min(6_000, options.limits?.maxOperationsPerTurn ?? DEFAULT_DRAWING_LIMITS.maxOperationsPerTurn),
      maxActiveStrokes: 1,
    };
    this.rateLimiter = new DrawingRateLimiter(this.limits.maxEventsPerSecond, this.now);
  }

  /**
   * Called synchronously by GameSessionManager after each public state transition.
   * DRAWING starts a fresh per-turn session; ROUND_RESULTS freezes the previous one.
   */
  onGameStateChanged(roomId: string, snapshot: GameSnapshot): void {
    const current = this.sessions.get(roomId);

    if (snapshot.phase === "GAME_OVER") {
      if (current) {
        current.stateVersion = snapshot.stateVersion;
        this.cancelActiveStroke(roomId, current, "turn-ended");
      }
      this.sessions.delete(roomId);
      return;
    }

    if (snapshot.phase === "DRAWING" && snapshot.drawerPlayerId) {
      if (
        current
        && current.gameId === snapshot.gameId
        && current.turnNumber === snapshot.turnNumber
        && current.drawerPlayerId === snapshot.drawerPlayerId
      ) {
        // A non-drawer can leave mid-turn. GameSessionManager increments stateVersion;
        // preserve the drawing, but interrupt an in-flight stroke so stale packets fail.
        if (current.stateVersion !== snapshot.stateVersion) {
          current.stateVersion = snapshot.stateVersion;
          this.cancelActiveStroke(roomId, current, "stroke-interrupted");
        }
        current.accepting = true;
        return;
      }

      if (current) this.cancelActiveStroke(roomId, current, "turn-ended");
      const session = this.createSession(snapshot);
      this.sessions.set(roomId, session);
      this.io.to(roomChannel(roomId)).emit("drawing:history:snapshot", this.toSnapshot(session));
      return;
    }

    if (
      current
      && current.gameId === snapshot.gameId
      && current.turnNumber === snapshot.turnNumber
      && snapshot.phase === "ROUND_RESULTS"
    ) {
      current.accepting = false;
      current.stateVersion = snapshot.stateVersion;
      this.cancelActiveStroke(roomId, current, "turn-ended");
      return;
    }

    // The next WORD_SELECTION belongs to a different turn. Drop the old turn's
    // board before a new drawer starts, so no previous drawing can leak forward.
    if (current && (
      current.gameId !== snapshot.gameId
      || current.turnNumber !== snapshot.turnNumber
      || snapshot.phase === "WORD_SELECTION"
    )) {
      this.cancelActiveStroke(roomId, current, "turn-ended");
      this.sessions.delete(roomId);
    }
  }

  onPlayerDisconnected(roomId: string, playerId: string): void {
    const session = this.sessions.get(roomId);
    if (session?.drawerPlayerId === playerId) {
      // A pointer that was in flight is discarded. The player can start a new
      // stroke if they reconnect within the existing game-engine grace period.
      this.cancelActiveStroke(roomId, session, "drawer-disconnected");
    }
  }

  onPlayerReconnected(roomId: string, playerId: string, socketId: string): void {
    const game = this.games.getPublicSnapshot(roomId);
    const session = this.sessions.get(roomId);
    if (
      !game
      || !session
      || session.gameId !== game.gameId
      || session.turnNumber !== game.turnNumber
      || (game.phase !== "DRAWING" && game.phase !== "ROUND_RESULTS")
      || !game.playerOrder.includes(playerId)
      || !this.isConnectedRoomMember(roomId, playerId)
    ) {
      return;
    }
    this.io.to(socketId).emit("drawing:history:snapshot", this.toSnapshot(session));
  }

  startStroke(
    socketId: string,
    payload: {
      gameId: string;
      stateVersion: number;
      strokeId: string;
      tool: "brush" | "eraser";
      color: string;
      width: number;
      point: DrawingPoint;
    },
  ): DrawingActionResult {
    const authorized = this.authorizeDrawer(socketId, payload.gameId, payload.stateVersion);
    if (!authorized.authorized) return authorized.result;
    const { roomId, playerId, session } = authorized.value;

    if (byteLength(payload) > this.limits.maxEventBytes) {
      return failure("DRAWING_INVALID_PAYLOAD", "The stroke start payload is too large.");
    }
    if (!this.consumeRateLimit(playerId)) {
      return failure("DRAWING_RATE_LIMITED", "Drawing updates are arriving too quickly.");
    }
    // Keep three operation slots reserved so a new stroke can always be
    // ended, cleared or safely cancelled when the drawer disconnects or the turn ends.
    if (session.operations.length >= this.limits.maxOperationsPerTurn - 3) {
      return failure("DRAWING_TOO_MANY_OPERATIONS", "This turn has reached its drawing operation limit.");
    }
    if (session.strokeIds.size >= this.limits.maxStrokesPerTurn) {
      return failure("DRAWING_TOO_MANY_STROKES", "This turn has reached its stroke limit.");
    }
    if (session.activeStrokes.size >= Math.min(this.limits.maxActiveStrokes, 1)) {
      return failure("DRAWING_ACTIVE_STROKE", "Finish the active stroke before starting another.");
    }
    if (session.strokeIds.has(payload.strokeId)) {
      return failure("DRAWING_DUPLICATE_STROKE", "That stroke ID has already been used in this turn.");
    }
    if (session.totalPointCount + 1 > this.limits.maxTotalPointsPerTurn) {
      return failure("DRAWING_TOTAL_POINTS_LIMIT", "This turn has reached its total point limit.");
    }

    const sequence = this.nextSequence(session);
    const stroke: DrawingStroke = {
      id: payload.strokeId,
      gameId: session.gameId,
      tool: payload.tool,
      color: payload.color,
      width: payload.width,
      points: [clonePoint(payload.point)],
      sequence,
      ended: false,
    };
    session.strokeIds.add(stroke.id);
    session.strokes.push(stroke);
    session.totalPointCount += 1;
    session.activeStrokeId = stroke.id;
    session.activeStrokes.set(stroke.id, {
      stroke,
      nextBatchIndex: 0,
      acceptedBatches: new Map(),
    });
    session.operations.push({
      sequence,
      type: "stroke:start",
      stroke: cloneStroke(stroke),
    });

    const event: DrawingStrokeEvent = {
      gameId: session.gameId,
      stateVersion: session.stateVersion,
      sequence,
      stroke: cloneStroke(stroke),
    };
    this.emitToOtherPlayers(roomId, playerId, "drawing:stroke", event);
    return { ok: true, sequence, stroke: cloneStroke(stroke) };
  }

  appendStrokePoints(
    socketId: string,
    payload: {
      gameId: string;
      stateVersion: number;
      strokeId: string;
      batchIndex: number;
      points: DrawingPoint[];
    },
  ): DrawingActionResult {
    const authorized = this.authorizeDrawer(socketId, payload.gameId, payload.stateVersion);
    if (!authorized.authorized) return authorized.result;
    const { roomId, playerId, session } = authorized.value;

    if (byteLength(payload) > this.limits.maxEventBytes) {
      return failure("DRAWING_INVALID_PAYLOAD", "The drawing point batch is too large.");
    }
    if (payload.points.length > this.limits.maxPointsPerBatch) {
      return failure("DRAWING_TOO_COMPLEX", "A point batch contains too many points.");
    }

    const active = session.activeStrokes.get(payload.strokeId);
    if (!active) return failure("DRAWING_STROKE_NOT_FOUND", "This stroke is no longer active.");

    const fingerprint = JSON.stringify(payload.points);
    const accepted = active.acceptedBatches.get(payload.batchIndex);
    if (accepted) {
      if (accepted.fingerprint === fingerprint) {
        return { ok: true, sequence: accepted.sequence, duplicate: true };
      }
      return failure("DRAWING_DUPLICATE_EVENT", "A previously accepted batch was resent with different points.");
    }
    if (payload.batchIndex !== active.nextBatchIndex) {
      return failure("DRAWING_OUT_OF_ORDER", "Point batches must arrive in increasing order without gaps.");
    }
    if (active.stroke.points.length + payload.points.length > this.limits.maxPointsPerStroke) {
      return failure("DRAWING_TOO_COMPLEX", "A stroke contains too many points.");
    }
    if (session.totalPointCount + payload.points.length > this.limits.maxTotalPointsPerTurn) {
      return failure("DRAWING_TOTAL_POINTS_LIMIT", "This turn has reached its total point limit.");
    }
    if (session.operations.length >= this.limits.maxOperationsPerTurn - 3) {
      return failure("DRAWING_TOO_MANY_OPERATIONS", "This turn has reached its drawing operation limit.");
    }
    if (!this.consumeRateLimit(playerId)) {
      return failure("DRAWING_RATE_LIMITED", "Drawing updates are arriving too quickly.");
    }

    const points = payload.points.map(clonePoint);
    active.stroke.points.push(...points);
    active.nextBatchIndex += 1;
    session.totalPointCount += points.length;
    const sequence = this.nextSequence(session);
    active.acceptedBatches.set(payload.batchIndex, {
      fingerprint,
      sequence,
    });
    session.operations.push({
      sequence,
      type: "stroke:points",
      strokeId: payload.strokeId,
      batchIndex: payload.batchIndex,
      points,
    });

    const event: DrawingStrokePointsEvent = {
      gameId: session.gameId,
      stateVersion: session.stateVersion,
      sequence,
      strokeId: payload.strokeId,
      batchIndex: payload.batchIndex,
      points: points.map(clonePoint),
    };
    this.emitToOtherPlayers(roomId, playerId, "drawing:stroke:points", event);
    return { ok: true, sequence };
  }

  endStroke(
    socketId: string,
    payload: { gameId: string; stateVersion: number; strokeId: string },
  ): DrawingActionResult {
    const authorized = this.authorizeDrawer(socketId, payload.gameId, payload.stateVersion);
    if (!authorized.authorized) return authorized.result;
    const { roomId, playerId, session } = authorized.value;

    const completedSequence = session.completedStrokeSequences.get(payload.strokeId);
    if (completedSequence !== undefined) {
      return { ok: true, sequence: completedSequence, duplicate: true };
    }
    const active = session.activeStrokes.get(payload.strokeId);
    if (!active) return failure("DRAWING_STROKE_NOT_FOUND", "This stroke is no longer active.");
    if (session.operations.length >= this.limits.maxOperationsPerTurn) {
      return failure("DRAWING_TOO_MANY_OPERATIONS", "This turn has reached its drawing operation limit.");
    }
    if (!this.consumeRateLimit(playerId)) {
      return failure("DRAWING_RATE_LIMITED", "Drawing updates are arriving too quickly.");
    }

    active.stroke.ended = true;
    session.activeStrokes.delete(payload.strokeId);
    session.activeStrokeId = null;
    const sequence = this.nextSequence(session);
    session.completedStrokeSequences.set(payload.strokeId, sequence);
    session.operations.push({
      sequence,
      type: "stroke:end",
      strokeId: payload.strokeId,
    });

    const event: DrawingStrokeEndEvent = {
      gameId: session.gameId,
      stateVersion: session.stateVersion,
      sequence,
      strokeId: payload.strokeId,
    };
    this.emitToOtherPlayers(roomId, playerId, "drawing:stroke:end", event);
    return { ok: true, sequence, stroke: cloneStroke(active.stroke) };
  }

  undo(
    socketId: string,
    payload: { gameId: string; stateVersion: number },
  ): DrawingActionResult {
    const authorized = this.authorizeDrawer(socketId, payload.gameId, payload.stateVersion);
    if (!authorized.authorized) return authorized.result;
    const { roomId, playerId, session } = authorized.value;

    if (session.activeStrokes.size > 0) {
      return failure("DRAWING_ACTIVE_STROKE", "Finish the active stroke before undoing.");
    }
    const target = [...session.strokes].reverse().find((stroke) => stroke.ended);
    if (!target) return failure("DRAWING_NOTHING_TO_UNDO", "There is no visible stroke to undo.");
    if (session.operations.length >= this.limits.maxOperationsPerTurn) {
      return failure("DRAWING_TOO_MANY_OPERATIONS", "This turn has reached its drawing operation limit.");
    }
    if (!this.consumeRateLimit(playerId)) {
      return failure("DRAWING_RATE_LIMITED", "Drawing updates are arriving too quickly.");
    }

    session.strokes = session.strokes.filter((stroke: DrawingStroke) => stroke.id !== target.id);
    const sequence = this.nextSequence(session);
    session.operations.push({
      sequence,
      type: "undo",
      targetStrokeId: target.id,
    });
    const event: DrawingUndoEvent = {
      gameId: session.gameId,
      stateVersion: session.stateVersion,
      sequence,
      targetStrokeId: target.id,
    };
    this.emitToOtherPlayers(roomId, playerId, "drawing:undo", event);
    return { ok: true, sequence, targetStrokeId: target.id };
  }

  clear(
    socketId: string,
    payload: { gameId: string; stateVersion: number },
  ): DrawingActionResult {
    const authorized = this.authorizeDrawer(socketId, payload.gameId, payload.stateVersion);
    if (!authorized.authorized) return authorized.result;
    const { roomId, playerId, session } = authorized.value;

    const requiredOperations = session.activeStrokes.size > 0 ? 2 : 1;
    if (session.operations.length + requiredOperations > this.limits.maxOperationsPerTurn) {
      return failure("DRAWING_TOO_MANY_OPERATIONS", "This turn has reached its drawing operation limit.");
    }
    if (!this.consumeRateLimit(playerId)) {
      return failure("DRAWING_RATE_LIMITED", "Drawing updates are arriving too quickly.");
    }

    if (session.activeStrokeId) {
      this.cancelActiveStroke(roomId, session, "stroke-interrupted");
    }
    session.strokes = [];
    const sequence = this.nextSequence(session);
    session.operations.push({ sequence, type: "clear" });
    const event: DrawingClearEvent = {
      gameId: session.gameId,
      stateVersion: session.stateVersion,
      sequence,
    };
    this.emitToOtherPlayers(roomId, playerId, "drawing:clear", event);
    return { ok: true, sequence };
  }

  requestHistory(socketId: string, gameId: string): DrawingActionResult {
    const roomId = this.rooms.getRoomIdBySocket(socketId);
    const playerId = this.rooms.getPlayerIdBySocket(socketId);
    if (!roomId || !playerId || !this.isConnectedRoomMember(roomId, playerId)) {
      return failure("DRAWING_NOT_IN_ROOM", "A connected room session is required to view drawing history.");
    }

    const game = this.games.getPublicSnapshot(roomId);
    if (!game || game.gameId !== gameId) {
      return failure("DRAWING_GAME_NOT_FOUND", "This drawing does not belong to the active game.");
    }
    if (!game.playerOrder.includes(playerId)) {
      return failure("DRAWING_NOT_IN_ROOM", "Only players in this game can request its drawing history.");
    }
    if (game.phase !== "DRAWING" && game.phase !== "ROUND_RESULTS") {
      return failure("DRAWING_NOT_ACTIVE", "There is no recoverable drawing for the current turn.");
    }

    let session = this.sessions.get(roomId);

    // Repair the drawing session on demand if a client requests its initial
    // history while the game has already entered DRAWING but the state-change
    // callback was missed during a reconnect or rapid page transition.
    if (
      !session
      || session.gameId !== game.gameId
      || session.turnNumber !== game.turnNumber
      || session.drawerPlayerId !== game.drawerPlayerId
    ) {
      if (game.phase !== "DRAWING" || !game.drawerPlayerId) {
        return failure("DRAWING_NOT_ACTIVE", "There is no recoverable drawing for the current turn.");
      }
      session = this.createSession(game);
      this.sessions.set(roomId, session);
    } else if (session.stateVersion !== game.stateVersion) {
      // A public game-state update (for example, a player disconnecting) can
      // advance stateVersion without changing the drawer or turn. Keep the
      // canonical board, but seal any in-flight stroke against the new version.
      session.stateVersion = game.stateVersion;
      session.accepting = game.phase === "DRAWING";
      if (session.activeStrokes.size > 0) {
        this.cancelActiveStroke(roomId, session, "stroke-interrupted");
      }
    }

    // Keep the writable/frozen flag aligned with the authoritative phase,
    // including when history is requested to recover a reconnecting client.
    session.accepting = game.phase === "DRAWING";

    if (!this.consumeRateLimit(playerId)) {
      return failure("DRAWING_RATE_LIMITED", "Drawing history is being requested too frequently.");
    }
    const history = this.toSnapshot(session);
    this.io.to(socketId).emit("drawing:history:snapshot", history);
    return { ok: true, sequence: history.sequence, history };
  }

  onGameReset(roomId: string, gameId: string): void {
    const session = this.sessions.get(roomId);
    if (!session || session.gameId !== gameId) return;
    this.cancelActiveStroke(roomId, session, "turn-ended");
    this.sessions.delete(roomId);
  }

  onRoomClosed(roomId: string, playerIds: readonly string[] = []): void {
    this.sessions.delete(roomId);
    for (const playerId of playerIds) this.rateLimiter.remove(playerId);
  }

  onPlayerRemoved(_roomId: string, playerId: string): void {
    this.rateLimiter.remove(playerId);
  }

  dispose(): void {
    this.sessions.clear();
    this.rateLimiter.clear();
  }

  getHistory(roomId: string): DrawingHistorySnapshot | null {
    const session = this.sessions.get(roomId);
    return session ? this.toSnapshot(session) : null;
  }

  private createSession(game: GameSnapshot): DrawingSession {
    return {
      gameId: game.gameId,
      stateVersion: game.stateVersion,
      turnNumber: game.turnNumber,
      drawerPlayerId: game.drawerPlayerId!,
      sequence: 0,
      strokes: [],
      operations: [],
      activeStrokeId: null,
      activeStrokes: new Map(),
      strokeIds: new Set(),
      completedStrokeSequences: new Map(),
      totalPointCount: 0,
      accepting: true,
    };
  }

  private authorizeDrawer(
    socketId: string,
    gameId: string,
    stateVersion: number,
  ): DrawerAuthorizationResult {
    const roomId = this.rooms.getRoomIdBySocket(socketId);
    const playerId = this.rooms.getPlayerIdBySocket(socketId);
    if (!roomId || !playerId || !this.isConnectedRoomMember(roomId, playerId)) {
      return {
        authorized: false,
        result: failure("DRAWING_NOT_IN_ROOM", "A connected room session is required to draw."),
      };
    }

    const game = this.games.getPublicSnapshot(roomId);
    if (!game || game.gameId !== gameId) {
      return {
        authorized: false,
        result: failure("DRAWING_GAME_NOT_FOUND", "This drawing belongs to another game."),
      };
    }
    if (game.phase !== "DRAWING" || game.phaseEndsAt === null) {
      return {
        authorized: false,
        result: failure("DRAWING_NOT_ACTIVE", "Drawing is only accepted during the DRAWING phase."),
      };
    }
    if (game.phaseEndsAt <= this.now()) {
      return {
        authorized: false,
        result: failure("DRAWING_DEADLINE_PASSED", "The server drawing deadline has passed."),
      };
    }
    if (game.stateVersion !== stateVersion) {
      return {
        authorized: false,
        result: failure("DRAWING_STALE_STATE", "The game state changed. Synchronize before drawing again."),
      };
    }
    if (game.drawerPlayerId !== playerId) {
      return {
        authorized: false,
        result: failure("DRAWING_NOT_DRAWER", "Only the assigned drawer can change the canvas."),
      };
    }

    let session = this.sessions.get(roomId);
    if (!session) {
      session = this.createSession(game);
      this.sessions.set(roomId, session);
    }
    if (
      !session.accepting
      || session.gameId !== game.gameId
      || session.stateVersion !== game.stateVersion
      || session.turnNumber !== game.turnNumber
      || session.drawerPlayerId !== playerId
    ) {
      return {
        authorized: false,
        result: failure("DRAWING_STALE_STATE", "The drawing session no longer matches this game turn."),
      };
    }

    return { authorized: true, value: { roomId, playerId, game, session } };
  }
  private isConnectedRoomMember(roomId: string, playerId: string): boolean {
    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    return Boolean(room?.players.some(
      (player) => player.playerId === playerId && player.connectionStatus === "connected",
    ));
  }

  private consumeRateLimit(playerId: string): boolean {
    return this.rateLimiter.allow(playerId);
  }

  private nextSequence(session: DrawingSession): number {
    session.sequence += 1;
    return session.sequence;
  }

  private cancelActiveStroke(
    roomId: string,
    session: DrawingSession,
    reason: DrawingStrokeCancelEvent["reason"],
  ): void {
    const strokeId = session.activeStrokeId;
    if (!strokeId) return;
    const active = session.activeStrokes.get(strokeId);
    if (!active) {
      session.activeStrokeId = null;
      return;
    }

    session.activeStrokes.delete(strokeId);
    session.activeStrokeId = null;
    session.strokes = session.strokes.filter((stroke) => stroke.id !== strokeId);
    if (session.operations.length >= this.limits.maxOperationsPerTurn) return;

    const sequence = this.nextSequence(session);
    session.operations.push({
      sequence,
      type: "stroke:cancel",
      strokeId,
      reason,
    });
    const event: DrawingStrokeCancelEvent = {
      gameId: session.gameId,
      stateVersion: session.stateVersion,
      sequence,
      strokeId,
      reason,
    };
    this.io.to(roomChannel(roomId)).emit("drawing:stroke:cancel", event);
  }

  private toSnapshot(session: DrawingSession): DrawingHistorySnapshot {
    return {
      gameId: session.gameId,
      stateVersion: session.stateVersion,
      turnNumber: session.turnNumber,
      sequence: session.sequence,
      activeStrokeId: session.activeStrokeId,
      strokes: replayDrawingOperations(session.operations),
      operations: session.operations.map(cloneOperation),
    };
  }

  private emitToOtherPlayers(
    roomId: string,
    actorPlayerId: string,
    event:
      | "drawing:stroke"
      | "drawing:stroke:points"
      | "drawing:stroke:end"
      | "drawing:undo"
      | "drawing:clear",
    payload:
      | DrawingStrokeEvent
      | DrawingStrokePointsEvent
      | DrawingStrokeEndEvent
      | DrawingUndoEvent
      | DrawingClearEvent,
  ): void {
    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    if (!room) return;
    for (const player of room.players) {
      if (player.playerId === actorPlayerId || player.connectionStatus !== "connected") continue;
      const socketId = this.rooms.getSocketIdForPlayer(roomId, player.playerId);
      if (socketId) this.io.to(socketId).emit(event, payload as never);
    }
  }
}
