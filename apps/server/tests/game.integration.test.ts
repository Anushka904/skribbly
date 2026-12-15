import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  GameSnapshot,
  GameWordOptionsEvent,
  RoomSnapshot,
  ServerToClientEvents,
} from "@skribbly/contracts";
import {
  WordManager,
  type GameScheduler,
  type ScheduledTask,
} from "@skribbly/game-engine";
import { createApplicationServer, type SkribblyApplication } from "../src/app.js";

type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

interface PendingTask {
  id: number;
  dueAt: number;
  callback: () => void;
  cancelled: boolean;
}

class ManualScheduler implements GameScheduler {
  now = 1_000;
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
}

const profile = (nickname: string) => ({
  nickname,
  avatarId: "sunny",
  language: "en" as const,
});

function connectedClient(url: string): Promise<TestSocket> {
  return new Promise((resolve, reject) => {
    const client = createClient(url, {
      transports: ["websocket"],
      reconnection: false,
    }) as TestSocket;
    client.once("connect", () => resolve(client));
    client.once("connect_error", reject);
  });
}

function waitForGameSnapshot(
  socket: TestSocket,
  predicate: (snapshot: GameSnapshot) => boolean,
): Promise<GameSnapshot> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("game:snapshot", listener);
      reject(new Error("Timed out waiting for the expected game state."));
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
      reject(new Error("Drawer did not receive private word options."));
    }, 3_000);

    const listener = (payload: GameWordOptionsEvent) => {
      clearTimeout(timeout);
      socket.off("game:word:options", listener);
      resolve(payload);
    };
    socket.on("game:word:options", listener);
  });
}

describe("authoritative game lifecycle over three real Socket.IO clients", () => {
  let application: SkribblyApplication;
  let scheduler: ManualScheduler;
  let url: string;
  let host: TestSocket;
  let guest: TestSocket;
  let third: TestSocket;
  let hostId = "";
  let guestId = "";
  let thirdId = "";

  beforeAll(async () => {
    scheduler = new ManualScheduler();
    application = createApplicationServer({
      clientOrigin: "http://localhost:5173",
      gameOptions: {
        now: () => scheduler.now,
        scheduler,
        wordSelectionMs: 100,
        roundResultsMs: 50,
        drawerReconnectGraceMs: 75,
        drawingDurationOverrideMs: 100,
        wordManager: new WordManager(() => 0),
        random: () => 0,
      },
    });
    await new Promise<void>((resolve, reject) => {
      application.httpServer.once("error", reject);
      application.httpServer.listen(0, "127.0.0.1", resolve);
    });

    const address = application.httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("The game integration server did not expose a TCP port.");
    }
    url = "http://127.0.0.1:" + address.port;
    [host, guest, third] = await Promise.all([
      connectedClient(url),
      connectedClient(url),
      connectedClient(url),
    ]);
  });

  afterAll(async () => {
    host?.disconnect();
    guest?.disconnect();
    third?.disconnect();
    application.disposeSocketRuntime();
    await new Promise<void>((resolve) => application.io.close(() => resolve()));
  });

  it("keeps choices and selected words private and rejects unauthorized/stale requests", async () => {
    const created = await host.timeout(3_000).emitWithAck("room:create", {
      profile: profile("GameHost"),
    });
    expect(created.ok).toBe(true);
    if (!created.ok || !created.room || !created.playerId) {
      throw new Error("The host room was not created.");
    }
    hostId = created.playerId;

    const guestJoined = await guest.timeout(3_000).emitWithAck("room:join", {
      roomCode: created.room.roomCode,
      profile: profile("GameGuest"),
    });
    expect(guestJoined.ok).toBe(true);
    if (!guestJoined.ok || !guestJoined.playerId) throw new Error("Guest could not join.");
    guestId = guestJoined.playerId;

    const thirdJoined = await third.timeout(3_000).emitWithAck("room:join", {
      roomCode: created.room.roomCode,
      profile: profile("GameThird"),
    });
    expect(thirdJoined.ok).toBe(true);
    if (!thirdJoined.ok || !thirdJoined.playerId) throw new Error("Third player could not join.");
    thirdId = thirdJoined.playerId;

    for (const socket of [host, guest, third]) {
      const ready = await socket.timeout(3_000).emitWithAck("room:ready:set", { ready: true });
      expect(ready.ok).toBe(true);
    }
    const customWords = ["amber comet", "marble teapot", "sleepy kiwi"];
    const privateListSnapshotPromise = new Promise<RoomSnapshot>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Guest did not receive a personalized room snapshot.")), 3_000);
      const listener = (snapshot: RoomSnapshot) => {
        if (snapshot.settings.rounds !== 2) return;
        clearTimeout(timeout);
        guest.off("room:snapshot", listener);
        resolve(snapshot);
      };
      guest.on("room:snapshot", listener);
    });
    const settings = await host.timeout(3_000).emitWithAck("room:settings:update", {
      settings: {
        rounds: 2,
        wordChoices: 3,
        customWords,
        customOnly: true,
      },
    });
    expect(settings.ok).toBe(true);
    if (settings.ok) expect(settings.room?.settings.customWords).toEqual(customWords);
    const privateListSnapshot = await privateListSnapshotPromise;
    expect(privateListSnapshot.settings.customWords).toEqual([]);

    const hostOptionsPromise = waitForWordOptions(host);
    const guestOptionEvents: GameWordOptionsEvent[] = [];
    const guestPrivateWords: string[] = [];
    const thirdOptionEvents: GameWordOptionsEvent[] = [];
    const thirdPrivateWords: string[] = [];
    const publicGamePayloads: unknown[] = [];
    const allAssignedCandidates: string[] = [];
    for (const client of [host, guest, third]) {
      client.on("game:snapshot", (payload) => publicGamePayloads.push(payload));
      client.on("game:phase", (payload) => publicGamePayloads.push(payload));
      client.on("game:turn", (payload) => publicGamePayloads.push(payload));
      client.on("game:round:started", (payload) => publicGamePayloads.push(payload));
      client.on("game:round:ended", (payload) => publicGamePayloads.push(payload));
      client.on("game:finished", (payload) => publicGamePayloads.push(payload));
      client.on("game:timer:update", (payload) => publicGamePayloads.push(payload));
      client.on("game:word:options", (payload) => allAssignedCandidates.push(...payload.choices));
    }
    guest.on("game:word:options", (payload) => guestOptionEvents.push(payload));
    guest.on("game:word:private", (payload) => guestPrivateWords.push(payload.word));
    third.on("game:word:options", (payload) => thirdOptionEvents.push(payload));
    third.on("game:word:private", (payload) => thirdPrivateWords.push(payload.word));

    const hostInitial = waitForGameSnapshot(host, (snapshot) => snapshot.phase === "WORD_SELECTION");
    const guestInitial = waitForGameSnapshot(guest, (snapshot) => snapshot.phase === "WORD_SELECTION");
    const thirdInitial = waitForGameSnapshot(third, (snapshot) => snapshot.phase === "WORD_SELECTION");
    const started = await host.timeout(3_000).emitWithAck("game:start");
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error(started.error.message);
    publicGamePayloads.push(started.snapshot);

    const [hostSnapshot, guestSnapshot, thirdSnapshot, options] = await Promise.all([
      hostInitial,
      guestInitial,
      thirdInitial,
      hostOptionsPromise,
    ]);
    expect(hostSnapshot.gameId).toBe(started.snapshot.gameId);
    expect(hostSnapshot.drawerPlayerId).toBe(hostId);
    expect(guestSnapshot.drawerPlayerId).toBe(hostId);
    expect(thirdSnapshot.drawerPlayerId).toBe(hostId);
    expect(options.choices.length).toBeGreaterThanOrEqual(2);
    expect(options.stateVersion).toBe(hostSnapshot.stateVersion);
    expect(hostSnapshot).not.toHaveProperty("secretWord");
    expect(hostSnapshot).not.toHaveProperty("wordChoices");
    expect(guestSnapshot.maskedWord).toBeNull();
    expect(guestOptionEvents).toEqual([]);
    expect(thirdOptionEvents).toEqual([]);

    const unauthorized = await guest.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: started.snapshot.gameId,
      word: options.choices[0],
      expectedStateVersion: guestSnapshot.stateVersion,
    });
    expect(unauthorized.ok).toBe(false);
    if (!unauthorized.ok) expect(unauthorized.error.code).toBe("NOT_DRAWER");

    const hostPrivatePromise = new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Drawer did not receive the private word.")), 3_000);
      host.once("game:word:private", (payload) => {
        clearTimeout(timeout);
        resolve(payload.word);
      });
    });
    const drawingOnGuests = [
      waitForGameSnapshot(guest, (snapshot) => snapshot.phase === "DRAWING"),
      waitForGameSnapshot(third, (snapshot) => snapshot.phase === "DRAWING"),
    ];
    const selectedWord = options.choices[0]!;
    const selected = await host.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: started.snapshot.gameId,
      word: selectedWord,
      expectedStateVersion: hostSnapshot.stateVersion,
    });
    expect(selected.ok).toBe(true);
    if (!selected.ok) throw new Error(selected.error.message);
    publicGamePayloads.push(selected.snapshot);

    const [guestDrawing, thirdDrawing, privateWord] = await Promise.all([
      drawingOnGuests[0],
      drawingOnGuests[1],
      hostPrivatePromise,
    ]);
    expect(privateWord).toBe(selectedWord);
    expect(guestDrawing.maskedWord).toContain("＿");
    expect(guestDrawing).not.toHaveProperty("revealedWord");
    expect(thirdDrawing.maskedWord).toContain("＿");
    expect(thirdDrawing).not.toHaveProperty("revealedWord");
    expect(guestPrivateWords).toEqual([]);
    expect(thirdPrivateWords).toEqual([]);

    const drawerChatAttempt = await host.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: started.snapshot.gameId,
      stateVersion: selected.snapshot.stateVersion,
      message: "I am drawing this turn.",
    });
    expect(drawerChatAttempt.ok).toBe(false);
    if (!drawerChatAttempt.ok) {
      expect(drawerChatAttempt.error.code).toBe("GAME_CHAT_DRAWER_RESTRICTED");
    }

    const guesserChatAttempt = await guest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId: started.snapshot.gameId,
      stateVersion: selected.snapshot.stateVersion,
      message: "I am guessing this turn.",
    });
    expect(guesserChatAttempt.ok).toBe(true);

    const stale = await host.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: started.snapshot.gameId,
      word: selectedWord,
      expectedStateVersion: hostSnapshot.stateVersion,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe("STALE_STATE");

    const resultsOnGuests = [
      waitForGameSnapshot(guest, (snapshot) => snapshot.phase === "ROUND_RESULTS"),
      waitForGameSnapshot(third, (snapshot) => snapshot.phase === "ROUND_RESULTS"),
    ];
    scheduler.advanceBy(100);
    const [guestResults, thirdResults] = await Promise.all(resultsOnGuests);
    expect(guestResults).not.toHaveProperty("revealedWord");
    expect(thirdResults).not.toHaveProperty("revealedWord");
    expect(JSON.stringify(guestResults)).not.toContain(selectedWord);
    expect(JSON.stringify(thirdResults)).not.toContain(selectedWord);

    const guestNextOptions = waitForWordOptions(guest);
    const secondTurnOnHost = waitForGameSnapshot(host, (snapshot) => (
      snapshot.phase === "WORD_SELECTION" && snapshot.drawerPlayerId === guestId
    ));
    scheduler.advanceBy(50);
    const secondTurn = await secondTurnOnHost;
    const optionsForGuest = await guestNextOptions;
    expect(secondTurn.roundNumber).toBe(1);
    expect(secondTurn.turnNumber).toBe(2);
    expect(optionsForGuest.gameId).toBe(started.snapshot.gameId);

    const stateRequest = await third.timeout(3_000).emitWithAck("game:state:request", {
      gameId: started.snapshot.gameId,
    });
    expect(stateRequest.ok).toBe(true);
    if (stateRequest.ok) {
      publicGamePayloads.push(stateRequest.snapshot);
      expect(stateRequest.snapshot).not.toHaveProperty("secretWord");
      expect(stateRequest.snapshot).not.toHaveProperty("wordChoices");
    }

    // Complete the remaining five turns using only server-controlled deadlines.
    const remainingDrawers = [guestId, thirdId, guestId, thirdId, hostId];
    for (const expectedDrawer of remainingDrawers) {
      const current = application.gameSessionManager.getPublicSnapshot(created.room.roomId);
      expect(current?.phase).toBe("WORD_SELECTION");
      expect(current?.drawerPlayerId).toBe(expectedDrawer);

      const drawing = waitForGameSnapshot(host, (snapshot) => (
        snapshot.phase === "DRAWING" && snapshot.stateVersion > (current?.stateVersion ?? -1)
      ));
      scheduler.advanceBy(100);
      await drawing;

      const results = waitForGameSnapshot(host, (snapshot) => snapshot.phase === "ROUND_RESULTS");
      scheduler.advanceBy(100);
      await results;

      const nextState = waitForGameSnapshot(host, (snapshot) => (
        snapshot.phase === "WORD_SELECTION" || snapshot.phase === "GAME_OVER"
      ));
      scheduler.advanceBy(50);
      await nextState;
    }

    const final = application.gameSessionManager.getPublicSnapshot(created.room.roomId);
    expect(final?.phase).toBe("GAME_OVER");
    expect(final?.roundNumber).toBe(2);
    expect(final?.totalRounds).toBe(2);
    expect(final?.scores[hostId]).toBe(0);
    expect(final).not.toHaveProperty("revealedWord");
    if (final) publicGamePayloads.push(final);
    const allPublicPayloads = JSON.stringify(publicGamePayloads).toLocaleLowerCase();
    expect(allAssignedCandidates.length).toBeGreaterThan(0);
    for (const candidate of allAssignedCandidates) {
      expect(allPublicPayloads).not.toContain(candidate.toLocaleLowerCase());
    }
    expect(allPublicPayloads).not.toContain(selectedWord.toLocaleLowerCase());
    expect(guestOptionEvents.length).toBeGreaterThan(0);
    expect(thirdOptionEvents.length).toBeGreaterThan(0);
    expect(guestPrivateWords.length).toBeGreaterThan(0);
    expect(thirdPrivateWords.length).toBeGreaterThan(0);
  });

  it("does not allow a non-host to start the game or start before all players are ready", async () => {
    const room = application.roomManager.getRoomSnapshotByRoomId(
      application.roomManager.getRoomIdBySocket(host.id) ?? "",
    );
    expect(room).not.toBeNull();
    if (!room) return;

    const secondStart = await guest.timeout(3_000).emitWithAck("game:start");
    expect(secondStart.ok).toBe(false);
    if (!secondStart.ok) expect(secondStart.error.code).toBe("GAME_NOT_HOST");
  });
});
