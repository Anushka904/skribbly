import type { GameChatMessage } from "@skribbly/contracts";

interface RateBucket {
  tokens: number;
  updatedAt: number;
}

/** Bounded, in-memory chat history and per-player token-bucket limiter for one game. */
export class GameChatManager {
  private readonly messages: GameChatMessage[] = [];
  private readonly buckets = new Map<string, RateBucket>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly historyLimit = 50,
    private readonly capacity = 6,
    private readonly refillIntervalMs = 1_500,
  ) {}

  allowMessage(playerId: string, at = this.now()): boolean {
    const bucket = this.buckets.get(playerId) ?? { tokens: this.capacity, updatedAt: at };
    const elapsed = Math.max(0, at - bucket.updatedAt);
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsed / this.refillIntervalMs);
    bucket.updatedAt = at;
    if (bucket.tokens < 1) {
      this.buckets.set(playerId, bucket);
      return false;
    }
    bucket.tokens -= 1;
    this.buckets.set(playerId, bucket);
    return true;
  }

  append(message: GameChatMessage): void {
    this.messages.push(message);
    if (this.messages.length > this.historyLimit) {
      this.messages.splice(0, this.messages.length - this.historyLimit);
    }
  }

  getHistory(): GameChatMessage[] {
    return this.messages.map((message) => ({ ...message }));
  }

  removePlayer(playerId: string): void {
    this.buckets.delete(playerId);
  }

  clear(): void {
    this.messages.length = 0;
    this.buckets.clear();
  }
}
