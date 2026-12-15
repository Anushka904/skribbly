import { AnimatePresence } from "motion/react";
import type { RoomPlayer } from "@skribbly/contracts";
import { LobbyPlayerCard } from "./LobbyPlayerCard";

interface PlayerListProps {
  players: RoomPlayer[];
  canKick: boolean;
  onKick: (playerId: string) => void;
}

export function PlayerList({ players, canKick, onKick }: PlayerListProps) {
  return (
    <div className="lobby-player-list" data-testid="player-list">
      <AnimatePresence initial={false}>
        {players.map((player) => (
          <LobbyPlayerCard
            key={player.playerId}
            canKick={canKick}
            onKick={onKick}
            player={player}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}
