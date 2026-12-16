import { useMemo } from "react";
import { useReducedMotion } from "motion/react";
import type { RoomPlayer } from "@skribbly/contracts";
import { Bunting } from "@/components/doodles/Doodles";
import { Button } from "@/components/ui/Button";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { WindowPanel } from "@/components/ui/WindowPanel";
import { Confetti } from "./Confetti";
import { WinnerPodium } from "./WinnerPodium";
import {
  buildFinalStandings,
  buildPodium,
  getFrozenStandings,
  joinNames,
  ordinal,
} from "./finalStandings";

interface GameOverScreenProps {
  gameId: string;
  totalRounds: number;
  /** Final public scores from the GAME_OVER snapshot. */
  scores: Readonly<Record<string, number>>;
  players: readonly RoomPlayer[];
  selfPlayerId: string | null;
  leaving: boolean;
  onLeave: () => void;
  /**
   * Rematch actions. They are rendered only when a handler is supplied, so the UI
   * never shows a control that does nothing. The server does not yet support
   * resetting a finished game (see README), so GamePage does not pass these today.
   */
  onPlayAgain?: () => void;
  onReturnToLobby?: () => void;
}

function headline(winnerNames: string[], topScore: number): string {
  if (winnerNames.length === 0) return "That’s a wrap!";
  if (topScore === 0) return "No points on the board.";
  if (winnerNames.length === 1) return winnerNames[0] + " wins!";
  if (winnerNames.length === 2) return joinNames(winnerNames) + " tie for first!";
  return winnerNames.length + " players tie for first!";
}

/** Shown once, when the server moves the game to GAME_OVER. Never between rounds. */
export function GameOverScreen({
  gameId,
  totalRounds,
  scores,
  players,
  selfPlayerId,
  leaving,
  onLeave,
  onPlayAgain,
  onReturnToLobby,
}: GameOverScreenProps) {
  const reduceMotion = Boolean(useReducedMotion());
  const standings = useMemo(
    () => getFrozenStandings(gameId, () => buildFinalStandings(scores, players)),
    [gameId, scores, players],
  );
  const podium = useMemo(() => buildPodium(standings), [standings]);
  const topScore = podium.winners[0]?.score ?? 0;
  const title = headline(podium.winners.map((winner) => winner.nickname), topScore);

  return (
    <div className="game-over" data-testid="game-over">
      <p aria-live="assertive" className="sr-only" role="status">
        Game over. {title}
      </p>
      <div className="console">
        <Bunting className="console__bunting" />
        <div className="console__hud" aria-hidden="true">
          <span>GAME OVER</span>
          <span>{totalRounds} {totalRounds === 1 ? "round" : "rounds"}</span>
        </div>
        <div className="console__screen">
          <Confetti reduceMotion={reduceMotion} />
          <h2 className="game-over__headline">{title}</h2>
          <p className="game-over__sub">
            {podium.places.length === 0
              ? "Final scores aren’t available for this game."
              : "Final scores after " + totalRounds + (totalRounds === 1 ? " round." : " rounds.")}
          </p>
          {podium.places.length > 0 ? (
            <WinnerPodium podium={podium} reduceMotion={reduceMotion} selfPlayerId={selfPlayerId} />
          ) : null}
          {podium.hiddenWinnerCount > 0 ? (
            <p className="game-over__more">+{podium.hiddenWinnerCount} more tied for first. See every score below.</p>
          ) : null}
        </div>
      </div>

      {standings.length > 0 ? (
        <WindowPanel as="section" className="game-over__standings" title="final standings" tone="butter">
          <ol className="game-final-roster" data-testid="game-final-roster">
            {standings.map((entry) => (
              <li className={"game-final-player" + (entry.playerId === selfPlayerId ? " is-self" : "")} key={entry.playerId}>
                <span className="game-final-player__rank" data-rank={entry.rank}>
                  <span className="sr-only">{ordinal(entry.rank)}</span>
                  <span aria-hidden="true">{entry.rank}</span>
                </span>
                <PlayerAvatar avatarId={entry.avatarId} size={34} />
                <strong>{entry.nickname}{entry.playerId === selfPlayerId ? " (you)" : ""}</strong>
                <small>{entry.score} points</small>
              </li>
            ))}
          </ol>
        </WindowPanel>
      ) : null}

      <div className="game-over__actions">
        {onPlayAgain ? <Button onClick={onPlayAgain} variant="primary">Play again</Button> : null}
        {onReturnToLobby ? <Button onClick={onReturnToLobby} variant="secondary">Back to lobby</Button> : null}
        <Button
          disabled={leaving}
          onClick={onLeave}
          variant={onPlayAgain || onReturnToLobby ? "quiet" : "primary"}
        >
          {leaving ? "Leaving..." : "Back to home"}
        </Button>
        <p className="game-over__hint">
          Want a rematch? Create a new room and send your crew the invite again.
        </p>
      </div>
    </div>
  );
}
