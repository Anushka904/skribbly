import { describe, expect, it } from "vitest";
import { RoomManager } from "../src/modules/rooms/RoomManager.js";

const profile = (nickname: string) => ({
  nickname,
  avatarId: "sunny",
  language: "en" as const,
});

describe("RoomManager", () => {
  it("retries room-code collisions and produces unique readable codes", () => {
    const codes = ["ABCD23", "ABCD23", "EFGH24"];
    let index = 0;
    const manager = new RoomManager(() => codes[index++] ?? "JKLM25");

    const first = manager.createRoom("socket-a", profile("First"));
    const second = manager.createRoom("socket-b", profile("Second"));

    expect(first.ok && first.room?.roomCode).toBe("ABCD23");
    expect(second.ok && second.room?.roomCode).toBe("EFGH24");
  });

  it("validates room capacity, host permissions and custom word settings", () => {
    const manager = new RoomManager();
    const created = manager.createRoom("host", profile("Host"));
    if (!created.ok || !created.room) throw new Error("Room creation failed.");

    const capacity = manager.updateSettings("host", { maximumPlayers: 2 });
    expect(capacity.ok).toBe(true);

    const joined = manager.joinRoom("guest", created.room.roomCode.toLowerCase(), profile("Guest"));
    expect(joined.ok).toBe(true);

    const full = manager.joinRoom("third", created.room.roomCode, profile("Third"));
    expect(full.ok).toBe(false);
    if (!full.ok) expect(full.error.code).toBe("ROOM_FULL");

    const denied = manager.updateSettings("guest", { rounds: 5 });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe("NOT_HOST");

    const invalidCustomOnly = manager.updateSettings("host", { customOnly: true });
    expect(invalidCustomOnly.ok).toBe(false);
    if (!invalidCustomOnly.ok) expect(invalidCustomOnly.error.code).toBe("INVALID_SETTINGS");

    const validCustom = manager.updateSettings("host", {
      customWords: ["mango", "bicycle"],
      customOnly: true,
      wordChoices: 2,
    });
    expect(validCustom.ok).toBe(true);
    if (validCustom.ok) {
      expect(validCustom.room?.settings.customOnly).toBe(true);
      expect(validCustom.room?.settings.customWords).toEqual(["mango", "bicycle"]);
    }
  });

  it("clears readiness on disconnect, transfers host and resumes the server-issued session", () => {
    const manager = new RoomManager();
    const created = manager.createRoom("host-socket", profile("Host"));
    if (!created.ok || !created.room || !created.sessionToken) {
      throw new Error("Room creation failed.");
    }

    const joined = manager.joinRoom("guest-socket", created.room.roomCode, profile("Guest"));
    if (!joined.ok || !joined.room || !joined.playerId) throw new Error("Join failed.");
    manager.setReady("guest-socket", true);

    const disconnected = manager.disconnectPlayer("host-socket");
    expect(disconnected?.wasHost).toBe(true);
    expect(disconnected?.room.players.find((player) => player.nickname === "Host")?.connectionStatus).toBe("disconnected");

    const transferred = manager.transferHostIfDisconnected(
      created.room.roomId,
      created.playerId ?? "",
    );
    expect(transferred?.ownerPlayerId).toBe(joined.playerId);

    const resumed = manager.resumeSession(created.sessionToken, "host-socket-new");
    expect(resumed?.playerId).toBe(created.playerId);
    expect(resumed?.room.players.find((player) => player.nickname === "Host")?.connectionStatus).toBe("connected");
    expect(resumed?.room.ownerPlayerId).toBe(joined.playerId);
  });

  it("removes expired disconnected players and closes an empty room", () => {
    const manager = new RoomManager();
    const created = manager.createRoom("only-player", profile("Solo"));
    if (!created.ok || !created.room) throw new Error("Room creation failed.");

    const disconnected = manager.disconnectPlayer("only-player");
    expect(disconnected).not.toBeNull();

    const removed = manager.removeExpiredPlayer(created.room.roomId, created.playerId ?? "");
    expect(removed?.closed).toBe(true);
    expect(removed?.room).toBeNull();

    const joinedAfterExpiry = manager.joinRoom("new-player", created.room.roomCode, profile("New"));
    expect(joinedAfterExpiry.ok).toBe(false);
    if (!joinedAfterExpiry.ok) expect(joinedAfterExpiry.error.code).toBe("ROOM_NOT_FOUND");
  });
});
