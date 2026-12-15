import type { GameMode } from "@skribbly/contracts";
import type { TurnModePolicy } from "../state/GameState.js";

export function resolveTurnMode(
  gameMode: GameMode,
  _roundNumber: number,
  turnNumber: number,
): TurnModePolicy {
  if (gameMode === "normal") return "normal";
  if (gameMode === "hidden") return "hidden";
  return turnNumber % 2 === 1 ? "normal" : "hidden";
}
