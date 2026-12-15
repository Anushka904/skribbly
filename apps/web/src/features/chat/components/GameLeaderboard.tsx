import type { RoomPlayer } from "@skribbly/contracts";
import { motion, useReducedMotion } from "motion/react";
import { getMotionTransition } from "@/lib/motion";
import { AVATARS } from "@/types/avatar";
import { useGameStore } from "@/stores/gameStore";

interface GameLeaderboardProps {
  players: RoomPlayer[];
  drawerPlayerId: string | null;
}

export function GameLeaderboard({ players, drawerPlayerId }: GameLeaderboardProps) {
  const snapshot = useGameStore((state) => state.snapshot);
  const liveEntries = useGameStore((state) => state.leaderboard);
  const reduceMotion = Boolean(useReducedMotion());
  if (!snapshot) return null;

  const entries = liveEntries.length > 0
    ? liveEntries
    : players
      .filter((player) => Object.hasOwn(snapshot.scores, player.playerId))
      .map((player) => ({
        playerId: player.playerId,
        nickname: player.nickname,
        avatarId: player.avatarId,
        score: snapshot.scores[player.playerId] ?? 0,
        guessedCorrectly: snapshot.guessedPlayerIds.includes(player.playerId),
        isDrawer: player.playerId === drawerPlayerId,
        rank: 0,
      }))
      .sort((left, right) => right.score - left.score);

  let lastScore: number | null = null;
  let rank = 0;
  return (
    <section className="game-leaderboard" aria-label="Live leaderboard">
      <header className="game-leaderboard__header">
        <div>
          <span className="section-kicker">THE SCOREBOARD</span>
          <strong>Leaderboard</strong>
        </div>
        <span aria-hidden="true">🏆</span>
      </header>
      <ol className="game-leaderboard__list">
        {entries.map((entry, index) => {
          const avatar = AVATARS.find((item) => item.id === entry.avatarId) ?? AVATARS[0];
          const currentRank = liveEntries.length > 0 ? entry.rank : (() => {
            if (lastScore !== entry.score) rank = index + 1;
            lastScore = entry.score;
            return rank;
          })();
          return (
            <motion.li key={entry.playerId} layout={!reduceMotion} transition={getMotionTransition(reduceMotion, "reorder")} className={"game-leaderboard__entry" + (entry.guessedCorrectly ? " has-guessed" : "") + (entry.isDrawer ? " is-drawer" : "")}>
              <span className="game-leaderboard__rank">{currentRank}</span>
              <span className={"game-leaderboard__avatar " + (avatar?.background ?? "avatar--paper")} aria-hidden="true">
                {avatar?.emoji ?? "☺"}
              </span>
              <span className="game-leaderboard__name">
                <strong>{entry.nickname}</strong>
                <small>{entry.isDrawer ? "Drawing" : entry.guessedCorrectly ? "Guessed it ✓" : "Guessing"}</small>
              </span>
              <strong key={entry.score} className="game-leaderboard__score">{entry.score.toLocaleString()}</strong>
            </motion.li>
          );
        })}
      </ol>
    </section>
  );
}
