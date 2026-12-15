export const GAME_PHASES = [
  "WAITING",
  "WORD_SELECTION",
  "DRAWING",
  "ROUND_RESULTS",
  "GAME_OVER",
] as const;

export type GamePhase = (typeof GAME_PHASES)[number];
