import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  DrawingClearEvent,
  DrawingHistorySnapshot,
  DrawingStroke,
  DrawingStrokeCancelEvent,
  DrawingStrokeEndEvent,
  DrawingStrokeEvent,
  DrawingStrokePointsEvent,
  DrawingUndoEvent,
  GameSnapshot,
  GameWordOptionsEvent,
  ServerToClientEvents,
} from "@skribbly/contracts";
import {
  WordManager,
  type GameScheduler,
  type ScheduledTask,
} from "@skribbly/game-engine";
import { createApplicationServer, type SkribblyApplication } from "../src/app.js";
import { replayDrawingOperations } from "../src/modules/game/drawingHistory.js";

type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

class ManualScheduler implements GameScheduler {
  now = 1_000;
  private nextId = 1;
  private readonly tasks = new Map<number, { dueAt: number; callback: () => void }>();

  schedule(callback: () => void, delayMs: number): ScheduledTask {
    const id = this.nextId++;
    this.tasks.set(id, { dueAt: this.now + Math.max(0, delayMs), callback });
    return { cancel: () => this.tasks.delete(id) };
  }

  advanceBy(milliseconds: number): void {
    const target = this.now + milliseconds;
    while (true) {
      const due = [...this.tasks.entries()]
        .filter(([, task]) => task.dueAt <= target)
        .sort((left, right) => left[1].dueAt - right[1].dueAt || left[0] - right[0])[0];
      if (!due) break;
      const [id, task] = due;
      this.tasks.delete(id);
      this.now = task.dueAt;
      task.callback();
    }
    this.now = target;
  }
}

const profile = (nickname: string) => ({
  nickname,
  avatarId: "sunny",
  language: "en" as const,
});

function createSocket(url: string, sessionToken?: string): TestSocket {
  return createClient(url, {
    autoConnect: false,
    auth: sessionToken ? { sessionToken } : {},
    transports: ["websocket"],
    reconnection: false,
  }) as TestSocket;
}

function connectSocket(socket: TestSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
    socket.connect();
  });
}

function waitForEvent<T>(
  socket: TestSocket,
  event: keyof ServerToClientEvents,
  predicate: (payload: T) => boolean = () => true,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener as never);
      reject(new Error("Timed out waiting for " + String(event) + "."));
    }, 3_000);
    const listener = (payload: T) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, listener as never);
      resolve(payload);
    };
    socket.on(event, listener as never);
  });
}

function waitForWordOptions(socket: TestSocket): Promise<GameWordOptionsEvent> {
  return waitForEvent(socket, "game:word:options");
}

function waitForGameSnapshot(
  socket: TestSocket,
  predicate: (snapshot: GameSnapshot) => boolean,
): Promise<GameSnapshot> {
  return waitForEvent(socket, "game:snapshot", predicate);
}

function waitForHistory(socket: TestSocket): Promise<DrawingHistorySnapshot> {
  return waitForEvent(socket, "drawing:history:snapshot");
}

function waitForPresence(
  socket: TestSocket,
  playerId: string,
  status: "connected" | "disconnected",
): Promise<void> {
  return waitForEvent<{ playerId: string; status: "connected" | "disconnected" }>(
    socket,
    "presence:update",
    (payload) => payload.playerId === playerId && payload.status === status,
  ).then(() => undefined);
}

async function submitStroke(
  socket: TestSocket,
  input: {
    gameId: string;
    stateVersion: number;
    tool: "brush" | "eraser";
    color: string;
    width: number;
    point: { x: number; y: number; pressure?: number };
  },
): Promise<{ id: string; startSequence: number; endSequence: number; stroke: DrawingStroke }> {
  const id = randomUUID();
  const started = await socket.timeout(3_000).emitWithAck("drawing:stroke:start", {
    ...input,
    strokeId: id,
  });
  expect(started.ok).toBe(true);
  if (!started.ok || !started.stroke) throw new Error("The stroke start was not accepted.");

  const ended = await socket.timeout(3_000).emitWithAck("drawing:stroke:end", {
    gameId: input.gameId,
    stateVersion: input.stateVersion,
    strokeId: id,
  });
  expect(ended.ok).toBe(true);
  if (!ended.ok || !ended.stroke) throw new Error("The stroke end was not accepted.");

  return {
    id,
    startSequence: started.sequence,
    endSequence: ended.sequence,
    stroke: ended.stroke,
  };
}

describe("authoritative drawing protocol over three real Socket.IO clients", () => {
  let application: SkribblyApplication;
  let scheduler: ManualScheduler;
  let url: string;
  let host: TestSocket;
  let guest: TestSocket;
  let third: TestSocket;
  let reconnectedHost: TestSocket | undefined;
  let reconnectedThird: TestSocket | undefined;
  let hostId = "";
  let thirdId = "";
  let hostToken = "";
  let thirdToken = "";
  let gameId = "";
  let stateVersion = 0;

  beforeAll(async () => {
    scheduler = new ManualScheduler();
    application = createApplicationServer({
      clientOrigin: "http://localhost:5173",
      gameOptions: {
        now: () => scheduler.now,
        scheduler,
        wordSelectionMs: 2_000,
        roundResultsMs: 100,
        drawerReconnectGraceMs: 500,
        drawingDurationOverrideMs: 8_000,
        wordManager: new WordManager(() => 0),
        random: () => 0,
      },
    });
    await new Promise<void>((resolve, reject) => {
      application.httpServer.once("error", reject);
      application.httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = application.httpServer.address();
    if (!address || typeof address === "string") throw new Error("The integration server port is unavailable.");
    url = "http://127.0.0.1:" + address.port;

    host = createSocket(url);
    guest = createSocket(url);
    third = createSocket(url);
    await Promise.all([connectSocket(host), connectSocket(guest), connectSocket(third)]);
  });

  afterAll(async () => {
    host?.disconnect();
    guest?.disconnect();
    third?.disconnect();
    reconnectedHost?.disconnect();
    reconnectedThird?.disconnect();
    application.disposeSocketRuntime();
    await new Promise<void>((resolve) => application.io.close(() => resolve()));
  });

  it("synchronizes strokes, enforces drawer permissions, records undo/clear and restores reconnecting clients", async () => {
    const created = await host.timeout(3_000).emitWithAck("room:create", {
      profile: profile("CanvasHost"),
    });
    expect(created.ok).toBe(true);
    if (!created.ok || !created.room || !created.playerId || !created.sessionToken) {
      throw new Error("The drawing test room was not created.");
    }
    hostId = created.playerId;
    hostToken = created.sessionToken;

    const guestJoin = await guest.timeout(3_000).emitWithAck("room:join", {
      roomCode: created.room.roomCode,
      profile: profile("CanvasGuest"),
    });
    const thirdJoin = await third.timeout(3_000).emitWithAck("room:join", {
      roomCode: created.room.roomCode,
      profile: profile("CanvasThird"),
    });
    expect(guestJoin.ok).toBe(true);
    expect(thirdJoin.ok).toBe(true);
    if (!guestJoin.ok || !guestJoin.playerId || !thirdJoin.ok || !thirdJoin.playerId || !thirdJoin.sessionToken) {
      throw new Error("Three independent drawing players were not connected.");
    }
    thirdId = thirdJoin.playerId;
    thirdToken = thirdJoin.sessionToken;

    for (const client of [host, guest, third]) {
      const ready = await client.timeout(3_000).emitWithAck("room:ready:set", { ready: true });
      expect(ready.ok).toBe(true);
    }

    const optionsPromise = waitForWordOptions(host);
    const startedGame = await host.timeout(3_000).emitWithAck("game:start");
    expect(startedGame.ok).toBe(true);
    const options = await optionsPromise;
    const emptyHistoryOnHost = waitForHistory(host);
    const emptyHistoryOnGuest = waitForHistory(guest);
    const emptyHistoryOnThird = waitForHistory(third);

    const selected = await host.timeout(3_000).emitWithAck("game:word:choose", {
      gameId: options.gameId,
      word: options.choices[0],
      expectedStateVersion: options.stateVersion,
    });
    expect(selected.ok).toBe(true);
    if (!selected.ok) throw new Error(selected.error.message);
    gameId = selected.snapshot.gameId;
    stateVersion = selected.snapshot.stateVersion;
    expect(selected.snapshot.phase).toBe("DRAWING");

    const [initialHostHistory, initialGuestHistory, initialThirdHistory] = await Promise.all([
      emptyHistoryOnHost,
      emptyHistoryOnGuest,
      emptyHistoryOnThird,
    ]);
    for (const history of [initialHostHistory, initialGuestHistory, initialThirdHistory]) {
      expect(history.gameId).toBe(gameId);
      expect(history.sequence).toBe(0);
      expect(history.strokes).toEqual([]);
      expect(history.operations).toEqual([]);
    }

    // Simulate a lost in-memory drawing session while the game itself remains
    // in DRAWING. The next history request must repair the session on demand.
    const roomId = created.room.roomId;
    application.drawingSessionManager.onRoomClosed(roomId);
    const recoveredHistoryEvent = waitForHistory(host);
    const recoveredHistoryAck = await host.timeout(3_000).emitWithAck("drawing:history:request", { gameId });
    expect(recoveredHistoryAck.ok).toBe(true);
    if (!recoveredHistoryAck.ok) throw new Error(recoveredHistoryAck.error.message);
    expect(recoveredHistoryAck.history?.sequence).toBe(0);
    const recoveredHistory = await recoveredHistoryEvent;
    expect(recoveredHistory.gameId).toBe(gameId);
    expect(recoveredHistory.sequence).toBe(0);
    expect(application.drawingSessionManager.getHistory(roomId)?.sequence).toBe(0);

    const strokeId = randomUUID();
    const startedOnGuest = waitForEvent<DrawingStrokeEvent>(guest, "drawing:stroke");
    const startedOnThird = waitForEvent<DrawingStrokeEvent>(third, "drawing:stroke");
    const strokeStart = await host.timeout(3_000).emitWithAck("drawing:stroke:start", {
      gameId,
      stateVersion,
      strokeId,
      tool: "brush",
      color: "#E2534D",
      width: 0.01,
      point: { x: 0.1, y: 0.15, pressure: 0.5 },
    });
    expect(strokeStart.ok).toBe(true);
    if (!strokeStart.ok || !strokeStart.stroke) throw new Error("The drawer's stroke start failed.");
    expect(strokeStart.sequence).toBe(1);
    expect((await startedOnGuest).stroke.id).toBe(strokeId);
    expect((await startedOnThird).stroke.id).toBe(strokeId);

    const unauthorizedStart = await guest.timeout(3_000).emitWithAck("drawing:stroke:start", {
      gameId,
      stateVersion,
      strokeId: randomUUID(),
      tool: "brush",
      color: "#34332F",
      width: 0.01,
      point: { x: 0.2, y: 0.2 },
    });
    expect(unauthorizedStart.ok).toBe(false);
    if (!unauthorizedStart.ok) expect(unauthorizedStart.error.code).toBe("DRAWING_NOT_DRAWER");

    const invalidPayload = await host.timeout(3_000).emitWithAck(
      "drawing:stroke:points",
      {
        gameId,
        stateVersion,
        strokeId,
        batchIndex: 0,
        points: [{ x: 1.01, y: 0.3 }],
      } as never,
    );
    expect(invalidPayload.ok).toBe(false);
    if (!invalidPayload.ok) expect(invalidPayload.error.code).toBe("DRAWING_INVALID_PAYLOAD");

    const outOfOrder = await host.timeout(3_000).emitWithAck("drawing:stroke:points", {
      gameId,
      stateVersion,
      strokeId,
      batchIndex: 1,
      points: [{ x: 0.2, y: 0.25 }],
    });
    expect(outOfOrder.ok).toBe(false);
    if (!outOfOrder.ok) expect(outOfOrder.error.code).toBe("DRAWING_OUT_OF_ORDER");

    const pointBatch = {
      gameId,
      stateVersion,
      strokeId,
      batchIndex: 0,
      points: [{ x: 0.2, y: 0.25 }, { x: 0.3, y: 0.4 }, { x: 0.45, y: 0.5 }],
    };
    const pointsOnGuest = waitForEvent<DrawingStrokePointsEvent>(guest, "drawing:stroke:points");
    const pointsOnThird = waitForEvent<DrawingStrokePointsEvent>(third, "drawing:stroke:points");
    const pointsAccepted = await host.timeout(3_000).emitWithAck("drawing:stroke:points", pointBatch);
    expect(pointsAccepted.ok).toBe(true);
    if (!pointsAccepted.ok) throw new Error(pointsAccepted.error.message);
    expect(pointsAccepted.sequence).toBe(2);
    expect((await pointsOnGuest).points).toHaveLength(3);
    expect((await pointsOnThird).points).toHaveLength(3);

    const duplicateBatch = await host.timeout(3_000).emitWithAck("drawing:stroke:points", pointBatch);
    expect(duplicateBatch.ok).toBe(true);
    if (duplicateBatch.ok) {
      expect(duplicateBatch.duplicate).toBe(true);
      expect(duplicateBatch.sequence).toBe(pointsAccepted.sequence);
    }

    const changedDuplicate = await host.timeout(3_000).emitWithAck("drawing:stroke:points", {
      ...pointBatch,
      points: [{ x: 0.22, y: 0.25 }],
    });
    expect(changedDuplicate.ok).toBe(false);
    if (!changedDuplicate.ok) expect(changedDuplicate.error.code).toBe("DRAWING_DUPLICATE_EVENT");

    const endedOnGuest = waitForEvent<DrawingStrokeEndEvent>(guest, "drawing:stroke:end");
    const endedOnThird = waitForEvent<DrawingStrokeEndEvent>(third, "drawing:stroke:end");
    const strokeEnd = await host.timeout(3_000).emitWithAck("drawing:stroke:end", {
      gameId,
      stateVersion,
      strokeId,
    });
    expect(strokeEnd.ok).toBe(true);
    if (!strokeEnd.ok || !strokeEnd.stroke) throw new Error("The stroke could not be finalized.");
    expect(strokeEnd.sequence).toBe(3);
    expect((await endedOnGuest).strokeId).toBe(strokeId);
    expect((await endedOnThird).strokeId).toBe(strokeId);
    expect(strokeEnd.stroke.points).toHaveLength(4);
    const duplicateEnd = await host.timeout(3_000).emitWithAck("drawing:stroke:end", {
      gameId,
      stateVersion,
      strokeId,
    });
    expect(duplicateEnd.ok).toBe(true);
    if (duplicateEnd.ok) {
      expect(duplicateEnd.duplicate).toBe(true);
      expect(duplicateEnd.sequence).toBe(strokeEnd.sequence);
    }

    const wrongGame = await host.timeout(3_000).emitWithAck("drawing:undo", {
      gameId: randomUUID(),
      stateVersion,
    });
    expect(wrongGame.ok).toBe(false);
    if (!wrongGame.ok) expect(wrongGame.error.code).toBe("DRAWING_GAME_NOT_FOUND");

    const initialHistory = application.drawingSessionManager.getHistory(created.room.roomId);
    expect(initialHistory?.strokes).toHaveLength(1);
    expect(initialHistory?.strokes[0]?.ended).toBe(true);
    expect(initialHistory?.operations.map((operation) => operation.sequence)).toEqual([1, 2, 3]);
    if (initialHistory) {
      expect(replayDrawingOperations(initialHistory.operations)).toEqual(initialHistory.strokes);
    }

    const guestUndo = await guest.timeout(3_000).emitWithAck("drawing:undo", { gameId, stateVersion });
    expect(guestUndo.ok).toBe(false);
    if (!guestUndo.ok) expect(guestUndo.error.code).toBe("DRAWING_NOT_DRAWER");
    const guestClear = await guest.timeout(3_000).emitWithAck("drawing:clear", { gameId, stateVersion });
    expect(guestClear.ok).toBe(false);
    if (!guestClear.ok) expect(guestClear.error.code).toBe("DRAWING_NOT_DRAWER");

    const undoOnGuest = waitForEvent<DrawingUndoEvent>(guest, "drawing:undo");
    const undoOnThird = waitForEvent<DrawingUndoEvent>(third, "drawing:undo");
    const undone = await host.timeout(3_000).emitWithAck("drawing:undo", { gameId, stateVersion });
    expect(undone.ok).toBe(true);
    if (!undone.ok) throw new Error(undone.error.message);
    expect(undone.sequence).toBe(4);
    expect((await undoOnGuest).targetStrokeId).toBe(strokeId);
    expect((await undoOnThird).targetStrokeId).toBe(strokeId);
    expect(application.drawingSessionManager.getHistory(created.room.roomId)?.strokes).toEqual([]);

    const eraserStroke = await submitStroke(host, {
      gameId,
      stateVersion,
      tool: "eraser",
      color: "#34332F",
      width: 0.02,
      point: { x: 0.5, y: 0.5 },
    });
    expect(eraserStroke.endSequence).toBeGreaterThan(eraserStroke.startSequence);
    const undoEraser = await host.timeout(3_000).emitWithAck("drawing:undo", { gameId, stateVersion });
    expect(undoEraser.ok).toBe(true);
    expect(application.drawingSessionManager.getHistory(created.room.roomId)?.strokes).toEqual([]);

    await submitStroke(host, {
      gameId,
      stateVersion,
      tool: "brush",
      color: "#4F9BC8",
      width: 0.008,
      point: { x: 0.3, y: 0.4 },
    });
    const clearOnGuest = waitForEvent<DrawingClearEvent>(guest, "drawing:clear");
    const clearOnThird = waitForEvent<DrawingClearEvent>(third, "drawing:clear");
    const cleared = await host.timeout(3_000).emitWithAck("drawing:clear", { gameId, stateVersion });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) throw new Error(cleared.error.message);
    expect((await clearOnGuest).sequence).toBe(cleared.sequence);
    expect((await clearOnThird).sequence).toBe(cleared.sequence);
    const afterClear = application.drawingSessionManager.getHistory(created.room.roomId);
    expect(afterClear?.strokes).toEqual([]);
    expect(afterClear?.operations.at(-1)?.type).toBe("clear");
    if (afterClear) expect(replayDrawingOperations(afterClear.operations)).toEqual(afterClear.strokes);

    const undoClear = await host.timeout(3_000).emitWithAck("drawing:undo", { gameId, stateVersion });
    expect(undoClear.ok).toBe(false);
    if (!undoClear.ok) expect(undoClear.error.code).toBe("DRAWING_NOTHING_TO_UNDO");

    const postClearStroke = await submitStroke(host, {
      gameId,
      stateVersion,
      tool: "brush",
      color: "#61A76F",
      width: 0.01,
      point: { x: 0.65, y: 0.6 },
    });
    const undoPostClear = await host.timeout(3_000).emitWithAck("drawing:undo", { gameId, stateVersion });
    expect(undoPostClear.ok).toBe(true);
    expect(application.drawingSessionManager.getHistory(created.room.roomId)?.strokes).toEqual([]);
    expect(postClearStroke.endSequence).toBeLessThan(undoPostClear.ok ? undoPostClear.sequence : -1);

    const partialToClearId = randomUUID();
    const cancelFromClearOnGuest = waitForEvent<DrawingStrokeCancelEvent>(
      guest,
      "drawing:stroke:cancel",
      (event) => event.strokeId === partialToClearId,
    );
    const clearFromActiveOnGuest = waitForEvent<DrawingClearEvent>(guest, "drawing:clear");
    const activeForClear = await host.timeout(3_000).emitWithAck("drawing:stroke:start", {
      gameId,
      stateVersion,
      strokeId: partialToClearId,
      tool: "brush",
      color: "#34332F",
      width: 0.01,
      point: { x: 0.4, y: 0.4 },
    });
    expect(activeForClear.ok).toBe(true);
    const clearActive = await host.timeout(3_000).emitWithAck("drawing:clear", { gameId, stateVersion });
    expect(clearActive.ok).toBe(true);
    expect((await cancelFromClearOnGuest).reason).toBe("stroke-interrupted");
    expect((await clearFromActiveOnGuest).sequence).toBe(clearActive.ok ? clearActive.sequence : -1);
    expect(application.drawingSessionManager.getHistory(created.room.roomId)?.activeStrokeId).toBeNull();
    expect(application.drawingSessionManager.getHistory(created.room.roomId)?.strokes).toEqual([]);

    const retainedStroke = await submitStroke(host, {
      gameId,
      stateVersion,
      tool: "brush",
      color: "#4F9BC8",
      width: 0.008,
      point: { x: 0.6, y: 0.7 },
    });
    expect(retainedStroke.stroke.ended).toBe(true);
    const preReconnectHistory = application.drawingSessionManager.getHistory(created.room.roomId);
    expect(preReconnectHistory?.strokes.map((stroke) => stroke.id)).toContain(retainedStroke.id);
    expect(preReconnectHistory?.operations.at(-1)?.sequence).toBe(preReconnectHistory?.sequence);

    const partialStrokeId = randomUUID();
    const partialStartedOnGuest = waitForEvent<DrawingStrokeEvent>(guest, "drawing:stroke");
    const partialStart = await host.timeout(3_000).emitWithAck("drawing:stroke:start", {
      gameId,
      stateVersion,
      strokeId: partialStrokeId,
      tool: "brush",
      color: "#34332F",
      width: 0.01,
      point: { x: 0.05, y: 0.05 },
    });
    expect(partialStart.ok).toBe(true);
    expect((await partialStartedOnGuest).stroke.id).toBe(partialStrokeId);

    const cancelOnGuest = waitForEvent<DrawingStrokeCancelEvent>(
      guest,
      "drawing:stroke:cancel",
      (event) => event.strokeId === partialStrokeId,
    );
    const cancelOnThird = waitForEvent<DrawingStrokeCancelEvent>(
      third,
      "drawing:stroke:cancel",
      (event) => event.strokeId === partialStrokeId,
    );
    const hostDisconnected = waitForPresence(guest, hostId, "disconnected");
    host.disconnect();
    await hostDisconnected;
    expect((await cancelOnGuest).reason).toBe("drawer-disconnected");
    expect((await cancelOnThird).reason).toBe("drawer-disconnected");

    const afterDisconnectHistory = application.drawingSessionManager.getHistory(created.room.roomId);
    expect(afterDisconnectHistory?.activeStrokeId).toBeNull();
    expect(afterDisconnectHistory?.strokes.map((stroke) => stroke.id)).toEqual([retainedStroke.id]);
    expect(afterDisconnectHistory?.operations.at(-1)?.type).toBe("stroke:cancel");
    if (afterDisconnectHistory) {
      expect(replayDrawingOperations(afterDisconnectHistory.operations)).toEqual(afterDisconnectHistory.strokes);
    }

    reconnectedHost = createSocket(url, hostToken);
    const restoredHostHistoryPromise = waitForHistory(reconnectedHost);
    await connectSocket(reconnectedHost);
    const restoredHostHistory = await restoredHostHistoryPromise;
    expect(restoredHostHistory.strokes.map((stroke) => stroke.id)).toContain(retainedStroke.id);
    expect(restoredHostHistory.strokes.map((stroke) => stroke.id)).not.toContain(partialStrokeId);
    host = reconnectedHost;

    const guestPresencePromise = waitForPresence(guest, thirdId, "disconnected");
    third.disconnect();
    await guestPresencePromise;
    reconnectedThird = createSocket(url, thirdToken);
    const restoredThirdHistoryPromise = waitForHistory(reconnectedThird);
    await connectSocket(reconnectedThird);
    const restoredThirdHistory = await restoredThirdHistoryPromise;
    expect(restoredThirdHistory.gameId).toBe(gameId);
    expect(restoredThirdHistory.strokes.map((stroke) => stroke.id)).toContain(retainedStroke.id);

    const historyAck = await reconnectedThird.timeout(3_000).emitWithAck(
      "drawing:history:request",
      { gameId },
    );
    expect(historyAck.ok).toBe(true);
    if (historyAck.ok) {
      expect(historyAck.history?.sequence).toBe(restoredThirdHistory.sequence);
      expect(historyAck.history?.strokes.map((stroke) => stroke.id)).toContain(retainedStroke.id);
    }

    const resultsPromise = waitForGameSnapshot(host, (snapshot) => snapshot.phase === "ROUND_RESULTS");
    scheduler.advanceBy(8_000);
    const results = await resultsPromise;
    expect(results.phase).toBe("ROUND_RESULTS");

    const lateStart = await host.timeout(3_000).emitWithAck("drawing:stroke:start", {
      gameId,
      stateVersion,
      strokeId: randomUUID(),
      tool: "brush",
      color: "#34332F",
      width: 0.01,
      point: { x: 0.1, y: 0.1 },
    });
    expect(lateStart.ok).toBe(false);
    if (!lateStart.ok) expect(lateStart.error.code).toBe("DRAWING_NOT_ACTIVE");

    const nextOptionsPromise = waitForWordOptions(guest);
    scheduler.advanceBy(100);
    const nextOptions = await nextOptionsPromise;
    const nextTurnBlankHistoryPromise = waitForHistory(guest);
    const guestSelected = await guest.timeout(3_000).emitWithAck("game:word:choose", {
      gameId,
      word: nextOptions.choices[0],
      expectedStateVersion: nextOptions.stateVersion,
    });
    expect(guestSelected.ok).toBe(true);
    if (!guestSelected.ok) throw new Error(guestSelected.error.message);
    const blankHistory = await nextTurnBlankHistoryPromise;
    expect(blankHistory.turnNumber).toBe(guestSelected.snapshot.turnNumber);
    expect(blankHistory.sequence).toBe(0);
    expect(blankHistory.strokes).toEqual([]);
    expect(blankHistory.operations).toEqual([]);

    const previousDrawerAttempt = await host.timeout(3_000).emitWithAck("drawing:stroke:start", {
      gameId,
      stateVersion: guestSelected.snapshot.stateVersion,
      strokeId: randomUUID(),
      tool: "brush",
      color: "#34332F",
      width: 0.01,
      point: { x: 0.2, y: 0.2 },
    });
    expect(previousDrawerAttempt.ok).toBe(false);
    if (!previousDrawerAttempt.ok) expect(previousDrawerAttempt.error.code).toBe("DRAWING_NOT_DRAWER");
  }, 25_000);
});
