import type { GameState } from "../state/GameState.js";
import type { GamePhase } from "../state/GamePhase.js";
import { DEFAULT_ROUND_RESULTS_MS } from "../rules/GameRules.js";

export interface GameSession {
  state: GameState;
  secretWord: string | null;
  wordChoices: string[];
  selectionDurationMs: number;
  drawingDurationMs: number;
  resultsDurationMs: number;
}

export function createGameSession(
  state: GameState,
  selectionDurationMs: number,
  drawingDurationMs: number,
  resultsDurationMs = DEFAULT_ROUND_RESULTS_MS,
): GameSession {
  return {
    state,
    secretWord: null,
    wordChoices: [],
    selectionDurationMs,
    drawingDurationMs,
    resultsDurationMs,
  };
}

export function transitionPhase(
  session: GameSession,
  expectedPhase: GamePhase,
  nextPhase: GamePhase,
  now: number,
  durationMs: number | null,
): GameSession {
  if (session.state.phase !== expectedPhase) {
    throw new Error("Cannot transition from " + session.state.phase + " to " + nextPhase + ".");
  }

  return {
    ...session,
    state: {
      ...session.state,
      phase: nextPhase,
      phaseStartedAt: now,
      phaseEndsAt: durationMs === null ? null : now + durationMs,
      stateVersion: session.state.stateVersion + 1,
    },
  };
}

export function enterWordSelection(
  session: GameSession,
  state: GameState,
  wordChoices: string[],
): GameSession {
  if (state.phase !== "WORD_SELECTION" || state.drawerPlayerId === null || wordChoices.length === 0) {
    throw new Error("Word selection requires an assigned drawer and at least one candidate.");
  }
  return { ...session, state, secretWord: null, wordChoices: [...wordChoices] };
}

export function chooseSecretWord(
  session: GameSession,
  drawerPlayerId: string,
  word: string,
  now: number,
): GameSession {
  if (session.state.phase !== "WORD_SELECTION") throw new Error("The game is not accepting word choices.");
  if (session.state.drawerPlayerId !== drawerPlayerId) throw new Error("Only the current drawer can choose a word.");
  if (!session.wordChoices.some((candidate) => candidate.localeCompare(word, undefined, { sensitivity: "accent" }) === 0)) {
    throw new Error("The selected word was not assigned to this drawer.");
  }

  return {
    ...session,
    state: {
      ...session.state,
      phase: "DRAWING",
      phaseStartedAt: now,
      phaseEndsAt: now + session.drawingDurationMs,
      stateVersion: session.state.stateVersion + 1,
    },
    secretWord: session.wordChoices.find((candidate) =>
      candidate.localeCompare(word, undefined, { sensitivity: "accent" }) === 0,
    ) ?? word,
    wordChoices: [],
  };
}

export function finishDrawing(session: GameSession, now: number): GameSession {
  if (session.state.phase !== "DRAWING") throw new Error("The drawing phase is not active.");
  return {
    ...session,
    state: {
      ...session.state,
      phase: "ROUND_RESULTS",
      phaseStartedAt: now,
      phaseEndsAt: now + session.resultsDurationMs,
      stateVersion: session.state.stateVersion + 1,
    },
    wordChoices: [],
  };
}
