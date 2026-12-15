import { randomUUID } from "node:crypto";
import type { Server } from "socket.io";
import type {
  ClientToServerEvents,
  GameActionResult,
  GameErrorCode,
  GameSnapshot,
  ServerToClientEvents,
} from "@skribbly/contracts";
import {
  DEFAULT_DRAWER_RECONNECT_GRACE_MS,
  DEFAULT_ROUND_RESULTS_MS,
  DEFAULT_WORD_SELECTION_MS,
  GameClock,
  WordManager,
  assignFirstDrawer,
  assignNextDrawer,
  chooseSecretWord,
  createGameSession,
  createWaitingGameState,
  enterWordSelection,
  finishDrawing,
  finishGame,
  removePlayerFromTurnOrder,
  toPublicGameSnapshot,
  type GameScheduler,
  type GameSession,
  type ScheduledTask,
} from "@skribbly/game-engine";
import type { RoomManager } from "../rooms/RoomManager.js";

type GameServer = Server<ClientToServerEvents, ServerToClientEvents>;

export interface GameSessionManagerOptions {
  now?: () => number;
  scheduler?: GameScheduler;
  wordSelectionMs?: number;
  roundResultsMs?: number;
  drawerReconnectGraceMs?: number;
  wordManager?: WordManager;
  random?: () => number;
  drawingDurationOverrideMs?: number;
  onStateChanged?: (roomId: string, snapshot: GameSnapshot) => void;
}

interface ActiveGame {
  session: GameSession;
  clock: GameClock;
}

function failure(code: GameErrorCode, message: string): GameActionResult {
  return { ok: false, error: { code, message } };
}

function roomChannel(roomId: string): string {
  return "room:" + roomId;
}

export class GameSessionManager {
  private readonly games = new Map<string, ActiveGame>();
  private readonly drawerGraceTimers = new Map<string, ScheduledTask>();
  private readonly now: () => number;
  private readonly scheduler: GameScheduler;
  private readonly wordSelectionMs: number;
  private readonly roundResultsMs: number;
  private readonly drawerReconnectGraceMs: number;
  private readonly words: WordManager;
  private readonly random: () => number;
  private readonly drawingDurationOverrideMs: number | undefined;
  private readonly onStateChanged: ((roomId: string, snapshot: GameSnapshot) => void) | undefined;

  constructor(
    private readonly io: GameServer,
    private readonly rooms: RoomManager,
    options: GameSessionManagerOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.scheduler = options.scheduler ?? {
      schedule: (callback, delayMs) => {
        const timer = setTimeout(callback, Math.max(0, delayMs));
        return { cancel: () => clearTimeout(timer) };
      },
    };
    this.wordSelectionMs = options.wordSelectionMs ?? DEFAULT_WORD_SELECTION_MS;
    this.roundResultsMs = options.roundResultsMs ?? DEFAULT_ROUND_RESULTS_MS;
    this.drawerReconnectGraceMs = options.drawerReconnectGraceMs ?? DEFAULT_DRAWER_RECONNECT_GRACE_MS;
    this.words = options.wordManager ?? new WordManager();
    this.random = options.random ?? Math.random;
    this.drawingDurationOverrideMs = options.drawingDurationOverrideMs;
    this.onStateChanged = options.onStateChanged;
  }

  startGame(socketId: string): GameActionResult {
    const room = this.rooms.getRoomSnapshotBySocket(socketId);
    const playerId = this.rooms.getPlayerIdBySocket(socketId);
    if (!room || !playerId) {
      return failure("GAME_NOT_IN_ROOM", "Join a room before starting a game.");
    }
    if (room.ownerPlayerId !== playerId) {
      return failure("GAME_NOT_HOST", "Only the room host can start the game.");
    }
    if (this.games.has(room.roomId) || this.rooms.isGameActive(room.roomId)) {
      return failure("GAME_ALREADY_ACTIVE", "A game has already started in this room.");
    }

    const connectedPlayers = room.players.filter((player) => player.connectionStatus === "connected");
    if (connectedPlayers.length < 2) {
      return failure("GAME_NOT_ENOUGH_PLAYERS", "At least two connected players are required.");
    }
    if (connectedPlayers.some((player) => !player.ready)) {
      return failure("GAME_NOT_READY", "Every connected player must be ready before the host can start.");
    }

    if (!this.rooms.setGameActive(room.roomId, true)) {
      return failure("GAME_NOT_IN_ROOM", "This room is no longer available.");
    }

    try {
      const state = createWaitingGameState({
        gameId: randomUUID(),
        roomId: room.roomId,
        playerIds: connectedPlayers.map((player) => player.playerId),
        totalRounds: room.settings.rounds,
        gameMode: room.settings.gameMode,
      });
      const firstState = assignFirstDrawer(
        state,
        connectedPlayers.map((player) => player.playerId),
        this.now(),
        this.wordSelectionMs,
      );
      const initial = createGameSession(
        firstState,
        this.wordSelectionMs,
        this.drawingDurationOverrideMs ?? room.settings.drawingTime * 1_000,
        this.roundResultsMs,
      );
      const candidates = this.words.getCandidatesForSettings(room.settings);
      if (candidates.length === 0) {
        this.rooms.setGameActive(room.roomId, false);
        return failure("INTERNAL_ERROR", "No drawing words are available for these room settings.");
      }

      const session = enterWordSelection(initial, firstState, candidates);
      const active: ActiveGame = { session, clock: new GameClock(this.scheduler) };
      this.games.set(room.roomId, active);
      this.schedulePhaseDeadline(room.roomId, active);
      this.broadcastState(room.roomId, active, "started");
      this.sendWordOptions(room.roomId, active);
      return { ok: true, snapshot: this.snapshot(active.session) };
    } catch (error) {
      this.rooms.setGameActive(room.roomId, false);
      const message = error instanceof Error ? error.message : "The game could not be started.";
      return failure("INTERNAL_ERROR", message);
    }
  }

  chooseWord(
    socketId: string,
    payload: { gameId: string; word: string; expectedStateVersion: number },
  ): GameActionResult {
    const roomId = this.rooms.getRoomIdBySocket(socketId);
    const playerId = this.rooms.getPlayerIdBySocket(socketId);
    if (!roomId || !playerId) return failure("GAME_NOT_IN_ROOM", "Join the room before choosing a word.");

    const active = this.games.get(roomId);
    if (!active || active.session.state.gameId !== payload.gameId) {
      return failure("GAME_NOT_FOUND", "This game session is no longer active.");
    }
    const state = active.session.state;
    if (state.stateVersion !== payload.expectedStateVersion) {
      return failure("STALE_STATE", "The game has moved on. Please use the latest game state.");
    }
    if (state.phase !== "WORD_SELECTION") {
      return failure("INVALID_PHASE", "Word choices are only accepted during word selection.");
    }
    if (state.drawerPlayerId !== playerId) {
      return failure("NOT_DRAWER", "Only the current drawer can choose the word.");
    }
    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    const player = room?.players.find((entry) => entry.playerId === playerId);
    if (!player || player.connectionStatus !== "connected") {
      return failure("PLAYER_DISCONNECTED", "Reconnect before choosing a word.");
    }
    if (!this.words.isCandidate(payload.word, active.session.wordChoices)) {
      return failure("INVALID_WORD", "Choose one of the words assigned to you.");
    }

    try {
      active.clock.cancel();
      active.session = chooseSecretWord(active.session, playerId, payload.word, this.now());
      this.schedulePhaseDeadline(roomId, active);
      this.broadcastState(roomId, active, "phase");
      this.sendPrivateWord(roomId, active);
      return { ok: true, snapshot: this.snapshot(active.session) };
    } catch {
      return failure("INTERNAL_ERROR", "The word could not be selected.");
    }
  }

  requestState(socketId: string, gameId: string): GameActionResult {
    const roomId = this.rooms.getRoomIdBySocket(socketId);
    const playerId = this.rooms.getPlayerIdBySocket(socketId);
    if (!roomId || !playerId) return failure("GAME_NOT_IN_ROOM", "Join the room to view its game.");
    const active = this.games.get(roomId);
    if (!active || active.session.state.gameId !== gameId) {
      return failure("GAME_NOT_FOUND", "This game session is no longer available.");
    }

    const snapshot = this.snapshot(active.session);
    this.io.to(socketId).emit("game:snapshot", snapshot);
    if (active.session.state.drawerPlayerId === playerId) {
      if (active.session.state.phase === "WORD_SELECTION") this.sendWordOptions(roomId, active, socketId);
      if (active.session.state.phase === "DRAWING") this.sendPrivateWord(roomId, active, socketId);
    }
    return { ok: true, snapshot };
  }

  onPlayerDisconnected(roomId: string, playerId: string): void {
    const active = this.games.get(roomId);
    if (!active || active.session.state.phase === "GAME_OVER") return;
    if (active.session.state.drawerPlayerId !== playerId) {
      this.finishIfTooFewConnected(roomId, active);
      return;
    }

    this.clearDrawerGraceTimer(roomId);
    const task = this.scheduler.schedule(() => {
      this.drawerGraceTimers.delete(roomId);
      const room = this.rooms.getRoomSnapshotByRoomId(roomId);
      const player = room?.players.find((entry) => entry.playerId === playerId);
      if (!player || player.connectionStatus !== "connected") {
        this.skipDisconnectedDrawer(roomId, active);
      }
    }, this.drawerReconnectGraceMs);
    this.drawerGraceTimers.set(roomId, task);
  }

  onPlayerReconnected(roomId: string, playerId: string, socketId: string): void {
    const active = this.games.get(roomId);
    if (!active) return;
    if (active.session.state.drawerPlayerId === playerId) {
      this.clearDrawerGraceTimer(roomId);
    }
    const snapshot = this.snapshot(active.session);
    this.io.to(socketId).emit("game:snapshot", snapshot);
    if (active.session.state.phase === "GAME_OVER") return;
    if (active.session.state.drawerPlayerId === playerId) {
      if (active.session.state.phase === "WORD_SELECTION") {
        this.sendWordOptions(roomId, active, socketId);
      } else if (active.session.state.phase === "DRAWING") {
        this.sendPrivateWord(roomId, active, socketId);
      }
    }
  }

  onPlayerRemoved(roomId: string, playerId: string): void {
    const active = this.games.get(roomId);
    if (!active) return;
    if (!this.rooms.getRoomSnapshotByRoomId(roomId)) {
      active.clock.cancel();
      this.clearDrawerGraceTimer(roomId);
      this.games.delete(roomId);
      return;
    }
    if (active.session.state.phase === "GAME_OVER") return;

    const wasDrawer = active.session.state.drawerPlayerId === playerId;
    active.clock.cancel();
    active.session = {
      ...active.session,
      state: removePlayerFromTurnOrder(active.session.state, playerId),
      ...(wasDrawer ? { secretWord: active.session.secretWord } : {}),
    };

    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    const connected = room?.players
      .filter((player) => player.connectionStatus === "connected")
      .map((player) => player.playerId) ?? [];

    if (connected.length < 2) {
      this.finishSession(roomId, active);
      return;
    }

    if (wasDrawer) {
      const now = this.now();
      active.session = {
        ...active.session,
        state: {
          ...active.session.state,
          phase: "ROUND_RESULTS",
          phaseStartedAt: now,
          phaseEndsAt: now + this.roundResultsMs,
          stateVersion: active.session.state.stateVersion + 1,
        },
      };
      this.broadcastState(roomId, active, "round-ended");
      this.schedulePhaseDeadline(roomId, active);
    } else {
      this.broadcastState(roomId, active, "phase");
      this.schedulePhaseDeadline(roomId, active);
    }
  }

  dispose(): void {
    for (const active of this.games.values()) active.clock.cancel();
    for (const task of this.drawerGraceTimers.values()) task.cancel();
    this.drawerGraceTimers.clear();
    this.games.clear();
  }

  getPublicSnapshot(roomId: string): GameSnapshot | null {
    const active = this.games.get(roomId);
    return active ? this.snapshot(active.session) : null;
  }

  private snapshot(session: GameSession): GameSnapshot {
    return toPublicGameSnapshot(session.state, session.secretWord);
  }

  private schedulePhaseDeadline(roomId: string, active: ActiveGame): void {
    const { state } = active.session;
    if (state.phaseEndsAt === null || state.phase === "GAME_OVER") {
      active.clock.cancel();
      return;
    }

    const expectedVersion = state.stateVersion;
    active.clock.scheduleAt(state.phaseEndsAt, this.now, () => {
      const current = this.games.get(roomId);
      if (!current || current !== active || current.session.state.stateVersion !== expectedVersion) return;
      this.handleDeadline(roomId, current);
    });
  }

  private handleDeadline(roomId: string, active: ActiveGame): void {
    const now = this.now();
    switch (active.session.state.phase) {
      case "WORD_SELECTION": {
        const choices = active.session.wordChoices;
        if (choices.length === 0) {
          this.skipDisconnectedDrawer(roomId, active);
          return;
        }
        const selected = choices[Math.floor(this.random() * choices.length)] ?? choices[0]!;
        const drawer = active.session.state.drawerPlayerId;
        if (!drawer) {
          this.skipDisconnectedDrawer(roomId, active);
          return;
        }
        active.session = chooseSecretWord(active.session, drawer, selected, now);
        this.schedulePhaseDeadline(roomId, active);
        this.broadcastState(roomId, active, "phase");
        this.sendPrivateWord(roomId, active);
        break;
      }
      case "DRAWING":
        active.clock.cancel();
        active.session = finishDrawing(active.session, now);
        this.broadcastState(roomId, active, "round-ended");
        this.schedulePhaseDeadline(roomId, active);
        break;
      case "ROUND_RESULTS":
        this.advanceToNextDrawer(roomId, active);
        break;
      default:
        active.clock.cancel();
    }
  }

  private advanceToNextDrawer(roomId: string, active: ActiveGame): void {
    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    const eligible = room?.players
      .filter((player) => player.connectionStatus === "connected")
      .map((player) => player.playerId) ?? [];

    if (eligible.length < 2) {
      this.finishSession(roomId, active);
      return;
    }

    try {
      const nextState = assignNextDrawer(
        active.session.state,
        eligible,
        this.now(),
        this.wordSelectionMs,
      );
      if (nextState.phase === "GAME_OVER") {
        active.session = { ...active.session, state: nextState, wordChoices: [] };
        this.finishSession(roomId, active, false);
        return;
      }

      if (!room) {
        this.finishSession(roomId, active);
        return;
      }
      const choices = this.words.getCandidatesForSettings(room.settings);
      if (choices.length === 0) {
        this.finishSession(roomId, active);
        return;
      }
      active.session = enterWordSelection(active.session, nextState, choices);
      this.schedulePhaseDeadline(roomId, active);
      this.broadcastState(roomId, active, "round-started");
      this.sendWordOptions(roomId, active);
    } catch {
      this.finishSession(roomId, active);
    }
  }

  private skipDisconnectedDrawer(roomId: string, active: ActiveGame): void {
    if (active.session.state.phase === "GAME_OVER") return;
    active.clock.cancel();
    active.session = {
      ...active.session,
      state: {
        ...active.session.state,
        phase: "ROUND_RESULTS",
        phaseStartedAt: this.now(),
        phaseEndsAt: this.now(),
        stateVersion: active.session.state.stateVersion + 1,
      },
      wordChoices: [],
      secretWord: active.session.state.phase === "DRAWING" ? active.session.secretWord : null,
    };
    this.broadcastState(roomId, active, "round-ended");
    this.schedulePhaseDeadline(roomId, active);
  }

  private finishIfTooFewConnected(roomId: string, active: ActiveGame): void {
    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    const connectedCount = room?.players.filter((player) => player.connectionStatus === "connected").length ?? 0;
    if (connectedCount < 2) this.finishSession(roomId, active);
  }

  private finishSession(roomId: string, active: ActiveGame, stampNow = true): void {
    active.clock.cancel();
    this.clearDrawerGraceTimer(roomId);
    if (stampNow) {
      active.session = {
        ...active.session,
        state: finishGame(active.session.state, this.now()),
        wordChoices: [],
      };
    }
    const snapshot = this.snapshot(active.session);
    this.io.to(roomChannel(roomId)).emit("game:snapshot", snapshot);
    this.io.to(roomChannel(roomId)).emit("game:finished", snapshot);
    this.emitPhaseAndTurn(roomId, active.session);
    this.onStateChanged?.(roomId, snapshot);
  }

  private broadcastState(
    roomId: string,
    active: ActiveGame,
    event: "started" | "phase" | "round-started" | "round-ended",
  ): void {
    const snapshot = this.snapshot(active.session);
    const channel = roomChannel(roomId);
    this.io.to(channel).emit("game:snapshot", snapshot);
    this.emitPhaseAndTurn(roomId, active.session);

    if (event === "started" || event === "round-started") {
      this.io.to(channel).emit("game:round:started", snapshot);
    } else if (event === "round-ended") {
      this.io.to(channel).emit("game:round:ended", snapshot);
    }
    this.onStateChanged?.(roomId, snapshot);
  }

  private emitPhaseAndTurn(roomId: string, session: GameSession): void {
    const { state } = session;
    const channel = roomChannel(roomId);
    this.io.to(channel).emit("game:phase", {
      gameId: state.gameId,
      phase: state.phase,
      stateVersion: state.stateVersion,
      phaseStartedAt: state.phaseStartedAt,
      phaseEndsAt: state.phaseEndsAt,
    });
    this.io.to(channel).emit("game:turn", {
      gameId: state.gameId,
      roundNumber: state.roundNumber,
      totalRounds: state.totalRounds,
      turnNumber: state.turnNumber,
      drawerPlayerId: state.drawerPlayerId,
      stateVersion: state.stateVersion,
    });
    this.io.to(channel).emit("game:timer:update", {
      gameId: state.gameId,
      phase: state.phase,
      stateVersion: state.stateVersion,
      serverTime: this.now(),
      deadline: state.phaseEndsAt,
    });
  }

  private sendWordOptions(roomId: string, active: ActiveGame, targetSocketId?: string): void {
    const drawerPlayerId = active.session.state.drawerPlayerId;
    const socketId = targetSocketId ?? (
      drawerPlayerId ? this.rooms.getSocketIdForPlayer(roomId, drawerPlayerId) : null
    );
    const deadline = active.session.state.phaseEndsAt;
    if (!socketId || deadline === null || active.session.state.phase !== "WORD_SELECTION") return;

    this.io.to(socketId).emit("game:word:options", {
      gameId: active.session.state.gameId,
      stateVersion: active.session.state.stateVersion,
      choices: [...active.session.wordChoices],
      deadline,
    });
  }

  private sendPrivateWord(roomId: string, active: ActiveGame, targetSocketId?: string): void {
    const drawerPlayerId = active.session.state.drawerPlayerId;
    const socketId = targetSocketId ?? (
      drawerPlayerId ? this.rooms.getSocketIdForPlayer(roomId, drawerPlayerId) : null
    );
    if (!socketId || !active.session.secretWord || active.session.state.phase !== "DRAWING") return;

    this.io.to(socketId).emit("game:word:private", {
      gameId: active.session.state.gameId,
      stateVersion: active.session.state.stateVersion,
      word: active.session.secretWord,
      deadline: active.session.state.phaseEndsAt,
    });
  }

  private clearDrawerGraceTimer(roomId: string): void {
    this.drawerGraceTimers.get(roomId)?.cancel();
    this.drawerGraceTimers.delete(roomId);
  }
}
