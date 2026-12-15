import { describe, expect, it } from "vitest";
import { applyScoreAwards, calculateGuessPoints } from "./scoring.js";
import type { GameState } from "../state/GameState.js";

const state: GameState = {
  gameId: "game", roomId: "room", phase: "DRAWING", roundNumber: 1, totalRounds: 2,
  turnNumber: 1, turnIndex: 0, drawerPlayerId: "drawer", phaseStartedAt: 0, phaseEndsAt: 100_000,
  stateVersion: 4, playerOrder: ["drawer", "a", "b"], basePlayerOrder: ["drawer", "a", "b"],
  scores: { drawer: 0, a: 0, b: 0 }, guessedPlayerIds: [], sourceGameMode: "normal", turnMode: "normal",
};

describe("authoritative scoring", () => {
  it("rewards earlier guesses and clamps the formula", () => {
    expect(calculateGuessPoints(100_000, 100_000)).toBe(1_000);
    expect(calculateGuessPoints(50_000, 100_000)).toBe(550);
    expect(calculateGuessPoints(1, 100_000)).toBe(100);
    expect(calculateGuessPoints(200_000, 100_000)).toBe(1_000);
  });

  it("applies the guesser and drawer awards exactly once", () => {
    const updated = applyScoreAwards(state, [
      { playerId: "a", points: 550, reason: "correct_guess" },
      { playerId: "drawer", points: 100, reason: "drawer_reward" },
    ], "a");
    expect(updated.scores).toEqual({ drawer: 100, a: 550, b: 0 });
    expect(updated.guessedPlayerIds).toEqual(["a"]);
    expect(() => applyScoreAwards(updated, [
      { playerId: "a", points: 100, reason: "correct_guess" },
    ], "a")).toThrow(/already guessed/);
  });
});
