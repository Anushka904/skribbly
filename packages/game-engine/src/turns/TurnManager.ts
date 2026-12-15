import type { GameMode } from "@skribbly/contracts";
import { MINIMUM_GAME_PLAYERS } from "../rules/GameRules.js";
import { resolveTurnMode } from "../rules/GameModePolicy.js";
import type { GameState } from "../state/GameState.js";

export interface CreateGameStateInput {
  gameId: string;
  roomId: string;
  playerIds: string[];
  totalRounds: number;
  gameMode: GameMode;
}

export function createWaitingGameState(input: CreateGameStateInput): GameState {
  const uniquePlayers = [...new Set(input.playerIds)];
  if (uniquePlayers.length < MINIMUM_GAME_PLAYERS) {
    throw new Error("At least two unique players are required to start a game.");
  }
  if (!Number.isInteger(input.totalRounds) || input.totalRounds < 1) {
    throw new Error("The total round count must be a positive integer.");
  }

  const scores = Object.fromEntries(uniquePlayers.map((playerId) => [playerId, 0]));
  return {
    gameId: input.gameId,
    roomId: input.roomId,
    phase: "WAITING",
    roundNumber: 0,
    totalRounds: input.totalRounds,
    turnNumber: 0,
    turnIndex: -1,
    drawerPlayerId: null,
    phaseStartedAt: null,
    phaseEndsAt: null,
    stateVersion: 0,
    playerOrder: [...uniquePlayers],
    basePlayerOrder: [...uniquePlayers],
    scores,
    guessedPlayerIds: [],
    sourceGameMode: input.gameMode,
    turnMode: null,
  };
}

export function assignFirstDrawer(
  state: GameState,
  eligiblePlayerIds: readonly string[],
  now: number,
  selectionDurationMs: number,
): GameState {
  if (state.phase !== "WAITING") throw new Error("A game can only start from WAITING.");
  return assignDrawer(state, eligiblePlayerIds, now, selectionDurationMs, 1);
}

export function assignNextDrawer(
  state: GameState,
  eligiblePlayerIds: readonly string[],
  now: number,
  selectionDurationMs: number,
): GameState {
  if (state.phase !== "ROUND_RESULTS") {
    throw new Error("The next turn can only be assigned after round results.");
  }

  const eligible = new Set(eligiblePlayerIds);
  for (let index = state.turnIndex + 1; index < state.playerOrder.length; index += 1) {
    const candidate = state.playerOrder[index]!;
    if (eligible.has(candidate)) {
      return assignExistingRoundDrawer(state, index, now, selectionDurationMs);
    }
  }

  if (state.roundNumber >= state.totalRounds) {
    return finishGame(state, now);
  }

  const nextRound = state.roundNumber + 1;
  const baseOrder = state.basePlayerOrder.filter((playerId) => eligible.has(playerId));
  if (baseOrder.length < MINIMUM_GAME_PLAYERS) {
    return finishGame(state, now);
  }

  const offset = (nextRound - 1) % baseOrder.length;
  const rotated = [...baseOrder.slice(offset), ...baseOrder.slice(0, offset)];
  return assignRoundDrawer(state, rotated, 0, nextRound, now, selectionDurationMs);
}

function assignDrawer(
  state: GameState,
  eligiblePlayerIds: readonly string[],
  now: number,
  selectionDurationMs: number,
  roundNumber: number,
): GameState {
  const eligible = new Set(eligiblePlayerIds);
  const initialOrder = state.basePlayerOrder.filter((playerId) => eligible.has(playerId));
  if (initialOrder.length < MINIMUM_GAME_PLAYERS) {
    throw new Error("At least two connected players are required to start a game.");
  }
  return assignRoundDrawer(state, initialOrder, 0, roundNumber, now, selectionDurationMs);
}

function assignRoundDrawer(
  state: GameState,
  order: string[],
  index: number,
  roundNumber: number,
  now: number,
  selectionDurationMs: number,
): GameState {
  const drawerPlayerId = order[index];
  if (!drawerPlayerId) throw new Error("No eligible drawer is available.");

  const turnNumber = index + 1;
  return {
    ...state,
    phase: "WORD_SELECTION",
    roundNumber,
    turnNumber,
    turnIndex: index,
    drawerPlayerId,
    phaseStartedAt: now,
    phaseEndsAt: now + selectionDurationMs,
    stateVersion: state.stateVersion + 1,
    playerOrder: [...order],
    guessedPlayerIds: [],
    turnMode: resolveTurnMode(state.sourceGameMode, roundNumber, turnNumber),
  };
}

function assignExistingRoundDrawer(
  state: GameState,
  index: number,
  now: number,
  selectionDurationMs: number,
): GameState {
  const drawerPlayerId = state.playerOrder[index];
  if (!drawerPlayerId) throw new Error("No eligible drawer is available.");
  const turnNumber = index + 1;
  return {
    ...state,
    phase: "WORD_SELECTION",
    turnNumber,
    turnIndex: index,
    drawerPlayerId,
    phaseStartedAt: now,
    phaseEndsAt: now + selectionDurationMs,
    stateVersion: state.stateVersion + 1,
    guessedPlayerIds: [],
    turnMode: resolveTurnMode(state.sourceGameMode, state.roundNumber, turnNumber),
  };
}

export function removePlayerFromTurnOrder(state: GameState, playerId: string): GameState {
  if (!state.basePlayerOrder.includes(playerId)) return state;
  const oldIndex = state.playerOrder.indexOf(playerId);
  const currentWasRemoved = state.drawerPlayerId === playerId;
  const nextOrder = state.playerOrder.filter((id) => id !== playerId);
  const nextBaseOrder = state.basePlayerOrder.filter((id) => id !== playerId);
  const cursor = oldIndex >= 0 && oldIndex <= state.turnIndex
    ? Math.max(-1, state.turnIndex - 1)
    : state.turnIndex;

  return {
    ...state,
    basePlayerOrder: nextBaseOrder,
    playerOrder: nextOrder,
    turnIndex: cursor,
    drawerPlayerId: currentWasRemoved ? null : state.drawerPlayerId,
    guessedPlayerIds: state.guessedPlayerIds.filter((id) => id !== playerId),
    scores: Object.fromEntries(Object.entries(state.scores).filter(([id]) => id !== playerId)),
    phase: currentWasRemoved ? "ROUND_RESULTS" : state.phase,
    phaseStartedAt: currentWasRemoved ? null : state.phaseStartedAt,
    phaseEndsAt: currentWasRemoved ? null : state.phaseEndsAt,
    stateVersion: state.stateVersion + 1,
  };
}

export function finishGame(state: GameState, now: number): GameState {
  return {
    ...state,
    phase: "GAME_OVER",
    drawerPlayerId: null,
    phaseStartedAt: now,
    phaseEndsAt: null,
    stateVersion: state.stateVersion + 1,
    guessedPlayerIds: [],
    turnMode: null,
  };
}
