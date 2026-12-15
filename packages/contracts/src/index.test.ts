import { describe, expect, it } from "vitest";
import {
  pingRequestSchema,
  pongResponseSchema,
  roomSettingsSchema,
  roomSnapshotSchema,
  gameSnapshotSchema,
  gameChatSendRequestSchema,
  gameChatHistoryRequestSchema,
} from "./index.js";

describe("shared socket contracts", () => {
  it("accepts a valid ping request", () => {
    expect(pingRequestSchema.safeParse({
      clientSentAt: 1_765_000_000_000,
      nonce: "test-ping",
    }).success).toBe(true);
  });

  it("rejects malformed ping requests", () => {
    expect(pingRequestSchema.safeParse({
      clientSentAt: -1,
      nonce: "",
    }).success).toBe(false);
  });

  it("keeps full custom-only settings strict while allowing a redacted public room view", () => {
    const fullSettings = {
      maximumPlayers: 8,
      rounds: 2,
      drawingTime: 80,
      language: "en" as const,
      wordChoices: 3,
      hints: 2,
      gameMode: "normal" as const,
      customWords: ["amber comet", "marble teapot", "sleepy kiwi"],
      customOnly: true,
    };
    expect(roomSettingsSchema.safeParse(fullSettings).success).toBe(true);
    expect(roomSettingsSchema.safeParse({
      ...fullSettings,
      customWords: [],
    }).success).toBe(false);

    const redactedRoom = {
      roomId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      roomCode: "ABCD23",
      createdAt: 1_765_000_000_000,
      status: "waiting" as const,
      ownerPlayerId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      settings: { ...fullSettings, customWords: [] },
      players: [{
        playerId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        nickname: "Guest",
        avatarId: "sunny",
        connectionStatus: "connected" as const,
        ready: false,
        joinedAt: 1_765_000_000_000,
        isHost: true,
      }],
      playerCount: 1,
    };
    expect(roomSnapshotSchema.safeParse(redactedRoom).success).toBe(true);
  });

  it("rejects public game snapshots containing a revealed secret word", () => {
    const publicSnapshot = {
      gameId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      roomId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      phase: "ROUND_RESULTS" as const,
      roundNumber: 1,
      totalRounds: 2,
      turnNumber: 1,
      drawerPlayerId: null,
      phaseStartedAt: 1_765_000_000_000,
      phaseEndsAt: 1_765_000_003_000,
      stateVersion: 3,
      playerOrder: ["cccccccc-cccc-4ccc-8ccc-cccccccccccc"],
      scores: { "cccccccc-cccc-4ccc-8ccc-cccccccccccc": 0 },
      guessedPlayerIds: [],
      wordLength: null,
      maskedWord: null,
      turnMode: "normal" as const,
    };

    expect(gameSnapshotSchema.safeParse(publicSnapshot).success).toBe(true);
    expect(gameSnapshotSchema.safeParse({
      ...publicSnapshot,
      revealedWord: "amber comet",
    }).success).toBe(false);
  });

  it("accepts a valid pong response", () => {
    expect(pongResponseSchema.safeParse({
      clientSentAt: 1_765_000_000_000,
      nonce: "test-ping",
      serverTime: 1_765_000_000_050,
    }).success).toBe(true);
  });
});


describe("Phase 5 chat contracts", () => {
  it("accepts bounded chat submissions and rejects empty, oversized or extra fields", () => {
    const valid = {
      gameId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      stateVersion: 4,
      message: "Hello, doodlers!",
    };
    expect(gameChatSendRequestSchema.safeParse(valid).success).toBe(true);
    expect(gameChatSendRequestSchema.safeParse({ ...valid, message: " " }).success).toBe(false);
    expect(gameChatSendRequestSchema.safeParse({ ...valid, message: "x".repeat(201) }).success).toBe(false);
    expect(gameChatSendRequestSchema.safeParse({ ...valid, senderId: "forged" }).success).toBe(false);
    expect(gameChatSendRequestSchema.safeParse({ ...valid, stateVersion: -1 }).success).toBe(false);
  });

  it("validates game-scoped chat history requests", () => {
    expect(gameChatHistoryRequestSchema.safeParse({
      gameId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    }).success).toBe(true);
    expect(gameChatHistoryRequestSchema.safeParse({ gameId: "not-a-game" }).success).toBe(false);
  });
});
