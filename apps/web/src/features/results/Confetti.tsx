import type { CSSProperties } from "react";

const COLORS = ["var(--pink)", "var(--butter)", "var(--turquoise)", "var(--lime)", "var(--white)", "var(--grape-soft)"];
const PIECES = Array.from({ length: 44 }, (_, index) => ({
  left: (index * 37 + 11) % 100,
  delay: 1.25 + (index % 11) * 0.11,
  duration: 2.4 + (index % 5) * 0.35,
  size: 7 + (index % 3) * 3,
  drift: ((index * 53) % 80) - 40,
  spin: ((index * 97) % 540) - 270,
  color: COLORS[index % COLORS.length]!,
}));

/**
 * A single burst of pixel confetti when the winner is revealed.
 * It plays once, is purely decorative, and is not rendered at all when the person
 * prefers reduced motion.
 */
export function Confetti({ reduceMotion }: { reduceMotion: boolean }) {
  if (reduceMotion) return null;
  return (
    <div aria-hidden="true" className="confetti">
      {PIECES.map((piece, index) => (
        <i
          key={index}
          style={{
            "--left": piece.left + "%",
            "--delay": piece.delay + "s",
            "--duration": piece.duration + "s",
            "--size": piece.size + "px",
            "--drift": piece.drift + "px",
            "--spin": piece.spin + "deg",
            "--color": piece.color,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}
