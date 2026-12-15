import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  GameChatMessage,
  GameGuessCloseEvent,
  GameHintEvent,
  GameLeaderboardEntry,
  GameRoundSummaryEvent,
  GameSnapshot,
  GameWordOptionsEvent,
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

function waitForWordOptions(socket: TestSocket): Promise<GameWordOptionsEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("game:word:options", listener);
      reject(new Error("Timed out waiting for word options."));
    }, 3_000);
    const listener = (payload: GameWordOptionsEvent) => {
      clearTimeout(timer);
      socket.off("game:word:options", listener);
      resolve(payload);
    };
    socket.on("game:word:options", listener);
  });
}

function waitForPrivateWord(socket: TestSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("game:word:private", listener);
      reject(new Error("The drawer did not receive the private word."));
    }, 3_000);
    const listener = (payload: { word: string }) => {
      clearTimeout(timer);
      socket.off("game:word:private", listener);
      resolve(payload.word);
    };
    socket.on("game:word:private", listener);
  });
}

function waitForHint(socket: TestSocket): Promise<GameHintEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("game:hint:revealed", listener);
      reject(new Error("The expected progressive hint was not revealed."));
    }, 3_000);
    const listener = (payload: GameHintEvent) => {
      clearTimeout(timer);
      socket.off("game:hint:revealed", listener);
      resolve(payload);
    };
    socket.on("game:hint:revealed", listener);
  });
}

function waitForSummary(socket: TestSocket): Promise<GameRoundSummaryEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("game:round:summary", listener);
      reject(new Error("The round summary was not delivered."));
    }, 3_000);
    const listener = (payload: GameRoundSummaryEvent) => {
      clearTimeout(timer);
      socket.off("game:round:summary", listener);
      resolve(payload);
    };
    socket.on("game:round:summary", listener);
  });
}

describe("Phase 5 chat, guessing, hints and scoring over real Socket.IO clients", () => {
  let application: SkribblyApplication;
  let scheduler: ManualScheduler;
  let url: string;
  let host: TestSocket;
  let guest: TestSocket;
  let third: TestSocket;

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
        drawingDurationOverrideMs: 900,
        wordManager: new WordManager(() => 0),
        random: () => 0,
      },
    });
    await new Promise<void>((resolve, reject) => {
      application.httpServer.once("error", reject);
      application.httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = application.httpServer.address();
    if (!address || typeof address === "string") throw new Error("No integration server address.");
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

  it("classifies chat and guesses, awards idempotent scores, reveals hints and ends the turn early", async () => {
    const created = await host.timeout(3_000).emitWithAck("room:create", { profile: profile("Painter") });
    expect(created.ok).toBe(true);
    if (!created.ok || !created.room || !created.playerId) throw new Error("Room creation failed.");
    const roomCode = created.room.roomCode;
    const roomId = created.room.roomId;

    const joinedGuest = await guest.timeout(3_000).emitWithAck("room:join", {
      roomCode,
      profile: profile("GuesserOne"),
    });
    const joinedThird = await third.timeout(3_000).emitWithAck("room:join", {
      roomCode,
      profile: profile("GuesserTwo"),
    });
    expect(joinedGuest.ok && joinedThird.ok).toBe(true);
    if (!joinedGuest.ok || !joinedGuest.playerId || !joinedThird.ok || !joinedThird.playerId) {
      throw new Error("Players could not join.");
    }

    for (const socket of [host, guest, third]) {
      const ready = await socket.timeout(3_000).emitWithAck("room:ready:set", { ready: true });
      expect(ready.ok).toBe(true);
    }

    const settings = await host.timeout(3_000).emitWithAck("room:settings:update", {
      settings: {
        rounds: 2,
        wordChoices: 3,
        hints: 2,
        gameMode: "combination",
        customWords: ["butterfly", "telescope", "watermelon"],
        customOnly: true,
      },
    });
    expect(settings.ok).toBe(true);

    const hostOptionsPromise = waitForWordOptions(host);
    const started = await host.timeout(3_000).emitWithAck("game:start");
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error(started.error.message);
    expect(started.snapshot.turnMode).toBe("normal");
    const options = await hostOptionsPromise;

    const privateWordPromise = waitForPrivateWord(host);
    const guestDrawingPromise = new Promise<GameSnapshot>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Guest did not enter DRAWING.")), 3_000);
      const listener = (snapshot: GameSnapshot) => {
        if (snapshot.phase !== "DRAWING") return;
        clearTimeout(timer);
        guest.off("game:snapshot", listener);
        resolve(snapshot);
      };
      guest.on("game:snapshot", listener);
    });
    const selectedWord = options.choices[0]!;
    const selected = await host.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: started.snapshot.gameId,
      word: selectedWord,
      expectedStateVersion: started.snapshot.stateVersion,
    });
    expect(selected.ok).toBe(true);
    if (!selected.ok) throw new Error(selected.error.message);
    const [secretWord, guestDrawing] = await Promise.all([privateWordPromise, guestDrawingPromise]);
    expect(secretWord).toBe(selectedWord);
    expect(guestDrawing.turnMode).toBe("normal");
    expect(guestDrawing.maskedWord).not.toContain(secretWord);

    const chatMessages: GameChatMessage[] = [];
    const guestClose: GameGuessCloseEvent[] = [];
    const thirdClose: GameGuessCloseEvent[] = [];
    const hints: GameHintEvent[] = [];
    const guestSnapshots: GameSnapshot[] = [];
    const leaderboards: GameLeaderboardEntry[][] = [];
    const guessPayloads: unknown[] = [];
    for (const socket of [host, guest, third]) {
      socket.on("game:chat:message", (message) => chatMessages.push(message));
    }
    guest.on("game:guess:close", (payload) => guestClose.push(payload));
    third.on("game:guess:close", (payload) => thirdClose.push(payload));
    guest.on("game:hint:revealed", (payload) => hints.push(payload));
    third.on("game:hint:revealed", (payload) => hints.push(payload));
    guest.on("game:snapshot", (snapshot) => guestSnapshots.push(snapshot));
    guest.on("game:guess:correct", (payload) => guessPayloads.push(payload));
    guest.on("game:leaderboard:update", (payload) => leaderboards.push(payload.entries));

    const version = selected.snapshot.stateVersion;
    const gameId = selected.snapshot.gameId;

    const drawerChat = await host.timeout(3_000).emitWithAck("game:chat:send", {
      gameId,
      stateVersion: version,
      message: "  Hello   everyone!  ",
    });
    expect(drawerChat.ok).toBe(false);
    if (!drawerChat.ok) expect(drawerChat.error.code).toBe("GAME_CHAT_DRAWER_RESTRICTED");

    const guesserChat = await guest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId,
      stateVersion: version,
      message: "  Hello   everyone!  ",
    });
    expect(guesserChat.ok && guesserChat.kind).toBe("chat");
    expect(chatMessages.some((message) => message.text === "Hello everyone!")).toBe(true);

    const wrongGuess = await guest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId,
      stateVersion: version,
      message: "something completely different",
    });
    expect(wrongGuess.ok && wrongGuess.kind).toBe("chat");

    const answerPhrase = await guest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId,
      stateVersion: version,
      message: "I think the answer is " + secretWord + "!",
    });
    expect(answerPhrase.ok && answerPhrase.kind).toBe("ignored");

    const drawerAnswerPhrase = await host.timeout(3_000).emitWithAck("game:chat:send", {
      gameId,
      stateVersion: version,
      message: "My drawing is a " + secretWord + ".",
    });
    expect(drawerAnswerPhrase.ok).toBe(false);
    if (!drawerAnswerPhrase.ok) {
      expect(drawerAnswerPhrase.error.code).toBe("GAME_CHAT_DRAWER_RESTRICTED");
    }

    const closeFeedbackPromise = new Promise<GameGuessCloseEvent>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Close guess was not sent privately.")), 3_000);
      const listener = (payload: GameGuessCloseEvent) => {
        clearTimeout(timer);
        guest.off("game:guess:close", listener);
        resolve(payload);
      };
      guest.on("game:guess:close", listener);
    });
    const closeGuess = secretWord.slice(0, -1) + (secretWord.endsWith("x") ? "y" : "x");
    const closeResult = await guest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId,
      stateVersion: version,
      message: closeGuess,
    });
    expect(closeResult.ok && closeResult.kind).toBe("close");
    expect((await closeFeedbackPromise).message).toMatch(/close/i);
    expect(thirdClose).toEqual([]);

    const hintPromise = waitForHint(guest);
    scheduler.advanceBy(300);
    const hint = await hintPromise;
    expect(hint.maskedWord).not.toBe(guestDrawing.maskedWord);
    expect(hint.maskedWord).not.toContain(secretWord);

    const summaryPromise = waitForSummary(guest);
    const [guestCorrect, thirdCorrect] = await Promise.all([
      guest.timeout(3_000).emitWithAck("game:chat:send", {
        gameId,
        stateVersion: version,
        message: "  " + secretWord.toLocaleUpperCase("en") + "  ",
      }),
      third.timeout(3_000).emitWithAck("game:chat:send", {
        gameId,
        stateVersion: version,
        message: secretWord,
      }),
    ]);
    expect(guestCorrect.ok && guestCorrect.kind).toBe("correct");
    if (!guestCorrect.ok || guestCorrect.kind !== "correct") throw new Error("Correct guess was not accepted.");
    expect(guestCorrect.points).toBe(700);
    expect(thirdCorrect.ok && thirdCorrect.kind).toBe("correct");
    if (!thirdCorrect.ok || thirdCorrect.kind !== "correct") throw new Error("Second correct guess was not accepted.");
    expect(thirdCorrect.points).toBe(700);

    const summary = await summaryPromise;
    expect(summary.correctWord).toBe(secretWord);
    expect(summary.completionReason).toBe("everyone_guessed");
    expect(summary.guessedPlayerIds).toContain(joinedGuest.playerId);
    expect(summary.guessedPlayerIds).toContain(joinedThird.playerId);
    expect(summary.scoreDeltas).toEqual({
      [joinedGuest.playerId]: 700,
      [created.playerId]: 200,
      [joinedThird.playerId]: 700,
    });
    expect(summary.scores[joinedGuest.playerId]).toBe(700);
    expect(summary.scores[joinedThird.playerId]).toBe(700);
    expect(summary.scores[created.playerId]).toBe(200);

    const gameState = application.gameSessionManager.getPublicSnapshot(roomId);
    expect(gameState?.phase).toBe("ROUND_RESULTS");
    expect(gameState?.scores).toEqual(summary.scores);
    expect(leaderboards.length).toBeGreaterThan(0);

    const replayedSummaryPromise = waitForSummary(third);
    const refreshedState = await third.timeout(3_000).emitWithAck("game:state:request", { gameId });
    expect(refreshedState.ok).toBe(true);
    expect((await replayedSummaryPromise).correctWord).toBe(secretWord);

    const history = await third.timeout(3_000).emitWithAck("game:chat:history:request", { gameId });
    expect(history.ok).toBe(true);
    if (history.ok) {
      expect(history.messages?.some((message) => normalizeVisible(message.text, secretWord))).toBe(false);
    }
    expect(chatMessages.filter((message) => message.kind === "correct_guess").every((message) =>
      !normalizeVisible(message.text, secretWord),
    )).toBe(true);
    expect(guestSnapshots.every((snapshot) => !JSON.stringify(snapshot).includes(secretWord))).toBe(true);
    expect(guessPayloads.every((payload) => !JSON.stringify(payload).includes(secretWord))).toBe(true);

    const duplicate = await guest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId,
      stateVersion: version,
      message: secretWord,
    });
    expect(duplicate.ok).toBe(false);
    expect(application.gameSessionManager.getPublicSnapshot(roomId)?.scores).toEqual(summary.scores);

    const guestOptionsNext = waitForWordOptions(guest);
    scheduler.advanceBy(50);
    const nextOptions = await guestOptionsNext;
    expect(nextOptions.choices.length).toBe(3);
    const guestSnapshotNext = application.gameSessionManager.getPublicSnapshot(roomId);
    expect(guestSnapshotNext?.phase).toBe("WORD_SELECTION");
    expect(guestSnapshotNext?.drawerPlayerId).toBe(joinedGuest.playerId);
    expect(guestSnapshotNext?.turnMode).toBe("hidden");

    const secondWord = nextOptions.choices[0]!;
    const privateNextWord = waitForPrivateWord(guest);
    const drawingNext = await guest.timeout(3_000).emitWithAck("game:word:choose", {
      gameId,
      word: secondWord,
      expectedStateVersion: guestSnapshotNext.stateVersion,
    });
    expect(drawingNext.ok).toBe(true);
    if (!drawingNext.ok) throw new Error(drawingNext.error.message);
    await privateNextWord;
    const roundResultsChat = await guest.timeout(3_000).emitWithAck("game:chat:send", {
      gameId,
      stateVersion: drawingNext.snapshot.stateVersion,
      message: "Great round, everyone!",
    });
    expect(roundResultsChat.ok && roundResultsChat.kind).toBe("chat");

    hints.length = 0;
    const deadline = drawingNext.snapshot.phaseEndsAt;
    if (deadline === null) throw new Error("The drawing deadline was not provided.");
    const scoresBeforeDeadline = { ...drawingNext.snapshot.scores };
    const timedOutSummaryPromise = waitForSummary(third);
    scheduler.now = deadline;
    const lateGuess = await third.timeout(3_000).emitWithAck("game:chat:send", {
      gameId,
      stateVersion: drawingNext.snapshot.stateVersion,
      message: secondWord,
    });
    expect(lateGuess.ok && lateGuess.kind).toBe("ignored");
    const timedOutSummary = await timedOutSummaryPromise;
    expect(timedOutSummary.completionReason).toBe("time_expired");
    expect(timedOutSummary.correctWord).toBe(secondWord);
    expect(application.gameSessionManager.getPublicSnapshot(roomId)?.phase).toBe("ROUND_RESULTS");
    expect(application.gameSessionManager.getPublicSnapshot(roomId)?.scores).toEqual(scoresBeforeDeadline);
    expect(hints).toEqual([]);
  });
});

function normalizeVisible(text: string, secret: string): boolean {
  return text.normalize("NFKC").toLocaleLowerCase("en").includes(secret.normalize("NFKC").toLocaleLowerCase("en"));
}
