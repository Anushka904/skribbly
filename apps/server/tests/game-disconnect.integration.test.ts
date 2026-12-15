import { afterAll, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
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

type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

class ManualScheduler implements GameScheduler {
  now = 1_000;
  private nextId = 1;
  private readonly tasks = new Map<number, {
    id: number;
    dueAt: number;
    callback: () => void;
    cancelled: boolean;
  }>();

  schedule(callback: () => void, delayMs: number): ScheduledTask {
    const task = {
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

function connectedSocket(socket: TestSocket): Promise<void> {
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
      reject(new Error("Timed out waiting for a game snapshot."));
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

function waitForPresence(
  socket: TestSocket,
  playerId: string,
  status: "connected" | "disconnected",
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("presence:update", listener);
      reject(new Error("Timed out waiting for the player's presence update."));
    }, 3_000);
    const listener = (payload: { playerId: string; status: "connected" | "disconnected" }) => {
      if (payload.playerId !== playerId || payload.status !== status) return;
      clearTimeout(timeout);
      socket.off("presence:update", listener);
      resolve();
    };
    socket.on("presence:update", listener);
  });
}

function waitForPrivateOptions(socket: TestSocket): Promise<GameWordOptionsEvent> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("game:word:options", listener);
      reject(new Error("The reconnected drawer did not receive their options."));
    }, 3_000);
    const listener = (payload: GameWordOptionsEvent) => {
      clearTimeout(timeout);
      socket.off("game:word:options", listener);
      resolve(payload);
    };
    socket.on("game:word:options", listener);
  });
}

describe("drawer reconnect grace over real Socket.IO", () => {
  let application: SkribblyApplication | undefined;
  let host: TestSocket | undefined;
  let guest: TestSocket | undefined;
  let third: TestSocket | undefined;
  let restoredHost: TestSocket | undefined;

  afterAll(async () => {
    host?.disconnect();
    guest?.disconnect();
    third?.disconnect();
    restoredHost?.disconnect();
    if (!application) return;
    application.disposeSocketRuntime();
    await new Promise<void>((resolve) => application?.io.close(() => resolve()));
  });

  it("preserves the drawer when they reconnect in time, otherwise skips them safely", async () => {
    const scheduler = new ManualScheduler();
    application = createApplicationServer({
      clientOrigin: "http://localhost:5173",
      hostReconnectGraceMs: 500,
      playerReconnectGraceMs: 60_000,
      gameOptions: {
        now: () => scheduler.now,
        scheduler,
        wordSelectionMs: 2_000,
        roundResultsMs: 100,
        drawerReconnectGraceMs: 75,
        wordManager: new WordManager(() => 0),
      },
    });
    await new Promise<void>((resolve, reject) => {
      application?.httpServer.once("error", reject);
      application?.httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = application.httpServer.address();
    if (!address || typeof address === "string") throw new Error("Server port unavailable.");
    const url = "http://127.0.0.1:" + address.port;

    host = createClient(url, { transports: ["websocket"], reconnection: false }) as TestSocket;
    guest = createClient(url, { transports: ["websocket"], reconnection: false }) as TestSocket;
    third = createClient(url, { transports: ["websocket"], reconnection: false }) as TestSocket;
    await Promise.all([connectedSocket(host), connectedSocket(guest), connectedSocket(third)]);

    const created = await host.timeout(3_000).emitWithAck("room:create", {
      profile: profile("GraceHost"),
    });
    if (!created.ok || !created.room || !created.playerId || !created.sessionToken) {
      throw new Error("Host room creation failed.");
    }
    const hostId = created.playerId;
    const token = created.sessionToken;

    const guestJoin = await guest.timeout(3_000).emitWithAck("room:join", {
      roomCode: created.room.roomCode,
      profile: profile("GraceGuest"),
    });
    const thirdJoin = await third.timeout(3_000).emitWithAck("room:join", {
      roomCode: created.room.roomCode,
      profile: profile("GraceThird"),
    });
    if (!guestJoin.ok || !guestJoin.playerId || !thirdJoin.ok) {
      throw new Error("The other players could not join.");
    }

    for (const socket of [host, guest, third]) {
      const ready = await socket.timeout(3_000).emitWithAck("room:ready:set", { ready: true });
      expect(ready.ok).toBe(true);
    }

    const initialOptions = waitForPrivateOptions(host);
    const started = await host.timeout(3_000).emitWithAck("game:start");
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error(started.error.message);
    expect((await initialOptions).choices.length).toBeGreaterThan(1);

    const firstDisconnectProcessed = waitForPresence(guest, hostId, "disconnected");
    host.disconnect();
    await firstDisconnectProcessed;
    scheduler.advanceBy(30);

    restoredHost = createClient(url, {
      auth: { sessionToken: token },
      transports: ["websocket"],
      reconnection: false,
    }) as TestSocket;
    const restoredStatePromise = waitForSnapshot(
      restoredHost,
      (snapshot) => snapshot.phase === "WORD_SELECTION" && snapshot.drawerPlayerId === hostId,
    );
    const restoredOptionsPromise = waitForPrivateOptions(restoredHost);
    await connectedSocket(restoredHost);

    const [restoredState, restoredOptions] = await Promise.all([
      restoredStatePromise,
      restoredOptionsPromise,
    ]);
    expect(restoredState.drawerPlayerId).toBe(hostId);
    expect(restoredOptions.choices.length).toBeGreaterThan(1);

    const beforeSkipVersion = restoredState.stateVersion;
    const secondDisconnectProcessed = waitForPresence(guest, hostId, "disconnected");
    restoredHost.disconnect();
    await secondDisconnectProcessed;
    const guestAfterSkip = waitForSnapshot(
      guest,
      (snapshot) => snapshot.phase === "WORD_SELECTION"
        && snapshot.drawerPlayerId === guestJoin.playerId
        && snapshot.stateVersion > beforeSkipVersion,
    );
    scheduler.advanceBy(75);
    scheduler.advanceBy(0);

    const next = await guestAfterSkip;
    expect(next.drawerPlayerId).toBe(guestJoin.playerId);
    expect(next.phase).toBe("WORD_SELECTION");
    expect(next.playerOrder).toEqual([hostId, guestJoin.playerId, thirdJoin.ok ? thirdJoin.playerId : ""]);
  });
});
