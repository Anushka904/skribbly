import { randomUUID } from "node:crypto";
import type { Server } from "socket.io";
import type {
  ClientToServerEvents,
  GameActionResult,
  GameChatActionResult,
  GameChatMessage,
  GameChatSendRequest,
  GameFinalStanding,
  GameResetActionResult,
  GameResetRequest,
  GameRoundSummaryEvent,
  GameErrorCode,
  GameSnapshot,
  RoomSnapshot,
  ServerToClientEvents,
} from "@skribbly/contracts";
import {
  DEFAULT_DRAWER_RECONNECT_GRACE_MS,
  DEFAULT_ROUND_RESULTS_MS,
  DEFAULT_WORD_SELECTION_MS,
  GameClock,
  WordManager,
  applyScoreAwards,
  calculateGuessPoints,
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
import { GameChatManager } from "./GameChatManager.js";
import { containsWholeAnswer, hintablePositions, isCloseGuess, maskSecretWord, normalizeGuess } from "./guessing.js";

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

interface MatchParticipant {
  playerId: string;
  nickname: string;
  avatarId: string;
  joinedAt: number;
  participationStatus: "active" | "disconnected" | "left";
}

interface ActiveGame {
  session: GameSession;
  clock: GameClock;
  chat: GameChatManager;
  hintTasks: ScheduledTask[];
  revealedPositions: Set<number>;
  turnScoreDeltas: Record<string, number>;
  roundSummary: GameRoundSummaryEvent | null;
  participants: Map<string, MatchParticipant>;
  finalStandings: GameFinalStanding[] | null;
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
      const active = this.createActiveGame(room, connectedPlayers);
      if (!active) {
        this.rooms.setGameActive(room.roomId, false);
        return failure("INTERNAL_ERROR", "No drawing words are available for these room settings.");
      }
      this.games.set(room.roomId, active);
      this.schedulePhaseDeadline(room.roomId, active);
      this.broadcastState(room.roomId, active, "started");
      this.sendWordOptions(room.roomId, active);
      return { ok: true, snapshot: this.snapshot(active.session, active.revealedPositions, active.finalStandings) };
    } catch (error) {
      this.rooms.setGameActive(room.roomId, false);
      const message = error instanceof Error ? error.message : "The game could not be started.";
      return failure("INTERNAL_ERROR", message);
    }
  }

  private createActiveGame(
    room: RoomSnapshot,
    players: readonly RoomSnapshot["players"][number][],
  ): ActiveGame | null {
    if (players.length < 2) return null;
    const playerIds = players.map((player) => player.playerId);
    const state = createWaitingGameState({
      gameId: randomUUID(),
      roomId: room.roomId,
      playerIds,
      totalRounds: room.settings.rounds,
      gameMode: room.settings.gameMode,
    });
    const firstState = assignFirstDrawer(state, playerIds, this.now(), this.wordSelectionMs);
    const initial = createGameSession(
      firstState,
      this.wordSelectionMs,
      this.drawingDurationOverrideMs ?? room.settings.drawingTime * 1_000,
      this.roundResultsMs,
    );
    const candidates = this.words.getCandidatesForSettings(room.settings);
    if (candidates.length === 0) return null;

    return {
      session: enterWordSelection(initial, firstState, candidates),
      clock: new GameClock(this.scheduler),
      chat: new GameChatManager(this.now),
      hintTasks: [],
      revealedPositions: new Set<number>(),
      turnScoreDeltas: {},
      roundSummary: null,
      participants: new Map(players.map((player) => [player.playerId, {
        playerId: player.playerId,
        nickname: player.nickname,
        avatarId: player.avatarId,
        joinedAt: player.joinedAt,
        participationStatus: player.connectionStatus === "connected" ? "active" : "disconnected",
      }])),
      finalStandings: null,
    };
  }

  private disposeActiveGame(roomId: string, active: ActiveGame): void {
    active.clock.cancel();
    this.cancelHintTasks(active);
    active.chat.clear();
    this.clearDrawerGraceTimer(roomId);
  }

  private freezeFinalStandings(active: ActiveGame): GameFinalStanding[] {
    const scores = active.session.state.scores;
    const ordered = [...active.participants.values()]
      .filter((participant) => {
        const score = scores[participant.playerId];
        return Object.hasOwn(scores, participant.playerId)
          && typeof score === "number"
          && Number.isSafeInteger(score)
          && score >= 0;
      })
      .sort((left, right) =>
        scores[right.playerId]! - scores[left.playerId]!
        || left.joinedAt - right.joinedAt
        || left.playerId.localeCompare(right.playerId),
      );
    let rank = 0;
    let previousScore: number | null = null;
    return ordered.map((participant, index) => {
      const score = scores[participant.playerId]!;
      if (score !== previousScore) rank = index + 1;
      previousScore = score;
      return {
        ...participant,
        score,
        rank,
        placement: index + 1,
      };
    });
  }

  resetGame(socketId: string, payload: GameResetRequest): GameResetActionResult {
    const room = this.rooms.getRoomSnapshotBySocket(socketId);
    const playerId = this.rooms.getPlayerIdBySocket(socketId);
    if (!room || !playerId) {
      return { ok: false, error: { code: "GAME_NOT_IN_ROOM", message: "Join a room before resetting its game." } };
    }
    if (room.ownerPlayerId !== playerId) {
      return { ok: false, error: { code: "GAME_NOT_HOST", message: "Only the room host can restart or reset the game." } };
    }
    const active = this.games.get(room.roomId);
    if (!active || active.session.state.gameId !== payload.gameId) {
      return { ok: false, error: { code: "GAME_NOT_FOUND", message: "That finished game is no longer the active room game." } };
    }
    if (active.session.state.phase !== "GAME_OVER") {
      return { ok: false, error: { code: "GAME_NOT_FINISHED", message: "The game can only be reset after the match is complete." } };
    }

    const connectedPlayers = room.players.filter((entry) => entry.connectionStatus === "connected");
    if (payload.mode === "rematch" && connectedPlayers.length < 2) {
      return { ok: false, error: { code: "GAME_NOT_ENOUGH_PLAYERS", message: "At least two connected players are required for a rematch." } };
    }

    // Validate the full rematch before mutating readiness or disposing the finished session.
    const nextActive = payload.mode === "rematch"
      ? this.createActiveGame(room, connectedPlayers)
      : null;
    if (payload.mode === "rematch" && !nextActive) {
      return { ok: false, error: { code: "INTERNAL_ERROR", message: "The rematch could not be initialized with the current room settings." } };
    }

    const resetRoom = this.rooms.resetReady(room.roomId);
    if (!resetRoom) {
      return { ok: false, error: { code: "GAME_NOT_IN_ROOM", message: "This room is no longer available." } };
    }

    this.disposeActiveGame(room.roomId, active);
    this.games.delete(room.roomId);

    if (payload.mode === "lobby") {
      this.rooms.setGameActive(room.roomId, false);
      const lobbyRoom = this.rooms.getRoomSnapshotByRoomId(room.roomId) ?? resetRoom;
      return { ok: true, mode: "lobby", room: lobbyRoom, snapshot: null };
    }

    this.rooms.setGameActive(room.roomId, true);
    const activeRoom = this.rooms.getRoomSnapshotByRoomId(room.roomId) ?? resetRoom;
    this.games.set(room.roomId, nextActive!);
    this.schedulePhaseDeadline(room.roomId, nextActive!);
    this.broadcastState(room.roomId, nextActive!, "started");
    this.sendWordOptions(room.roomId, nextActive!);
    return {
      ok: true,
      mode: "rematch",
      room: activeRoom,
      snapshot: this.snapshot(nextActive!.session, nextActive!.revealedPositions, nextActive!.finalStandings),
    };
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
      this.scheduleHints(roomId, active);
      return { ok: true, snapshot: this.snapshot(active.session, active.revealedPositions, active.finalStandings) };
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

    const snapshot = this.snapshot(active.session, active.revealedPositions, active.finalStandings);
    this.io.to(socketId).emit("game:snapshot", snapshot);
    if (active.session.state.drawerPlayerId === playerId) {
      if (active.session.state.phase === "WORD_SELECTION") this.sendWordOptions(roomId, active, socketId);
      if (active.session.state.phase === "DRAWING") this.sendPrivateWord(roomId, active, socketId);
    }
    if (
      (active.session.state.phase === "ROUND_RESULTS" || active.session.state.phase === "GAME_OVER")
      && active.roundSummary
    ) {
      this.io.to(socketId).emit("game:round:summary", active.roundSummary);
    }
    return { ok: true, snapshot };
  }

  submitChat(socketId: string, payload: GameChatSendRequest): GameChatActionResult {
    const roomId = this.rooms.getRoomIdBySocket(socketId);
    const playerId = this.rooms.getPlayerIdBySocket(socketId);
    if (!roomId || !playerId) {
      return { ok: false, error: { code: "GAME_NOT_IN_ROOM", message: "Join the game room before chatting." } };
    }
    const active = this.games.get(roomId);
    if (!active || active.session.state.gameId !== payload.gameId) {
      return { ok: false, error: { code: "GAME_NOT_FOUND", message: "This game is no longer active." } };
    }
    const state = active.session.state;
    if (state.phase === "GAME_OVER") {
      return { ok: false, error: { code: "GAME_NOT_ACTIVE", message: "This game has finished." } };
    }
    if (state.stateVersion !== payload.stateVersion) {
      return { ok: false, error: { code: "GAME_STALE_STATE", message: "The game has moved on. Please retry." } };
    }
    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    const player = room?.players.find((entry) => entry.playerId === playerId);
    if (!room || !player || player.connectionStatus !== "connected") {
      return { ok: false, error: { code: "GAME_NOT_IN_ROOM", message: "Your room connection is no longer active." } };
    }
    if (state.phase === "DRAWING" && state.drawerPlayerId === playerId) {
      return {
        ok: false,
        error: {
          code: "GAME_CHAT_DRAWER_RESTRICTED",
          message: "The active drawer cannot send chat messages or guesses during their drawing turn.",
        },
      };
    }

    const messageText = Array.from(payload.message)
      .filter((character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return !(
          codePoint <= 8
          || codePoint === 11
          || codePoint === 12
          || (codePoint >= 14 && codePoint <= 31)
          || codePoint === 127
        );
      })
      .join("")
      .trim()
      .replace(/\s+/gu, " ");
    if (!messageText || Array.from(messageText).length > 200) {
      return { ok: false, error: { code: "GAME_CHAT_INVALID", message: "Messages must contain 1–200 characters." } };
    }
    const now = this.now();
    if (state.phase === "DRAWING" && state.phaseEndsAt !== null && now >= state.phaseEndsAt) {
      this.endDrawing(roomId, active, "time_expired");
      return { ok: true, kind: "ignored" };
    }
    if (!active.chat.allowMessage(playerId, now)) {
      return { ok: false, error: { code: "GAME_CHAT_RATE_LIMITED", message: "You're sending messages too quickly. Try again in a moment." } };
    }

    if (state.phase === "DRAWING" && active.session.secretWord) {
      const normalized = normalizeGuess(messageText, room.settings.language);
      const normalizedSecret = normalizeGuess(active.session.secretWord, room.settings.language);
      const isDrawer = state.drawerPlayerId === playerId;
      const alreadyGuessed = state.guessedPlayerIds.includes(playerId);

      if (normalized === normalizedSecret && (isDrawer || alreadyGuessed)) {
        this.io.to(socketId).emit("game:guess:close", {
          gameId: state.gameId,
          stateVersion: state.stateVersion,
          message: isDrawer ? "You're drawing this turn—keep your word secret!" : "You've already guessed this word!",
        });
        return { ok: true, kind: "ignored" };
      }

      if (normalized === normalizedSecret && !isDrawer && !alreadyGuessed) {
        if (state.phaseEndsAt === null || now >= state.phaseEndsAt) {
          this.endDrawing(roomId, active, "time_expired");
          return { ok: true, kind: "ignored" };
        }
        const drawerPlayerId = state.drawerPlayerId;
        if (!drawerPlayerId) return { ok: false, error: { code: "GAME_NOT_ACTIVE", message: "There is no active drawer." } };
        const points = calculateGuessPoints(state.phaseEndsAt - now, active.session.drawingDurationMs);
        const drawerPoints = 100;
        active.session = {
          ...active.session,
          state: applyScoreAwards(active.session.state, [
            { playerId, points, reason: "correct_guess" },
            { playerId: drawerPlayerId, points: drawerPoints, reason: "drawer_reward" },
          ], playerId),
        };
        active.turnScoreDeltas[playerId] = (active.turnScoreDeltas[playerId] ?? 0) + points;
        active.turnScoreDeltas[drawerPlayerId] = (active.turnScoreDeltas[drawerPlayerId] ?? 0) + drawerPoints;

        const correctMessage: GameChatMessage = {
          messageId: randomUUID(),
          gameId: state.gameId,
          playerId,
          nickname: player.nickname,
          avatarId: player.avatarId,
          kind: "correct_guess",
          text: player.nickname + " guessed the word!",
          createdAt: now,
          points,
        };
        active.chat.append(correctMessage);
        this.io.to(roomChannel(roomId)).emit("game:chat:message", correctMessage);

        this.broadcastState(roomId, active, "phase");
        const guessedCount = active.session.state.guessedPlayerIds.length;
        const eligibleGuessers = room.players.filter((entry) =>
          entry.connectionStatus === "connected" && entry.playerId !== drawerPlayerId,
        );
        this.io.to(roomChannel(roomId)).emit("game:guess:correct", {
          gameId: state.gameId,
          stateVersion: state.stateVersion,
          playerId,
          nickname: player.nickname,
          points,
          drawerPlayerId,
          drawerPoints,
          guessedCount,
          eligibleGuesserCount: eligibleGuessers.length,
          scores: { ...active.session.state.scores },
        });
        this.emitLeaderboard(roomId, active);

        if (eligibleGuessers.length > 0 && eligibleGuessers.every((entry) =>
          active.session.state.guessedPlayerIds.includes(entry.playerId),
        )) {
          this.endDrawing(roomId, active, "everyone_guessed");
        }
        return { ok: true, kind: "correct", message: correctMessage, points };
      }

      if (containsWholeAnswer(normalized, normalizedSecret)) {
        this.io.to(socketId).emit("game:guess:close", {
          gameId: state.gameId,
          stateVersion: state.stateVersion,
          message: isDrawer
            ? "Keep your secret word out of chat—let your drawing do the talking."
            : "Send only your guess, not a sentence that contains the answer.",
        });
        return { ok: true, kind: "ignored" };
      }

      if (!isDrawer && !alreadyGuessed && isCloseGuess(normalized, normalizedSecret)) {
        this.io.to(socketId).emit("game:guess:close", {
          gameId: state.gameId,
          stateVersion: state.stateVersion,
          message: "You're very close!",
        });
        return { ok: true, kind: "close" };
      }
    }

    const message: GameChatMessage = {
      messageId: randomUUID(),
      gameId: state.gameId,
      playerId,
      nickname: player.nickname,
      avatarId: player.avatarId,
      kind: "chat",
      text: messageText,
      createdAt: now,
    };
    active.chat.append(message);
    this.io.to(roomChannel(roomId)).emit("game:chat:message", message);
    return { ok: true, kind: "chat", message };
  }

  requestChatHistory(socketId: string, gameId: string): GameChatActionResult {
    const roomId = this.rooms.getRoomIdBySocket(socketId);
    const playerId = this.rooms.getPlayerIdBySocket(socketId);
    if (!roomId || !playerId) {
      return { ok: false, error: { code: "GAME_NOT_IN_ROOM", message: "Join the game room first." } };
    }
    const active = this.games.get(roomId);
    if (!active || active.session.state.gameId !== gameId) {
      return { ok: false, error: { code: "GAME_NOT_FOUND", message: "This game is no longer active." } };
    }
    const messages = active.chat.getHistory();
    this.io.to(socketId).emit("game:chat:history", { gameId, messages });
    return { ok: true, kind: "history", messages };
  }

  private endDrawing(
    roomId: string,
    active: ActiveGame,
    reason: "time_expired" | "everyone_guessed" | "drawer_disconnected" | "player_removed" | "skipped",
  ): void {
    if (active.session.state.phase !== "DRAWING") return;
    const drawerPlayerId = active.session.state.drawerPlayerId;
    const correctWord = active.session.secretWord;
    active.clock.cancel();
    this.cancelHintTasks(active);
    active.session = finishDrawing(active.session, this.now());
    this.broadcastState(roomId, active, "round-ended");
    this.emitRoundSummary(roomId, active, drawerPlayerId, correctWord, reason);
    this.emitLeaderboard(roomId, active);
    this.schedulePhaseDeadline(roomId, active);
  }

  private emitRoundSummary(
    roomId: string,
    active: ActiveGame,
    drawerPlayerId: string | null,
    correctWord: string | null,
    completionReason: "time_expired" | "everyone_guessed" | "drawer_disconnected" | "player_removed" | "skipped",
  ): void {
    const payload: GameRoundSummaryEvent = {
      gameId: active.session.state.gameId,
      stateVersion: active.session.state.stateVersion,
      roundNumber: active.session.state.roundNumber,
      turnNumber: active.session.state.turnNumber,
      drawerPlayerId,
      correctWord,
      completionReason,
      guessedPlayerIds: [...active.session.state.guessedPlayerIds],
      scoreDeltas: { ...active.turnScoreDeltas },
      scores: { ...active.session.state.scores },
    };
    active.roundSummary = payload;
    this.io.to(roomChannel(roomId)).emit("game:round:summary", payload);
  }

  private cancelHintTasks(active: ActiveGame): void {
    for (const task of active.hintTasks) task.cancel();
    active.hintTasks = [];
  }

  private scheduleHints(roomId: string, active: ActiveGame): void {
    this.cancelHintTasks(active);
    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    const count = Math.max(0, Math.min(5, room?.settings.hints ?? 0));
    if (
      count === 0
      || active.session.state.phase !== "DRAWING"
      || active.session.state.turnMode !== "normal"
      || !active.session.secretWord
      || active.session.state.phaseStartedAt === null
    ) return;

    const gameId = active.session.state.gameId;
    const roundNumber = active.session.state.roundNumber;
    const turnNumber = active.session.state.turnNumber;
    const drawerPlayerId = active.session.state.drawerPlayerId;
    const duration = active.session.drawingDurationMs;
    for (let index = 0; index < count; index += 1) {
      const delay = Math.floor(duration * (index + 1) / (count + 1));
      const task = this.scheduler.schedule(() => {
        const current = this.games.get(roomId);
        if (
          current !== active
          || current.session.state.phase !== "DRAWING"
          || current.session.state.gameId !== gameId
          || current.session.state.roundNumber !== roundNumber
          || current.session.state.turnNumber !== turnNumber
          || current.session.state.drawerPlayerId !== drawerPlayerId
          || current.session.state.phaseEndsAt === null
          || this.now() >= current.session.state.phaseEndsAt
          || !current.session.secretWord
        ) return;

        const available = hintablePositions(current.session.secretWord)
          .filter((position) => !current.revealedPositions.has(position));
        if (available.length === 0) return;
        const selected = available[Math.min(available.length - 1, Math.floor(this.random() * available.length))]!;
        current.revealedPositions.add(selected);
        const maskedWord = maskSecretWord(current.session.secretWord, current.revealedPositions);
        const snapshot = this.snapshot(current.session, current.revealedPositions);
        this.io.to(roomChannel(roomId)).emit("game:snapshot", snapshot);
        this.io.to(roomChannel(roomId)).emit("game:hint:revealed", {
          gameId: current.session.state.gameId,
          stateVersion: current.session.state.stateVersion,
          maskedWord,
          revealedCount: current.revealedPositions.size,
          hintsRemaining: Math.max(0, count - current.revealedPositions.size),
        });
      }, delay);
      active.hintTasks.push(task);
    }
  }

  private emitLeaderboard(roomId: string, active: ActiveGame): void {
    const ordered = [...active.participants.values()].sort((left, right) =>
      (active.session.state.scores[right.playerId] ?? 0) - (active.session.state.scores[left.playerId] ?? 0)
      || left.joinedAt - right.joinedAt
      || left.playerId.localeCompare(right.playerId),
    );
    let rank = 0;
    let priorScore: number | null = null;
    const entries = ordered.map((player, index) => {
      const score = active.session.state.scores[player.playerId] ?? 0;
      if (priorScore !== score) rank = index + 1;
      priorScore = score;
      return {
        playerId: player.playerId,
        nickname: player.nickname,
        avatarId: player.avatarId,
        score,
        rank,
        guessedCorrectly: active.session.state.guessedPlayerIds.includes(player.playerId),
        isDrawer: active.session.state.drawerPlayerId === player.playerId,
      };
    });
    this.io.to(roomChannel(roomId)).emit("game:leaderboard:update", {
      gameId: active.session.state.gameId,
      entries,
    });
  }

  onPlayerDisconnected(roomId: string, playerId: string): void {
    const active = this.games.get(roomId);
    if (!active) return;
    const participant = active.participants.get(playerId);
    if (participant && active.session.state.phase !== "GAME_OVER") {
      participant.participationStatus = "disconnected";
    }
    if (active.session.state.phase === "GAME_OVER") return;
    if (active.session.state.drawerPlayerId !== playerId) {
      if (!this.finishIfAllConnectedGuessersHaveGuessed(roomId, active)) {
        this.finishIfTooFewConnected(roomId, active);
      }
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
    const participant = active.participants.get(playerId);
    if (participant && active.session.state.phase !== "GAME_OVER") {
      participant.participationStatus = "active";
    }
    if (active.session.state.drawerPlayerId === playerId) {
      this.clearDrawerGraceTimer(roomId);
    }
    const snapshot = this.snapshot(active.session, active.revealedPositions, active.finalStandings);
    this.io.to(socketId).emit("game:snapshot", snapshot);
    if (
      (active.session.state.phase === "ROUND_RESULTS" || active.session.state.phase === "GAME_OVER")
      && active.roundSummary
    ) {
      this.io.to(socketId).emit("game:round:summary", active.roundSummary);
    }
    this.emitLeaderboard(roomId, active);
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
      this.cancelHintTasks(active);
      this.clearDrawerGraceTimer(roomId);
      active.chat.clear();
      this.games.delete(roomId);
      return;
    }
    const participant = active.participants.get(playerId);
    if (participant && active.session.state.phase !== "GAME_OVER") {
      participant.participationStatus = "left";
    }
    active.chat.removePlayer(playerId);
    if (active.session.state.phase === "GAME_OVER") return;

    const wasDrawer = active.session.state.drawerPlayerId === playerId;
    const wasDrawing = active.session.state.phase === "DRAWING";
    const previousDrawerId = active.session.state.drawerPlayerId;
    const previousSecretWord = active.session.secretWord;
    active.clock.cancel();
    if (wasDrawer) this.cancelHintTasks(active);
    active.session = {
      ...active.session,
      state: removePlayerFromTurnOrder(active.session.state, playerId),
      ...(wasDrawer ? { secretWord: active.session.secretWord, wordChoices: [] } : {}),
    };

    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    const connected = room?.players
      .filter((player) => player.connectionStatus === "connected")
      .map((player) => player.playerId) ?? [];

    if (connected.length < 2) {
      if (wasDrawer && wasDrawing) {
        const now = this.now();
        active.session = {
          ...active.session,
          state: {
            ...active.session.state,
            phase: "ROUND_RESULTS",
            phaseStartedAt: now,
            phaseEndsAt: now,
            stateVersion: active.session.state.stateVersion + 1,
          },
          wordChoices: [],
        };
        this.broadcastState(roomId, active, "round-ended");
        this.emitRoundSummary(roomId, active, previousDrawerId, previousSecretWord, "player_removed");
      }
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
      if (wasDrawing) this.emitRoundSummary(roomId, active, previousDrawerId, previousSecretWord, "player_removed");
      this.emitLeaderboard(roomId, active);
      this.schedulePhaseDeadline(roomId, active);
    } else {
      if (wasDrawing && this.finishIfAllConnectedGuessersHaveGuessed(roomId, active)) return;
      this.broadcastState(roomId, active, "phase");
      this.emitLeaderboard(roomId, active);
      this.schedulePhaseDeadline(roomId, active);
    }
  }

  dispose(): void {
    for (const active of this.games.values()) {
      active.clock.cancel();
      this.cancelHintTasks(active);
      active.chat.clear();
    }
    for (const task of this.drawerGraceTimers.values()) task.cancel();
    this.drawerGraceTimers.clear();
    this.games.clear();
  }

  getPublicSnapshot(roomId: string): GameSnapshot | null {
    const active = this.games.get(roomId);
    return active ? this.snapshot(active.session, active.revealedPositions, active.finalStandings) : null;
  }

  private snapshot(
    session: GameSession,
    revealedPositions: ReadonlySet<number> = new Set(),
    finalStandings: GameFinalStanding[] | null = null,
  ): GameSnapshot {
    const snapshot = toPublicGameSnapshot(session.state, session.secretWord);
    if (session.state.phase === "DRAWING" && session.secretWord) {
      snapshot.maskedWord = maskSecretWord(session.secretWord, revealedPositions);
    }
    snapshot.finalStandings = finalStandings;
    return snapshot;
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
        this.scheduleHints(roomId, active);
        break;
      }
      case "DRAWING":
        this.endDrawing(roomId, active, "time_expired");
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
      this.cancelHintTasks(active);
      active.revealedPositions.clear();
      active.turnScoreDeltas = {};
      active.roundSummary = null;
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
    if (active.session.state.phase === "DRAWING") {
      this.endDrawing(roomId, active, "drawer_disconnected");
      return;
    }
    this.cancelHintTasks(active);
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
      secretWord: null,
    };
    this.broadcastState(roomId, active, "round-ended");
    this.schedulePhaseDeadline(roomId, active);
  }

  private finishIfAllConnectedGuessersHaveGuessed(roomId: string, active: ActiveGame): boolean {
    const state = active.session.state;
    if (state.phase !== "DRAWING" || !state.drawerPlayerId) return false;
    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    const eligibleGuessers = room?.players.filter((player) =>
      player.connectionStatus === "connected" && player.playerId !== state.drawerPlayerId,
    ) ?? [];
    if (
      eligibleGuessers.length === 0
      || !eligibleGuessers.every((player) => state.guessedPlayerIds.includes(player.playerId))
    ) return false;
    this.endDrawing(roomId, active, "everyone_guessed");
    return true;
  }

  private finishIfTooFewConnected(roomId: string, active: ActiveGame): void {
    const room = this.rooms.getRoomSnapshotByRoomId(roomId);
    const connectedCount = room?.players.filter((player) => player.connectionStatus === "connected").length ?? 0;
    if (connectedCount < 2) this.finishSession(roomId, active);
  }

  private finishSession(roomId: string, active: ActiveGame, stampNow = true): void {
    active.clock.cancel();
    this.cancelHintTasks(active);
    this.clearDrawerGraceTimer(roomId);
    if (active.session.state.phase === "DRAWING") {
      const drawerPlayerId = active.session.state.drawerPlayerId;
      const correctWord = active.session.secretWord;
      active.session = finishDrawing(active.session, this.now());
      this.broadcastState(roomId, active, "round-ended");
      this.emitRoundSummary(roomId, active, drawerPlayerId, correctWord, "player_removed");
    }
    if (stampNow) {
      active.session = {
        ...active.session,
        state: finishGame(active.session.state, this.now()),
        wordChoices: [],
      };
    }
    active.finalStandings ??= this.freezeFinalStandings(active);
    const snapshot = this.snapshot(active.session, active.revealedPositions, active.finalStandings);
    this.io.to(roomChannel(roomId)).emit("game:snapshot", snapshot);
    this.io.to(roomChannel(roomId)).emit("game:finished", snapshot);
    this.emitLeaderboard(roomId, active);
    this.emitPhaseAndTurn(roomId, active.session);
    this.onStateChanged?.(roomId, snapshot);
  }

  private broadcastState(
    roomId: string,
    active: ActiveGame,
    event: "started" | "phase" | "round-started" | "round-ended",
  ): void {
    const snapshot = this.snapshot(active.session, active.revealedPositions, active.finalStandings);
    const channel = roomChannel(roomId);
    this.io.to(channel).emit("game:snapshot", snapshot);
    const { state } = active.session;
    const systemText = event === "started"
      ? "The game has started. Good luck, doodlers!"
      : event === "round-started"
        ? "Round " + state.roundNumber + " — " + (state.drawerPlayerId ? "the next drawer has the pen." : "get ready.")
        : event === "round-ended"
          ? "The turn is complete. The word is revealed in the results."
          : null;
    if (systemText) {
      const message = {
        messageId: randomUUID(),
        gameId: state.gameId,
        playerId: "system",
        nickname: "Skribbly",
        avatarId: "spark",
        kind: "system" as const,
        text: systemText,
        createdAt: this.now(),
      };
      active.chat.append(message);
      this.io.to(channel).emit("game:chat:message", message);
    }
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
