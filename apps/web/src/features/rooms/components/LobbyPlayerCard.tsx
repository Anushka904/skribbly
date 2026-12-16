import { motion, useReducedMotion } from "motion/react";
import { getMotionTransition } from "@/lib/motion";
import { Button } from "@/components/ui/Button";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import type { RoomPlayer } from "@skribbly/contracts";

interface LobbyPlayerCardProps {
  player: RoomPlayer;
  canKick: boolean;
  onKick: (playerId: string) => void;
  isSelf?: boolean;
}

export function LobbyPlayerCard({ player, canKick, onKick, isSelf = false }: LobbyPlayerCardProps) {
  const reduceMotion = Boolean(useReducedMotion());

  return (
    <motion.article
      className={"lobby-player-card" + (player.ready ? " is-ready" : "")}
      layout={!reduceMotion}
      transition={getMotionTransition(reduceMotion, "list")}
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduceMotion ? { opacity: 1 } : { opacity: 0, y: -6 }}
    >
      <div className="lobby-player-avatar">
        <PlayerAvatar avatarId={player.avatarId} size={56} />
        <span
          aria-label={player.connectionStatus}
          className={"player-presence-dot player-presence-dot--" + player.connectionStatus}
          title={player.connectionStatus}
        />
      </div>
      <div className="lobby-player-meta">
        <div className="lobby-player-name">
          <strong>{player.nickname}</strong>
          {isSelf ? <span className="self-chip">you</span> : null}
          {player.isHost ? <span className="host-chip">★ host</span> : null}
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
