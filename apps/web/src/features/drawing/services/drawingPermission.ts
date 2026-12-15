import type { GameSnapshot } from "@skribbly/contracts";

export function canPlayerDraw(
  isDrawer: boolean,
  phase: GameSnapshot["phase"],
  _secondsRemaining: number | null,
): boolean {
  // The client clock is only a display hint. It can drift or reach zero before
  // the authoritative game snapshot changes, so it must not disable input.
  // The server validates DRAWING phase, drawer identity and the real deadline.
  return isDrawer && phase === "DRAWING";
}
