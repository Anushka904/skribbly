import { describe, expect, it } from "vitest";
import {
  GameClock,
  WordManager,
  assignFirstDrawer,
  assignNextDrawer,
  chooseSecretWord,
  createGameSession,
  createWaitingGameState,
  enterWordSelection,
  finishDrawing,
  removePlayerFromTurnOrder,
  resolveTurnMode,
  toPublicGameSnapshot,
} from "./index.js";

const playerIds = ["player-a", "player-b", "player-c"];

function selectingGame(rounds = 2) {
  const waiting = createWaitingGameState({
    gameId: "game-123",
    roomId: "room-123",
    playerIds,
    totalRounds: rounds,
    gameMode: "normal",
  });
  const firstState = assignFirstDrawer(waiting, playerIds, 1_000, 15_000);
  return enterWordSelection(
    createGameSession(firstState, 15_000, 30_000, 100),
    firstState,
    ["apple", "bicycle"],
  );
}

function drawAssignedTurn(state: ReturnType<typeof assignFirstDrawer>, at = 1_001) {
  const selection = enterWordSelection(
    createGameSession(state, 15_000, 30_000, 100),
    state,
    ["apple"],
  );
  return chooseSecretWord(selection, state.drawerPlayerId ?? "", "apple", at);
}

function startedGame(rounds = 2) {
  return drawAssignedTurn(selectingGame(rounds).state);
}

describe("authoritative game engine", () => {
  it("initializes unique players with zero scores and assigns a first drawer", () => {
    const waiting = createWaitingGameState({
      gameId: "game-123",
      roomId: "room-123",
      playerIds: [...playerIds, "player-a"],
      totalRounds: 3,
      gameMode: "normal",
    });

    expect(waiting.phase).toBe("WAITING");
    expect(waiting.basePlayerOrder).toEqual(playerIds);
    expect(waiting.scores).toEqual({
      "player-a": 0,
      "player-b": 0,
      "player-c": 0,
    });

    const first = assignFirstDrawer(waiting, playerIds, 1_000, 15_000);
    expect(first.phase).toBe("WORD_SELECTION");
    expect(first.drawerPlayerId).toBe("player-a");
    expect(first.roundNumber).toBe(1);
    expect(first.turnNumber).toBe(1);
    expect(first.phaseEndsAt).toBe(16_000);
    expect(first.stateVersion).toBe(1);
  });

  it("rejects too few players, duplicate game starts and illegal transitions", () => {
    expect(() => createWaitingGameState({
      gameId: "game-123",
      roomId: "room-123",
      playerIds: ["player-a"],
      totalRounds: 2,
      gameMode: "normal",
    })).toThrow(/two unique players/);

    const session = startedGame();
    expect(() => assignFirstDrawer(session.state, playerIds, 2_000, 15_000)).toThrow(/WAITING/);
    expect(() => finishDrawing({ ...session, state: { ...session.state, phase: "WORD_SELECTION" } }, 2_000))
      .toThrow(/drawing phase/);
  });

  it("rotates the first drawer every round and completes after every configured turn", () => {
    let session = drawAssignedTurn(assignFirstDrawer(
      createWaitingGameState({
        gameId: "rotation-game",
        roomId: "room-123",
        playerIds,
        totalRounds: 2,
        gameMode: "normal",
      }),
      playerIds,
      1_000,
      1_000,
    ));
    let state = finishDrawing(session, 2_000).state;
    state = assignNextDrawer(state, playerIds, 2_100, 1_000);
    expect(state.drawerPlayerId).toBe("player-b");
    session = drawAssignedTurn(state, 2_101);
    state = finishDrawing(session, 3_100).state;
    state = assignNextDrawer(state, playerIds, 3_200, 1_000);
    expect(state.drawerPlayerId).toBe("player-c");
    session = drawAssignedTurn(state, 3_201);
    state = finishDrawing(session, 4_200).state;
    state = assignNextDrawer(state, playerIds, 4_300, 1_000);

    expect(state.roundNumber).toBe(2);
    expect(state.drawerPlayerId).toBe("player-b");
    expect(state.playerOrder).toEqual(["player-b", "player-c", "player-a"]);

    session = drawAssignedTurn(state, 4_301);
    state = finishDrawing(session, 5_300).state;
    state = assignNextDrawer(state, playerIds, 5_400, 1_000);
    expect(state.drawerPlayerId).toBe("player-c");
    session = drawAssignedTurn(state, 5_401);
    state = finishDrawing(session, 6_400).state;
    state = assignNextDrawer(state, playerIds, 6_500, 1_000);
    expect(state.drawerPlayerId).toBe("player-a");
    session = drawAssignedTurn(state, 6_501);
    state = finishDrawing(session, 7_500).state;
    state = assignNextDrawer(state, playerIds, 7_600, 1_000);
    expect(state.phase).toBe("GAME_OVER");
    expect(state.roundNumber).toBe(2);
  });

  it("skips disconnected players and preserves one turn slot per eligible player", () => {
    const session = startedGame(1);
    const afterFirst = finishDrawing(session, 32_000);
    const next = assignNextDrawer(afterFirst.state, ["player-a", "player-c"], 32_100, 15_000);
    expect(next.drawerPlayerId).toBe("player-c");
    expect(next.turnNumber).toBe(3);
  });

  it("removes permanently departed players without assigning them a future turn", () => {
    const session = startedGame(2);
    const removed = removePlayerFromTurnOrder(session.state, "player-a");
    expect(removed.drawerPlayerId).toBeNull();
    expect(removed.phase).toBe("ROUND_RESULTS");
    const next = assignNextDrawer(removed, ["player-b", "player-c"], 2_000, 15_000);
    expect(next.drawerPlayerId).toBe("player-b");
    expect(next.basePlayerOrder).toEqual(["player-b", "player-c"]);
    expect(next.scores["player-a"]).toBe(0);
  });

  it("enforces drawer-only candidate selection and does not expose secrets publicly", () => {
    const selecting = selectingGame();
    expect(() => chooseSecretWord(selecting, "player-b", "apple", 2_000)).toThrow(/current drawer/);
    expect(() => chooseSecretWord(selecting, "player-a", "spaceship", 2_000)).toThrow(/not assigned/);

    const selected = chooseSecretWord(selecting, "player-a", "apple", 2_000);
    expect(selected.state.phase).toBe("DRAWING");
    expect(selected.secretWord).toBe("apple");
    expect(selected.wordChoices).toEqual([]);

    const publicSnapshot = toPublicGameSnapshot(selected.state, selected.secretWord);
    expect(publicSnapshot).not.toHaveProperty("secretWord");
    expect(publicSnapshot).not.toHaveProperty("wordChoices");
    expect(publicSnapshot).not.toHaveProperty("revealedWord");
    expect(JSON.stringify(publicSnapshot)).not.toContain("apple");
    expect(publicSnapshot.maskedWord).toBe("＿ ＿ ＿ ＿ ＿");
  });

  it("never places the selected word in public snapshots, including round results and game over", () => {
    const selected = chooseSecretWord(selectingGame(), "player-a", "apple", 2_000);
    const results = finishDrawing(selected, 32_000);
    const resultsSnapshot = toPublicGameSnapshot(results.state, results.secretWord);
    expect(resultsSnapshot).not.toHaveProperty("revealedWord");
    expect(JSON.stringify(resultsSnapshot)).not.toContain("apple");

    const finalState = {
      ...results.state,
      phase: "GAME_OVER" as const,
      phaseEndsAt: null,
      drawerPlayerId: null,
    };
    const finalSnapshot = toPublicGameSnapshot(finalState, results.secretWord);
    expect(finalSnapshot).not.toHaveProperty("revealedWord");
    expect(JSON.stringify(finalSnapshot)).not.toContain("apple");
  });

  it("uses unique candidates and supports custom-only word lists", () => {
    const manager = new WordManager(() => 0);
    const choices = manager.chooseCandidates({
      language: "en",
      count: 3,
      customWords: ["mango", "MANGO", "robot"],
      customOnly: true,
    });
    expect(choices).toHaveLength(2);
    expect(new Set(choices.map((item) => item.toLowerCase())).size).toBe(2);
    expect(manager.isCandidate(" MANGO ", choices)).toBe(true);
    expect(manager.isCandidate("planet", choices)).toBe(false);
  });

  it("alternates Combination mode policies by turn number", () => {
    expect(resolveTurnMode("combination", 1, 1)).toBe("normal");
    expect(resolveTurnMode("combination", 1, 2)).toBe("hidden");
    expect(resolveTurnMode("combination", 2, 1)).toBe("normal");
    expect(resolveTurnMode("hidden", 1, 1)).toBe("hidden");
  });

  it("cancels a previously scheduled game deadline", () => {
    let scheduled: (() => void) | null = null;
    let cancelled = false;
    const clock = new GameClock({
      schedule(callback) {
        scheduled = callback;
        return { cancel: () => { cancelled = true; } };
      },
    });
    clock.scheduleAt(5_000, () => 1_000, () => undefined);
    clock.scheduleAt(6_000, () => 1_000, () => undefined);
    expect(cancelled).toBe(true);
    expect(scheduled).toBeTypeOf("function");
    clock.cancel();
    expect(cancelled).toBe(true);
  });
});
