import { motion } from "motion/react";

export const UI_MOTION = {
  fast: { duration: 0.12, ease: "easeOut" },
  standard: { duration: 0.18, ease: "easeOut" },
  list: { duration: 0.18, ease: "easeOut" },
  modal: { duration: 0.16, ease: "easeOut" },
  reorder: { duration: 0.2, ease: "easeInOut" },
} as const;

export function getMotionTransition(
  reducedMotion: boolean,
  preset: keyof typeof UI_MOTION = "standard",
) {
  return reducedMotion ? { duration: 0 } : UI_MOTION[preset];
}

export { motion };
