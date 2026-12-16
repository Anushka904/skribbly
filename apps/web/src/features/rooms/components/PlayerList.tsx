import { AnimatePresence } from "motion/react";
import type { RoomPlayer } from "@skribbly/contracts";
import { LobbyPlayerCard } from "./LobbyPlayerCard";

interface PlayerListProps {
  players: RoomPlayer[];
  canKick: boolean;
  onKick: (playerId: string) => void;
  selfPlayerId?: string | null;
  /** Remaining seats, shown as a single open-seat tile (never as fake players). */
  seatsOpen?: number;
}

export function PlayerList({ players, canKick, onKick, selfPlayerId = null, seatsOpen = 0 }: PlayerListProps) {
  return (
    <div className="lobby-player-list" data-testid="player-list">
      <AnimatePresence initial={false}>
        {players.map((player) => (
          <LobbyPlayerCard
            key={player.playerId}
            canKick={canKick}
            onKick={onKick}
            player={player}
            isSelf={player.playerId === selfPlayerId}
          />
        ))}
      </AnimatePresence>
      {seatsOpen > 0 ? (
        <div aria-hidden="true" className="lobby-open-seat">
          <span>＋</span>
          <span>{seatsOpen === 1 ? "1 seat open" : seatsOpen + " seats open"}</span>
        </div>
      ) : null}
    </div>
  );
}
