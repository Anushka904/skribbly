import { motion, useReducedMotion } from "motion/react";
import { AVATARS } from "@/types/avatar";
import { getMotionTransition } from "@/lib/motion";

interface AvatarSelectorProps {
  selectedAvatarId: string;
  onSelect: (avatarId: string) => void;
}

export function AvatarSelector({ selectedAvatarId, onSelect }: AvatarSelectorProps) {
  const reduceMotion = useReducedMotion();

  return (
    <div aria-label="Choose your avatar" className="avatar-grid" role="group">
      {AVATARS.map((avatar) => {
        const selected = selectedAvatarId === avatar.id;
        return (
          <motion.button
            key={avatar.id}
            aria-label={"Choose " + avatar.label + " avatar"}
            aria-pressed={selected}
            className={"avatar-choice " + avatar.background + (selected ? " is-selected" : "")}
            onClick={() => onSelect(avatar.id)}
            transition={getMotionTransition(Boolean(reduceMotion), "fast")}
            type="button"
            {...(reduceMotion ? {} : {
              whileHover: { y: -3, rotate: selected ? 0 : -2 },
              whileTap: { scale: 0.94 },
            })}
          >
            <span aria-hidden="true" className="avatar-choice__emoji">{avatar.emoji}</span>
            <span className="avatar-choice__label">{avatar.label}</span>
            {selected ? <span aria-hidden="true" className="avatar-choice__check">✓</span> : null}
          </motion.button>
        );
      })}
    </div>
  );
}
