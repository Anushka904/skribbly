/**
 * Extension point for Phase 5.
 * Phase 3 initializes scores to zero but deliberately does not award points.
 */
export interface ScoreAward {
  playerId: string;
  points: number;
  reason: "correct_guess" | "drawer_reward";
}
