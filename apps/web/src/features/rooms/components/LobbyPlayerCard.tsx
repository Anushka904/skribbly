import { motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/Button";
import { AVATARS } from "@/types/avatar";
import type { RoomPlayer } from "@skribbly/contracts";

interface LobbyPlayerCardProps {
  player: RoomPlayer;
  canKick: boolean;
  onKick: (playerId: string) => void;
}

export function LobbyPlayerCard({ player, canKick, onKick }: LobbyPlayerCardProps) {
  const reduceMotion = useReducedMotion();
  const avatar = AVATARS.find((item) => item.id === player.avatarId) ?? AVATARS[0];

  return (
    <motion.article
      className={"lobby-player-card" + (player.ready ? " is-ready" : "")}
      layout
      transition={{ duration: 0.2 }}
      {...(reduceMotion ? {} : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 } })}
    >
      <div className={"lobby-player-avatar " + (avatar?.background ?? "avatar--paper")}>
        <span aria-hidden="true">{avatar?.emoji ?? "☺"}</span>
        <span
          aria-label={player.connectionStatus}
          className={"player-presence-dot player-presence-dot--" + player.connectionStatus}
          title={player.connectionStatus}
        />
      </div>
      <div className="lobby-player-meta">
        <div className="lobby-player-name">
          <strong>{player.nickname}</strong>
          {player.isHost ? <span className="host-chip">✦ HOST</span> : null}
        </div>
        <span className={"player-state" + (player.ready ? " player-state--ready" : "")}>
          {player.connectionStatus === "disconnected"
            ? "Reconnecting..."
            : player.ready
              ? "Ready to doodle"
              : "Getting ready"}
        </span>
      </div>
      {canKick && !player.isHost && player.connectionStatus === "connected" ? (
        <Button
          aria-label={"Remove " + player.nickname}
          className="player-kick-button"
          onClick={() => onKick(player.playerId)}
          variant="quiet"
        >
          Remove
        </Button>
      ) : null}
    </motion.article>
  );
}
