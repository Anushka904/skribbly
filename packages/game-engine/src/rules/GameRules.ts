export const MINIMUM_GAME_PLAYERS = 2;
export const DEFAULT_WORD_SELECTION_MS = 15_000;
export const DEFAULT_ROUND_RESULTS_MS = 3_000;
export const DEFAULT_DRAWER_RECONNECT_GRACE_MS = 5_000;

export const GAME_TURN_NUMBERING = "One-based position in the current round's rotated player order." as const;
export const COMBINATION_MODE_RULE =
  "Combination mode alternates Normal and Hidden policies by turn: odd-numbered turns are Normal, even-numbered turns are Hidden." as const;
