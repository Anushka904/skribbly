import type { ScoreAward } from "./scoring.types.js";
import type { GameState } from "../state/GameState.js";

export const MIN_GUESS_POINTS = 100;
export const MAX_GUESS_POINTS = 1_000;
export const DRAWER_GUESS_REWARD = 100;

export function calculateGuessPoints(remainingMs: number, drawingDurationMs: number): number {
  if (!Number.isFinite(remainingMs) || !Number.isFinite(drawingDurationMs) || drawingDurationMs <= 0) {
    throw new RangeError("A positive drawing duration and finite remaining time are required.");
  }
  const ratio = Math.max(0, Math.min(1, remainingMs / drawingDurationMs));
  return Math.max(MIN_GUESS_POINTS, Math.min(MAX_GUESS_POINTS,
    MIN_GUESS_POINTS + Math.round((MAX_GUESS_POINTS - MIN_GUESS_POINTS) * ratio)));
}

/** Applies trusted server-calculated awards without advancing the game phase version. */
export function applyScoreAwards(
  state: GameState,
  awards: readonly ScoreAward[],
  guessedPlayerId?: string,
): GameState {
  if (state.phase !== "DRAWING") throw new Error("Scores can only be awarded during a drawing turn.");
  if (guessedPlayerId && state.guessedPlayerIds.includes(guessedPlayerId)) {
    throw new Error("This player has already guessed correctly this turn.");
  }

  const scores = { ...state.scores };
  for (const award of awards) {
    if (!Object.hasOwn(scores, award.playerId)) throw new Error("Cannot award points to a player outside this game.");
    if (!Number.isInteger(award.points) || award.points < 0) throw new RangeError("Score awards must be non-negative integers.");
    scores[award.playerId] = (scores[award.playerId] ?? 0) + award.points;
  }

  return {
    ...state,
    scores,
    guessedPlayerIds: guessedPlayerId
      ? [...state.guessedPlayerIds, guessedPlayerId]
      : [...state.guessedPlayerIds],
  };
}
