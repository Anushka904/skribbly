import { describe, expect, it } from "vitest";
import { GameChatManager } from "./GameChatManager.js";

describe("GameChatManager", () => {
  it("keeps only the latest bounded history", () => {
    const chat = new GameChatManager(() => 1_000, 2);
    const base = { gameId: "g", playerId: "p", nickname: "P", avatarId: "sunny", kind: "chat" as const, createdAt: 1_000 };
    chat.append({ ...base, messageId: "1", text: "one" });
    chat.append({ ...base, messageId: "2", text: "two" });
    chat.append({ ...base, messageId: "3", text: "three" });
    expect(chat.getHistory().map((item) => item.text)).toEqual(["two", "three"]);
  });

  it("rate limits each player independently and refills over time", () => {
    let now = 1_000;
    const chat = new GameChatManager(() => now, 50, 2, 1_000);
    expect(chat.allowMessage("a")).toBe(true);
    expect(chat.allowMessage("a")).toBe(true);
    expect(chat.allowMessage("a")).toBe(false);
    expect(chat.allowMessage("b")).toBe(true);
    now += 1_000;
    expect(chat.allowMessage("a")).toBe(true);
  });
});
