import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  RoomSnapshot,
  ServerToClientEvents,
} from "@skribbly/contracts";
import { createApplicationServer, type SkribblyApplication } from "../src/app.js";

type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const makeProfile = (nickname: string) => ({
  nickname,
  avatarId: "sunny",
  language: "en" as const,
});

function waitForSnapshot(
  socket: TestSocket,
  predicate: (snapshot: RoomSnapshot) => boolean,
): Promise<RoomSnapshot> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("room:snapshot", listener);
      reject(new Error("Timed out waiting for the room snapshot."));
    }, 5_000);

    const listener = (snapshot: RoomSnapshot) => {
      if (!predicate(snapshot)) return;
      clearTimeout(timeout);
      socket.off("room:snapshot", listener);
      resolve(snapshot);
    };

    socket.on("room:snapshot", listener);
  });
}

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

describe("three-client room synchronization", () => {
  let application: SkribblyApplication;
  let url: string;
  let host: TestSocket;
  let guest: TestSocket;
  let thirdPlayer: TestSocket;
  let hostSessionToken = "";
  let hostPlayerId = "";
  let guestPlayerId = "";

  beforeAll(async () => {
    application = createApplicationServer({
      clientOrigin: "http://localhost:5173",
      hostReconnectGraceMs: 150,
      playerReconnectGraceMs: 1_500,
    });
    await new Promise<void>((resolve, reject) => {
      application.httpServer.once("error", reject);
      application.httpServer.listen(0, "127.0.0.1", resolve);
    });

    const address = application.httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("The room integration server did not expose a TCP port.");
    }
    url = "http://127.0.0.1:" + address.port;
    [host, guest, thirdPlayer] = await Promise.all([
      connectedClient(url),
      connectedClient(url),
      connectedClient(url),
    ]);
  });

  afterAll(async () => {
    host?.disconnect();
    guest?.disconnect();
    thirdPlayer?.disconnect();
    application.disposeSocketRuntime();
    await new Promise<void>((resolve) => application.io.close(() => resolve()));
  });

  it("creates, joins, synchronizes readiness/settings, rejects non-host updates and leaves", async () => {
    const created = await host.timeout(5_000).emitWithAck("room:create", {
      profile: makeProfile("DoodleHost"),
    });

    expect(created.ok).toBe(true);
    if (!created.ok || !created.room || !created.sessionToken || !created.playerId) {
      throw new Error("Host room creation did not return a room and a session.");
    }
    hostSessionToken = created.sessionToken;
    hostPlayerId = created.playerId;
    const customWords = ["amber comet", "marble teapot", "sleepy kiwi"];
    const initialWordSettings = await host.timeout(5_000).emitWithAck("room:settings:update", {
      settings: { customWords, customOnly: true, wordChoices: 3 },
    });
    expect(initialWordSettings.ok).toBe(true);
    if (initialWordSettings.ok) {
      expect(initialWordSettings.room?.settings.customWords).toEqual(customWords);
    }

    const roomCode = created.room.roomCode;
    expect(roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(created.room.players).toHaveLength(1);
    expect(created.room.players[0]?.isHost).toBe(true);

    const hostAfterGuest = waitForSnapshot(
      host,
      (snapshot) => snapshot.players.some((player) => player.nickname === "DoodleGuest"),
    );
    const guestJoined = await guest.timeout(5_000).emitWithAck("room:join", {
      roomCode: roomCode.toLowerCase(),
      profile: makeProfile("DoodleGuest"),
    });
    expect(guestJoined.ok).toBe(true);
    if (!guestJoined.ok || !guestJoined.room || !guestJoined.playerId) {
      throw new Error("The second player could not join the room.");
    }
    guestPlayerId = guestJoined.playerId;
    expect(guestJoined.room.settings.customWords).toEqual([]);
    expect(application.roomManager.getRoomSnapshotBySocket(host.id)?.settings.customWords).toEqual(customWords);
    const hostSnapshotTwo = await hostAfterGuest;
    expect(hostSnapshotTwo.settings.customWords).toEqual(customWords);
    expect(hostSnapshotTwo.playerCount).toBe(2);

    const guestAfterThird = waitForSnapshot(
      guest,
      (snapshot) => snapshot.players.some((player) => player.nickname === "DoodleThird"),
    );
    const thirdJoined = await thirdPlayer.timeout(5_000).emitWithAck("room:join", {
      roomCode,
      profile: makeProfile("DoodleThird"),
    });
    expect(thirdJoined.ok).toBe(true);
    const guestSnapshotThree = await guestAfterThird;
    expect(guestSnapshotThree.playerCount).toBe(3);
    expect(guestSnapshotThree.settings.customWords).toEqual([]);
    expect(guestSnapshotThree.players.map((player) => player.nickname)).toEqual([
      "DoodleHost",
      "DoodleGuest",
      "DoodleThird",
    ]);

    const hostAfterReady = waitForSnapshot(
      host,
      (snapshot) => snapshot.players.some((player) => player.playerId === guestPlayerId && player.ready),
    );
    const readyResult = await guest.timeout(5_000).emitWithAck("room:ready:set", { ready: true });
    expect(readyResult.ok).toBe(true);
    if (readyResult.ok) expect(readyResult.room?.settings.customWords).toEqual([]);
    const readySnapshot = await hostAfterReady;
    expect(readySnapshot.players.find((player) => player.playerId === guestPlayerId)?.ready).toBe(true);

    const thirdSettingsEvents: string[][] = [];
    thirdPlayer.on("room:settings:updated", (settings) => thirdSettingsEvents.push(settings.customWords));
    const thirdAfterSettings = waitForSnapshot(
      thirdPlayer,
      (snapshot) => snapshot.settings.rounds === 5,
    );
    const settingsResult = await host.timeout(5_000).emitWithAck("room:settings:update", {
      settings: { rounds: 5, drawingTime: 90, customWords },
    });
    expect(settingsResult.ok).toBe(true);
    if (settingsResult.ok) expect(settingsResult.room?.settings.customWords).toEqual(customWords);
    const settingsSnapshot = await thirdAfterSettings;
    expect(settingsSnapshot.settings.drawingTime).toBe(90);
    expect(settingsSnapshot.settings.customWords).toEqual([]);
    expect(thirdSettingsEvents.at(-1)).toEqual([]);

    const unauthorized = await guest.timeout(5_000).emitWithAck("room:settings:update", {
      settings: { rounds: 7 },
    });
    expect(unauthorized.ok).toBe(false);
    if (unauthorized.ok) throw new Error("A non-host settings update unexpectedly succeeded.");
    expect(unauthorized.error.code).toBe("NOT_HOST");

    const capacityChange = await host.timeout(5_000).emitWithAck("room:settings:update", {
      settings: { maximumPlayers: 2 },
    });
    expect(capacityChange.ok).toBe(false);
    if (!capacityChange.ok) expect(capacityChange.error.code).toBe("CAPACITY_BELOW_CURRENT");

    const hostAfterLeave = waitForSnapshot(host, (snapshot) => snapshot.playerCount === 2);
    const leaveResult = await thirdPlayer.timeout(5_000).emitWithAck("room:leave");
    expect(leaveResult.ok).toBe(true);
    if (leaveResult.ok) expect(leaveResult.room?.settings.customWords).toEqual([]);
    await hostAfterLeave;

    const finalSnapshot = application.roomManager.getRoomSnapshotBySocket(host.id);
    expect(finalSnapshot?.playerCount).toBe(2);
    expect(finalSnapshot?.players.some((player) => player.nickname === "DoodleThird")).toBe(false);
  });

  it("rejects invalid codes, full rooms and duplicate socket membership", async () => {
    const invalid = await thirdPlayer.timeout(5_000).emitWithAck("room:join", {
      roomCode: "O0I1",
      profile: makeProfile("InvalidCode"),
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe("INVALID_ROOM_CODE");

    const room = application.roomManager.getRoomSnapshotBySocket(host.id);
    expect(room).not.toBeNull();
    if (!room) return;

    const alreadyJoined = await guest.timeout(5_000).emitWithAck("room:join", {
      roomCode: room.roomCode,
      profile: makeProfile("Duplicate"),
    });
    expect(alreadyJoined.ok).toBe(false);
    if (!alreadyJoined.ok) expect(alreadyJoined.error.code).toBe("ALREADY_IN_ROOM");
  });

  it("transfers host after a real socket disconnect and restores the same player by session token", async () => {
    const beforeDisconnect = application.roomManager.getRoomSnapshotBySocket(host.id);
    expect(beforeDisconnect?.ownerPlayerId).toBe(hostPlayerId);

    const guestAfterPromotion = waitForSnapshot(
      guest,
      (snapshot) => snapshot.ownerPlayerId === guestPlayerId,
    );
    const hostChanged = new Promise<{ ownerPlayerId: string }>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Host transfer event was not received.")), 3_000);
      guest.once("room:host:changed", (payload) => {
        clearTimeout(timeout);
        resolve(payload);
      });
    });

    host.disconnect();

    const transferred = await hostChanged;
    expect(transferred.ownerPlayerId).toBe(guestPlayerId);
    const promotedSnapshot = await guestAfterPromotion;
    expect(promotedSnapshot.settings.customWords).toEqual(["amber comet", "marble teapot", "sleepy kiwi"]);

    const restored = createClient(url, {
      auth: { sessionToken: hostSessionToken },
      transports: ["websocket"],
      reconnection: false,
    }) as TestSocket;

    const restoredSnapshot = new Promise<RoomSnapshot>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Reconnected host did not receive a room snapshot.")), 3_000);
      restored.once("room:snapshot", (snapshot) => {
        clearTimeout(timeout);
        resolve(snapshot);
      });
    });
    await new Promise<void>((resolve, reject) => {
      restored.once("connect", resolve);
      restored.once("connect_error", reject);
    });

    const snapshot = await restoredSnapshot;
    expect(snapshot.ownerPlayerId).toBe(guestPlayerId);
    const hostPlayer = snapshot.players.find((player) => player.playerId === hostPlayerId);
    expect(hostPlayer?.nickname).toBe("DoodleHost");
    expect(hostPlayer?.connectionStatus).toBe("connected");
    expect(snapshot.playerCount).toBe(2);
    expect(snapshot.settings.customWords).toEqual([]);
    expect(application.roomManager.getRoomSnapshotBySocket(restored.id)?.ownerPlayerId).toBe(guestPlayerId);

    host = restored;
  });
});
