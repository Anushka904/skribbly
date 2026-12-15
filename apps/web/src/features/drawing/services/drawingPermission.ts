import type { GameSnapshot } from "@skribbly/contracts";

export function canPlayerDraw(
  isDrawer: boolean,
  phase: GameSnapshot["phase"],
  secondsRemaining: number | null,
): boolean {
  // The private word is presentation data, not drawing authorization.
  // The server remains authoritative and verifies the drawer and DRAWING phase.
  return isDrawer && phase === "DRAWING" && secondsRemaining !== 0;
}
