import type { CSSProperties } from "react";
import { AVATARS } from "@/types/avatar";

interface PlayerAvatarProps {
  avatarId: string;
  /** Diameter in pixels. */
  size?: number;
  className?: string;
}

/** Round sticker avatar. Decorative: the player's name is always rendered next to it. */
export function PlayerAvatar({ avatarId, size = 44, className = "" }: PlayerAvatarProps) {
  const avatar = AVATARS.find((item) => item.id === avatarId) ?? AVATARS[0];
  return (
    <span
      aria-hidden="true"
      className={"avatar-badge " + (avatar?.background ?? "avatar--paper") + (className ? " " + className : "")}
      style={{ "--avatar-size": size + "px" } as CSSProperties}
    >
      {avatar?.emoji ?? "☺"}
    </span>
  );
}
