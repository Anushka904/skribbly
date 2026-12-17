import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { io as createClient, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  GameSnapshot,
  GameWordOptionsEvent,
  RoomSnapshot,
  ServerToClientEvents,
} from "@skribbly/contracts";
import { WordManager, type GameScheduler, type ScheduledTask } from "@skribbly/game-engine";
import { createApplicationServer, type SkribblyApplication } from "../src/app.js";

type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

interface PendingTask {
  id: number;
  dueAt: number;
  callback: () => void;
  cancelled: boolean;
}

class ManualScheduler implements GameScheduler {
  now = 10_000;
  private nextId = 1;
  private readonly tasks = new Map<number, PendingTask>();

  schedule(callback: () => void, delayMs: number): ScheduledTask {
    const task: PendingTask = {
      id: this.nextId++,
      dueAt: this.now + Math.max(0, delayMs),
      callback,
      cancelled: false,
    };
    this.tasks.set(task.id, task);
    return {
      cancel: () => {
        task.cancelled = true;
        this.tasks.delete(task.id);
      },
    };
  }

  advanceBy(milliseconds: number): void {
    const target = this.now + milliseconds;
    while (true) {
      const next = [...this.tasks.values()]
        .filter((task) => !task.cancelled && task.dueAt <= target)
        .sort((left, right) => left.dueAt - right.dueAt || left.id - right.id)[0];
      if (!next) break;
      this.tasks.delete(next.id);
      this.now = next.dueAt;
      next.callback();
    }
    this.now = target;
  }

  get pendingCount(): number {
    return this.tasks.size;
  }
}

const profile = (nickname: string) => ({
  nickname,
  avatarId: "sunny",
  language: "en" as const,
});

function client(url: string, sessionToken?: string): TestSocket {
  return createClient(url, {
    ...(sessionToken ? { auth: { sessionToken } } : {}),
    transports: ["websocket"],
    reconnection: false,
  }) as TestSocket;
}

function waitForConnect(socket: TestSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
}

function waitForSnapshot(
  socket: TestSocket,
  predicate: (snapshot: GameSnapshot) => boolean,
): Promise<GameSnapshot> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("game:snapshot", listener);
      reject(new Error("Timed out waiting for the expected game snapshot."));
    }, 3_000);
    const listener = (snapshot: GameSnapshot) => {
      if (!predicate(snapshot)) return;
      clearTimeout(timeout);
      socket.off("game:snapshot", listener);
      resolve(snapshot);
    };
    socket.on("game:snapshot", listener);
  });
}

function waitForWordOptions(socket: TestSocket): Promise<GameWordOptionsEvent> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("game:word:options", listener);
      reject(new Error("The current drawer did not receive word options."));
    }, 3_000);
    const listener = (payload: GameWordOptionsEvent) => {
      clearTimeout(timeout);
      socket.off("game:word:options", listener);
      resolve(payload);
    };
    socket.on("game:word:options", listener);
  });
}

function waitForRoomSnapshot(socket: TestSocket, predicate: (snapshot: RoomSnapshot) => boolean): Promise<RoomSnapshot> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("room:snapshot", listener);
      reject(new Error("Timed out waiting for the room snapshot."));
    }, 3_000);
    const listener = (snapshot: RoomSnapshot) => {
      if (!predicate(snapshot)) return;
      clearTimeout(timeout);
      socket.off("room:snapshot", listener);
      resolve(snapshot);
    };
    socket.on("room:snapshot", listener);
  });
}

function waitForLobbyEvent(socket: TestSocket, gameId: string | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("game:lobby", listener);
      reject(new Error("The previous game did not return to lobby."));
    }, 3_000);
    const listener = (payload: { gameId: string | null; roomCode: string }) => {
      if (payload.gameId !== gameId) return;
      clearTimeout(timeout);
      socket.off("game:lobby", listener);
      resolve();
    };
    socket.on("game:lobby", listener);
  });
}

describe("server-authoritative post-game reset and frozen results", () => {
  let application: SkribblyApplication | undefined;
  let host: TestSocket | undefined;
  let guest: TestSocket | undefined;
  let restoredGuest: TestSocket | undefined;
  let departed: TestSocket | undefined;

  afterAll(async () => {
    host?.disconnect();
    guest?.disconnect();
    restoredGuest?.disconnect();
    departed?.disconnect();
    if (!application) return;
    application.disposeSocketRuntime();
    await new Promise<void>((resolve) => application?.io.close(() => resolve()));
  });

  it("freezes departed participants, restores final results, starts a fresh match, and returns the same room to lobby", async () => {
    const scheduler = new ManualScheduler();
    application = createApplicationServer({
      clientOrigin: "http://localhost:5173",
      hostReconnectGraceMs: 30_000,
      playerReconnectGraceMs: 30_000,
      gameOptions: {
        now: () => scheduler.now,
        scheduler,
        wordSelectionMs: 100,
        roundResultsMs: 20,
        drawerReconnectGraceMs: 100,
        drawingDurationOverrideMs: 100,
        wordManager: new WordManager(() => 0),
        random: () => 0,
      },
    });
    await new Promise<void>((resolve, reject) => {
      application?.httpServer.once("error", reject);
      application?.httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = application.httpServer.address();
    if (!address || typeof address === "string") throw new Error("The reset integration server has no TCP port.");
    const url = "http://127.0.0.1:" + address.port;

    host = client(url);
    guest = client(url);
    departed = client(url);
    await Promise.all([waitForConnect(host), waitForConnect(guest), waitForConnect(departed)]);

    const created = await host.timeout(3_000).emitWithAck("room:create", { profile: profile("ResetHost") });
    if (!created.ok || !created.room || !created.playerId || !created.sessionToken) {
      throw new Error("Could not create the host room.");
    }
    const roomId = created.room.roomId;
    const roomCode = created.room.roomCode;
    const hostId = created.playerId;

    const guestJoin = await guest.timeout(3_000).emitWithAck("room:join", {
      roomCode,
      profile: profile("ResetGuest"),
    });
    const departedJoin = await departed.timeout(3_000).emitWithAck("room:join", {
      roomCode,
      profile: profile("DepartedPlayer"),
    });
    if (!guestJoin.ok || !guestJoin.playerId || !guestJoin.sessionToken || !departedJoin.ok || !departedJoin.playerId) {
      throw new Error("Could not join the three-player room.");
    }
    const guestId = guestJoin.playerId;
    const departedId = departedJoin.playerId;
    const guestSessionToken = guestJoin.sessionToken;

    const customWords = ["amber comet", "marble teapot", "sleepy kiwi"];
    const settings = await host.timeout(3_000).emitWithAck("room:settings:update", {
      settings: { rounds: 2, customWords, customOnly: true },
    });
    expect(settings.ok).toBe(true);
    for (const socket of [host, guest, departed]) {
      const ready = await socket.timeout(3_000).emitWithAck("room:ready:set", { ready: true });
      expect(ready.ok).toBe(true);
    }

    const firstOptions = waitForWordOptions(host);
    const start = await host.timeout(3_000).emitWithAck("game:start");
    expect(start.ok).toBe(true);
    if (!start.ok) throw new Error(start.error.message);
    const firstGameId = start.snapshot.gameId;
    const firstChoices = await firstOptions;
    expect(new Set(firstChoices.choices)).toEqual(new Set(customWords));

    const duringGameReset = await host.timeout(3_000).emitWithAck("game:reset", {
      gameId: firstGameId,
      mode: "lobby",
    });
    expect(duringGameReset.ok).toBe(false);
    if (!duringGameReset.ok) expect(duringGameReset.error.code).toBe("GAME_NOT_FINISHED");

    const nonHostActiveReset = await guest.timeout(3_000).emitWithAck("game:reset", {
      gameId: firstGameId,
      mode: "rematch",
    });
    expect(nonHostActiveReset.ok).toBe(false);
    if (!nonHostActiveReset.ok) expect(nonHostActiveReset.error.code).toBe("GAME_NOT_HOST");

    const hostWordSnapshot = start.snapshot;
    expect(hostWordSnapshot.phase).toBe("WORD_SELECTION");
    const selectedWord = firstChoices.choices[0]!;
    const guestDrawingPromise = waitForSnapshot(guest, (state) =>
      state.gameId === firstGameId && state.phase === "DRAWING" && state.drawerPlayerId === hostId,
    );
    const chosenFirstWord = await host.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: firstGameId,
      word: selectedWord,
      expectedStateVersion: hostWordSnapshot.stateVersion,
    });
    expect(chosenFirstWord.ok).toBe(true);
    const guestDrawing = await guestDrawingPromise;

    // Both guessers earn points. The third player then leaves during the match;
    // their earned score and participant record must remain in the final standings.
    const departedAfterGuessPromise = waitForSnapshot(departed, (state) =>
      state.gameId === firstGameId
      && state.phase === "DRAWING"
      && state.guessedPlayerIds.includes(guestId),
    );
    const firstRoundResultsPromise = waitForSnapshot(host, (state) =>
      state.gameId === firstGameId && state.phase === "ROUND_RESULTS" && state.stateVersion > guestDrawing.stateVersion,
    );
    const firstGuess = await guest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: firstGameId,
      stateVersion: guestDrawing.stateVersion,
      message: selectedWord,
    });
    expect(firstGuess.ok).toBe(true);
    if (firstGuess.ok) expect(firstGuess.kind).toBe("correct");
    const departedAfterGuess = await departedAfterGuessPromise;
    const departedGuess = await departed.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: firstGameId,
      stateVersion: departedAfterGuess.stateVersion,
      message: selectedWord,
    });
    expect(departedGuess.ok).toBe(true);
    if (departedGuess.ok) expect(departedGuess.kind).toBe("correct");
    const firstRoundResults = await firstRoundResultsPromise;
    expect(firstRoundResults.phase).toBe("ROUND_RESULTS");
    const departedLeft = await departed.timeout(3_000).emitWithAck("room:leave");
    expect(departedLeft.ok).toBe(true);

    const secondDrawerStatePromise = waitForSnapshot(guest, (state) =>
      state.gameId === firstGameId && state.phase === "WORD_SELECTION" && state.drawerPlayerId === guestId,
    );
    const secondDrawerOptions = waitForWordOptions(guest);
    scheduler.advanceBy(20);
    const secondDrawerState = await secondDrawerStatePromise;
    const secondOptions = await secondDrawerOptions;
    const secondWord = secondOptions.choices[0]!;
    const hostDrawingPromise = waitForSnapshot(host, (state) =>
      state.gameId === firstGameId && state.phase === "DRAWING" && state.drawerPlayerId === guestId,
    );
    const secondChoose = await guest.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: firstGameId,
      word: secondWord,
      expectedStateVersion: secondDrawerState.stateVersion,
    });
    expect(secondChoose.ok).toBe(true);
    const hostDrawing = await hostDrawingPromise;

    const firstRoundTurnTwoResultsPromise = waitForSnapshot(host, (state) =>
      state.gameId === firstGameId && state.phase === "ROUND_RESULTS" && state.stateVersion > hostDrawing.stateVersion,
    );
    const secondGuess = await host.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: firstGameId,
      stateVersion: hostDrawing.stateVersion,
      message: secondWord,
    });
    expect(secondGuess.ok).toBe(true);
    await firstRoundTurnTwoResultsPromise;

    // Round two rotates the first drawer to the next remaining player.
    const roundTwoFirstStatePromise = waitForSnapshot(guest, (state) =>
      state.gameId === firstGameId && state.phase === "WORD_SELECTION" && state.roundNumber === 2 && state.drawerPlayerId === guestId,
    );
    const roundTwoFirstOptionsPromise = waitForWordOptions(guest);
    scheduler.advanceBy(20);
    const roundTwoFirstState = await roundTwoFirstStatePromise;
    const roundTwoFirstWord = (await roundTwoFirstOptionsPromise).choices[0]!;
    const roundTwoFirstHostDrawingPromise = waitForSnapshot(host, (state) =>
      state.gameId === firstGameId && state.phase === "DRAWING" && state.drawerPlayerId === guestId,
    );
    const roundTwoFirstChoose = await guest.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: firstGameId,
      word: roundTwoFirstWord,
      expectedStateVersion: roundTwoFirstState.stateVersion,
    });
    expect(roundTwoFirstChoose.ok).toBe(true);
    const roundTwoFirstHostDrawing = await roundTwoFirstHostDrawingPromise;
    const roundTwoFirstResultsPromise = waitForSnapshot(host, (state) =>
      state.gameId === firstGameId && state.phase === "ROUND_RESULTS",
    );
    const roundTwoFirstGuess = await host.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: firstGameId,
      stateVersion: roundTwoFirstHostDrawing.stateVersion,
      message: roundTwoFirstWord,
    });
    expect(roundTwoFirstGuess.ok).toBe(true);
    await roundTwoFirstResultsPromise;

    const roundTwoSecondStatePromise = waitForSnapshot(host, (state) =>
      state.gameId === firstGameId && state.phase === "WORD_SELECTION" && state.roundNumber === 2 && state.drawerPlayerId === hostId,
    );
    const roundTwoSecondOptionsPromise = waitForWordOptions(host);
    scheduler.advanceBy(20);
    const roundTwoSecondState = await roundTwoSecondStatePromise;
    const roundTwoSecondWord = (await roundTwoSecondOptionsPromise).choices[0]!;
    const roundTwoSecondGuestDrawingPromise = waitForSnapshot(guest, (state) =>
      state.gameId === firstGameId && state.phase === "DRAWING" && state.drawerPlayerId === hostId,
    );
    const roundTwoSecondChoose = await host.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: firstGameId,
      word: roundTwoSecondWord,
      expectedStateVersion: roundTwoSecondState.stateVersion,
    });
    expect(roundTwoSecondChoose.ok).toBe(true);
    const roundTwoSecondGuestDrawing = await roundTwoSecondGuestDrawingPromise;

    const gameOverOnHost = waitForSnapshot(host, (state) => state.gameId === firstGameId && state.phase === "GAME_OVER");
    const gameOverOnGuest = waitForSnapshot(guest, (state) => state.gameId === firstGameId && state.phase === "GAME_OVER");
    const roundTwoSecondGuess = await guest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: firstGameId,
      stateVersion: roundTwoSecondGuestDrawing.stateVersion,
      message: roundTwoSecondWord,
    });
    expect(roundTwoSecondGuess.ok).toBe(true);
    scheduler.advanceBy(20);
    const [finalHost, finalGuest] = await Promise.all([gameOverOnHost, gameOverOnGuest]);
    expect(scheduler.pendingCount).toBe(0);
    expect(finalHost.finalStandings).toEqual(finalGuest.finalStandings);
    expect(finalHost.finalStandings).toHaveLength(3);
    expect(finalHost.finalStandings?.find((entry) => entry.playerId === departedId)).toMatchObject({
      nickname: "DepartedPlayer",
      participationStatus: "left",
    });
    expect(finalHost.finalStandings?.find((entry) => entry.playerId === departedId)?.score).toBeGreaterThan(0);
    const frozenStandings = finalHost.finalStandings ?? [];
    expect(frozenStandings.map((entry) => entry.placement)).toEqual([1, 2, 3]);
    expect(frozenStandings).toEqual([...frozenStandings].sort((left, right) =>
      right.score - left.score
      || left.joinedAt - right.joinedAt
      || left.playerId.localeCompare(right.playerId),
    ));

    const nonHostFinishedReset = await guest.timeout(3_000).emitWithAck("game:reset", {
      gameId: firstGameId,
      mode: "rematch",
    });
    expect(nonHostFinishedReset.ok).toBe(false);
    if (!nonHostFinishedReset.ok) expect(nonHostFinishedReset.error.code).toBe("GAME_NOT_HOST");

    // Reconnect after GAME_OVER and require the exact same frozen standings.
    guest.disconnect();
    guest = undefined;
    restoredGuest = client(url, guestSessionToken);
    const restoredFinalPromise = waitForSnapshot(restoredGuest, (state) =>
      state.gameId === firstGameId && state.phase === "GAME_OVER",
    );
    await waitForConnect(restoredGuest);
    const restoredFinal = await restoredFinalPromise;
    expect(restoredFinal.finalStandings).toEqual(finalHost.finalStandings);

    // Host starts a rematch. Both original room members retain their sessions and settings.
    const newHostSnapshotPromise = waitForSnapshot(host, (state) =>
      state.gameId !== firstGameId && state.phase === "WORD_SELECTION",
    );
    const newGuestSnapshotPromise = waitForSnapshot(restoredGuest, (state) =>
      state.gameId !== firstGameId && state.phase === "WORD_SELECTION",
    );
    const rematchFirstOptionsPromise = waitForWordOptions(host);
    const rematch = await host.timeout(3_000).emitWithAck("game:reset", {
      gameId: firstGameId,
      mode: "rematch",
    });
    expect(rematch.ok).toBe(true);
    if (!rematch.ok || !rematch.snapshot) throw new Error("The host rematch was not initialized.");
    const rematchId = rematch.snapshot.gameId;
    expect(rematchId).not.toBe(firstGameId);
    const [newHostSnapshot, newGuestSnapshot, rematchFirstOptions] = await Promise.all([
      newHostSnapshotPromise,
      newGuestSnapshotPromise,
      rematchFirstOptionsPromise,
    ]);
    expect(newHostSnapshot).toEqual(newGuestSnapshot);
    expect(newHostSnapshot.scores).toEqual({ [hostId]: 0, [guestId]: 0 });
    expect(newHostSnapshot.roundNumber).toBe(1);
    expect(newHostSnapshot.turnNumber).toBe(1);
    expect(newHostSnapshot.drawerPlayerId).toBe(hostId);
    expect(rematch.room.roomCode).toBe(roomCode);
    expect(rematch.room.ownerPlayerId).toBe(hostId);
    expect(rematch.room.players.map((player) => player.playerId)).toEqual([hostId, guestId]);
    expect(rematch.room.settings.customWords).toEqual(customWords);
    expect(application.drawingSessionManager.getHistory(roomId)).toBeNull();
    expect(scheduler.pendingCount).toBe(1);

    const newChatHistory = await host.timeout(3_000).emitWithAck("game:chat:history:request", {
      gameId: rematchId,
    });
    expect(newChatHistory.ok).toBe(true);
    if (newChatHistory.ok) {
      expect(newChatHistory.messages).toHaveLength(1);
      expect(newChatHistory.messages[0]).toMatchObject({
        gameId: rematchId,
        playerId: "system",
        kind: "system",
        text: "The game has started. Good luck, doodlers!",
      });
    }

    const staleChat = await restoredGuest!.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: firstGameId,
      stateVersion: finalHost.stateVersion,
      message: "a message from the old game",
    });
    expect(staleChat.ok).toBe(false);
    if (!staleChat.ok) expect(staleChat.error.code).toBe("GAME_NOT_FOUND");

    const duplicateRestart = await host.timeout(3_000).emitWithAck("game:reset", {
      gameId: firstGameId,
      mode: "rematch",
    });
    expect(duplicateRestart.ok).toBe(false);
    if (!duplicateRestart.ok) expect(duplicateRestart.error.code).toBe("GAME_NOT_FOUND");

    const staleDrawing = await host.timeout(3_000).emitWithAck("drawing:stroke:start", {
      gameId: firstGameId,
      stateVersion: finalHost.stateVersion,
      strokeId: randomUUID(),
      tool: "brush",
      color: "#34332f",
      width: 0.01,
      point: { x: 0.2, y: 0.3, pressure: 0.5 },
    });
    expect(staleDrawing.ok).toBe(false);
    if (!staleDrawing.ok) expect(staleDrawing.error.code).toBe("DRAWING_GAME_NOT_FOUND");

    // Finish the rematch so the host can return everyone to the existing lobby.
    const rematchFirstState = newHostSnapshot;
    expect(rematchFirstState.drawerPlayerId).toBe(hostId);
    const rematchFirstWord = rematchFirstOptions.choices[0]!;
    const rematchGuestDrawingPromise = waitForSnapshot(restoredGuest, (state) =>
      state.gameId === rematchId && state.phase === "DRAWING",
    );
    const rematchFirstChosen = await host.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: rematchId,
      word: rematchFirstWord,
      expectedStateVersion: rematchFirstState.stateVersion,
    });
    expect(rematchFirstChosen.ok).toBe(true);
    const rematchGuestDrawing = await rematchGuestDrawingPromise;
    const rematchFirstResultsPromise = waitForSnapshot(host, (state) =>
      state.gameId === rematchId && state.phase === "ROUND_RESULTS",
    );
    const rematchGuessOne = await restoredGuest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: rematchId,
      stateVersion: rematchGuestDrawing.stateVersion,
      message: rematchFirstWord,
    });
    expect(rematchGuessOne.ok).toBe(true);
    await rematchFirstResultsPromise;

    const rematchSecondStatePromise = waitForSnapshot(restoredGuest, (state) =>
      state.gameId === rematchId && state.phase === "WORD_SELECTION" && state.drawerPlayerId === guestId,
    );
    const rematchSecondOptions = waitForWordOptions(restoredGuest);
    scheduler.advanceBy(20);
    const rematchSecondState = await rematchSecondStatePromise;
    const rematchSecondWord = (await rematchSecondOptions).choices[0]!;
    const rematchHostDrawingPromise = waitForSnapshot(host, (state) =>
      state.gameId === rematchId && state.phase === "DRAWING",
    );
    const rematchSecondChosen = await restoredGuest.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: rematchId,
      word: rematchSecondWord,
      expectedStateVersion: rematchSecondState.stateVersion,
    });
    expect(rematchSecondChosen.ok).toBe(true);
    const rematchHostDrawing = await rematchHostDrawingPromise;
    const rematchRoundOneSecondResultsPromise = waitForSnapshot(host, (state) =>
      state.gameId === rematchId && state.phase === "ROUND_RESULTS",
    );
    const rematchGuessTwo = await host.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: rematchId,
      stateVersion: rematchHostDrawing.stateVersion,
      message: rematchSecondWord,
    });
    expect(rematchGuessTwo.ok).toBe(true);
    await rematchRoundOneSecondResultsPromise;

    const rematchRoundTwoFirstStatePromise = waitForSnapshot(restoredGuest, (state) =>
      state.gameId === rematchId && state.phase === "WORD_SELECTION" && state.roundNumber === 2 && state.drawerPlayerId === guestId,
    );
    const rematchRoundTwoFirstOptionsPromise = waitForWordOptions(restoredGuest);
    scheduler.advanceBy(20);
    const rematchRoundTwoFirstState = await rematchRoundTwoFirstStatePromise;
    const rematchRoundTwoFirstWord = (await rematchRoundTwoFirstOptionsPromise).choices[0]!;
    const rematchRoundTwoFirstHostDrawingPromise = waitForSnapshot(host, (state) =>
      state.gameId === rematchId && state.phase === "DRAWING" && state.drawerPlayerId === guestId,
    );
    const rematchRoundTwoFirstChoose = await restoredGuest.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: rematchId,
      word: rematchRoundTwoFirstWord,
      expectedStateVersion: rematchRoundTwoFirstState.stateVersion,
    });
    expect(rematchRoundTwoFirstChoose.ok).toBe(true);
    const rematchRoundTwoFirstHostDrawing = await rematchRoundTwoFirstHostDrawingPromise;
    const rematchRoundTwoFirstResultsPromise = waitForSnapshot(host, (state) =>
      state.gameId === rematchId && state.phase === "ROUND_RESULTS",
    );
    const rematchRoundTwoFirstGuess = await host.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: rematchId,
      stateVersion: rematchRoundTwoFirstHostDrawing.stateVersion,
      message: rematchRoundTwoFirstWord,
    });
    expect(rematchRoundTwoFirstGuess.ok).toBe(true);
    await rematchRoundTwoFirstResultsPromise;

    const rematchRoundTwoSecondStatePromise = waitForSnapshot(host, (state) =>
      state.gameId === rematchId && state.phase === "WORD_SELECTION" && state.roundNumber === 2 && state.drawerPlayerId === hostId,
    );
    const rematchRoundTwoSecondOptionsPromise = waitForWordOptions(host);
    scheduler.advanceBy(20);
    const rematchRoundTwoSecondState = await rematchRoundTwoSecondStatePromise;
    const rematchRoundTwoSecondWord = (await rematchRoundTwoSecondOptionsPromise).choices[0]!;
    const rematchRoundTwoSecondGuestDrawingPromise = waitForSnapshot(restoredGuest, (state) =>
      state.gameId === rematchId && state.phase === "DRAWING" && state.drawerPlayerId === hostId,
    );
    const rematchRoundTwoSecondChoose = await host.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: rematchId,
      word: rematchRoundTwoSecondWord,
      expectedStateVersion: rematchRoundTwoSecondState.stateVersion,
    });
    expect(rematchRoundTwoSecondChoose.ok).toBe(true);
    const rematchRoundTwoSecondGuestDrawing = await rematchRoundTwoSecondGuestDrawingPromise;
    const rematchGameOverOnHost = waitForSnapshot(host, (state) =>
      state.gameId === rematchId && state.phase === "GAME_OVER",
    );
    const rematchGameOverOnGuest = waitForSnapshot(restoredGuest, (state) =>
      state.gameId === rematchId && state.phase === "GAME_OVER",
    );
    const rematchRoundTwoSecondGuess = await restoredGuest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: rematchId,
      stateVersion: rematchRoundTwoSecondGuestDrawing.stateVersion,
      message: rematchRoundTwoSecondWord,
    });
    expect(rematchRoundTwoSecondGuess.ok).toBe(true);
    scheduler.advanceBy(20);
    await Promise.all([rematchGameOverOnHost, rematchGameOverOnGuest]);
    expect(scheduler.pendingCount).toBe(0);

    // Disconnect the guest before the host returns to lobby. The guest must restore
    // a room-only session instead of reviving its stale GAME_OVER snapshot.
    restoredGuest.disconnect();
    restoredGuest = undefined;

    // Back to lobby preserves the room, host, settings and player session tokens.
    const lobbyHostEvent = waitForLobbyEvent(host, rematchId);
    const lobbyHostSnapshot = waitForRoomSnapshot(host, (snapshot) => snapshot.roomCode === roomCode && snapshot.players.every((player) => !player.ready));
    const returned = await host.timeout(3_000).emitWithAck("game:reset", {
      gameId: rematchId,
      mode: "lobby",
    });
    expect(returned.ok).toBe(true);
    if (!returned.ok) throw new Error(returned.error.message);
    expect(returned.snapshot).toBeNull();
    expect(returned.room.roomCode).toBe(roomCode);
    expect(returned.room.ownerPlayerId).toBe(hostId);
    expect(returned.room.players.map((player) => player.playerId)).toEqual([hostId, guestId]);
    expect(returned.room.players.every((player) => !player.ready)).toBe(true);
    expect(returned.room.settings.customWords).toEqual(customWords);
    await Promise.all([lobbyHostEvent, lobbyHostSnapshot]);
    expect(scheduler.pendingCount).toBe(0);
    expect(application.drawingSessionManager.getHistory(roomId)).toBeNull();

    const lobbyGuest = client(url, guestSessionToken);
    restoredGuest = lobbyGuest;
    const lobbyGuestEvent = waitForLobbyEvent(lobbyGuest, null);
    const lobbyResume = waitForRoomSnapshot(lobbyGuest, (snapshot) =>
      snapshot.roomCode === roomCode && snapshot.players.some((player) => player.playerId === guestId),
    );
    await waitForConnect(lobbyGuest);
    const resumedRoom = await lobbyResume;
    await lobbyGuestEvent;
    expect(resumedRoom.players).toHaveLength(2);
    expect(resumedRoom.ownerPlayerId).toBe(hostId);

    const guestReady = await lobbyGuest.timeout(3_000).emitWithAck("room:ready:set", { ready: true });
    const hostReady = await host.timeout(3_000).emitWithAck("room:ready:set", { ready: true });
    expect(guestReady.ok).toBe(true);
    expect(hostReady.ok).toBe(true);
    const newLobbyStart = await host.timeout(3_000).emitWithAck("game:start");
    expect(newLobbyStart.ok).toBe(true);
    if (newLobbyStart.ok) {
      expect(newLobbyStart.snapshot.gameId).not.toBe(rematchId);
      expect(newLobbyStart.snapshot.scores).toEqual({ [hostId]: 0, [guestId]: 0 });
    }
  });
});
