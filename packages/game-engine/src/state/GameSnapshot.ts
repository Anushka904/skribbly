import type { TurnModePolicy, GameState } from "./GameState.js";
import type { GamePhase } from "./GamePhase.js";

export interface GameSnapshot {
  gameId: string;
  roomId: string;
  phase: GamePhase;
  roundNumber: number;
  totalRounds: number;
  turnNumber: number;
  drawerPlayerId: string | null;
  phaseStartedAt: number | null;
  phaseEndsAt: number | null;
  stateVersion: number;
  playerOrder: string[];
  scores: Record<string, number>;
  guessedPlayerIds: string[];
  wordLength: number | null;
  maskedWord: string | null;
  turnMode: TurnModePolicy | null;
  revealedWord: string | null;
}

export function toPublicGameSnapshot(
  state: GameState,
  secretWord: string | null,
): GameSnapshot {
  const mayReveal = state.phase === "ROUND_RESULTS" || state.phase === "GAME_OVER";
  const wordLength = secretWord?.length ?? null;

  return {
    gameId: state.gameId,
    roomId: state.roomId,
    phase: state.phase,
    roundNumber: state.roundNumber,
    totalRounds: state.totalRounds,
    turnNumber: state.turnNumber,
    drawerPlayerId: state.drawerPlayerId,
    phaseStartedAt: state.phaseStartedAt,
    phaseEndsAt: state.phaseEndsAt,
    stateVersion: state.stateVersion,
    playerOrder: [...state.playerOrder],
    scores: { ...state.scores },
    guessedPlayerIds: [...state.guessedPlayerIds],
    wordLength,
    maskedWord: secretWord && !mayReveal ? Array.from(secretWord).map(() => "＿").join(" ") : null,
    turnMode: state.turnMode,
    revealedWord: mayReveal ? secretWord : null,
  };
}
