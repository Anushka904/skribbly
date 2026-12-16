import type { CSSProperties } from "react";
import { Crown, Medal, Sparkle } from "@/components/doodles/Doodles";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { CountUp } from "./CountUp";
import { ordinal, type Podium } from "./finalStandings";

interface WinnerPodiumProps {
  podium: Podium;
  selfPlayerId: string | null;
  reduceMotion: boolean;
}

/** Seconds before each placement is revealed: bronze first, then silver, then gold. */
const REVEAL_DELAY: Record<number, number> = { 3: 0.2, 2: 0.65, 1: 1.1 };

/**
 * The first three places. Gold is centred and tallest; silver and bronze flank it.
 * Only real, ranked players are rendered, so a two-player game shows two places.
 */
export function WinnerPodium({ podium, selfPlayerId, reduceMotion }: WinnerPodiumProps) {
  return (
    <ol
      aria-label="Podium: the top players by final score"
      className="podium"
      data-count={podium.places.length}
      data-tied-first={podium.winners.length > 1 ? "true" : "false"}
      data-testid="winner-podium"
    >
      {podium.places.map((place) => {
        const delay = REVEAL_DELAY[place.placement] ?? 0.2;
        const isFirstRank = place.rank === 1;
        return (
          <li
            className={"podium__place podium__place--" + place.tier + " podium__place--rank" + place.rank + " podium__place--slot" + place.placement}
            data-placement={place.placement}
            data-rank={place.rank}
            data-testid={"podium-place-" + place.placement}
            key={place.playerId}
            style={{ "--delay": delay + "s" } as CSSProperties}
          >
            <span className="sr-only">
              {ordinal(place.rank)} place: {place.nickname}, {place.score} points.
            </span>
            <div aria-hidden="true" className="podium__figure">
              {isFirstRank ? <Crown className="podium__crown" /> : null}
              {isFirstRank ? (
                <>
                  <Sparkle className="podium__spark podium__spark--a" />
                  <Sparkle className="podium__spark podium__spark--b" fill="var(--pink)" />
                </>
              ) : null}
              <PlayerAvatar avatarId={place.avatarId} size={isFirstRank ? 104 : 76} className="podium__avatar" />
              <Medal className="podium__medal" tone={place.tier} />
            </div>
            <strong aria-hidden="true" className="podium__name" title={place.nickname}>
              {place.nickname}
              {place.playerId === selfPlayerId ? <em> (you)</em> : null}
            </strong>
            <span aria-hidden="true" className="podium__score">
              <CountUp delayMs={delay * 1000 + 250} reduceMotion={reduceMotion} value={place.score} />
              <small>pts</small>
            </span>
            <div aria-hidden="true" className="podium__block">
              <span>{ordinal(place.rank)}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
