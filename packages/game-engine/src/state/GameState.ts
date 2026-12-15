import type { GameMode } from "@skribbly/contracts";
import type { GamePhase } from "./GamePhase.js";

export type TurnModePolicy = "normal" | "hidden";

export interface GameState {
  gameId: string;
  roomId: string;
  phase: GamePhase;
  roundNumber: number;
  totalRounds: number;
  turnNumber: number;
  turnIndex: number;
  drawerPlayerId: string | null;
  phaseStartedAt: number | null;
  phaseEndsAt: number | null;
  stateVersion: number;
  playerOrder: string[];
  basePlayerOrder: string[];
  scores: Record<string, number>;
  guessedPlayerIds: string[];
  sourceGameMode: GameMode;
  turnMode: TurnModePolicy | null;
}
