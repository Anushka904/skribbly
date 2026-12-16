import type { SVGProps } from "react";

/** Hand-drawn style decorative SVGs. All are decorative and hidden from assistive tech. */
type DoodleProps = SVGProps<SVGSVGElement>;

const INK = "var(--ink)";

export function Cloud(props: DoodleProps) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 220 110" fill="none" {...props}>
      <path
        d="M36 94C10 94 6 62 30 58C26 32 58 20 74 40C84 14 128 12 140 40C162 28 196 38 190 66C214 66 218 94 188 94Z"
        fill="#fff"
        stroke={INK}
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <path d="M46 84C62 88 86 88 104 84M126 84C140 87 158 87 176 83" stroke="#c9dcef" strokeWidth="5" strokeLinecap="round" />
    </svg>
  );
}

export function Sparkle({ fill = "var(--butter)", ...props }: DoodleProps & { fill?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 40 40" fill="none" {...props}>
      <path
        d="M20 3C22 13 27 18 37 20C27 22 22 27 20 37C18 27 13 22 3 20C13 18 18 13 20 3Z"
        fill={fill}
        stroke={INK}
        strokeWidth="3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SleepyStar({ fill = "var(--butter)", ...props }: DoodleProps & { fill?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 64 64" fill="none" {...props}>
      <path
        d="M32 5L39 22L57 23L43 35L48 53L32 43L16 53L21 35L7 23L25 22Z"
        fill={fill}
        stroke={INK}
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <path d="M23 32C26 35 29 35 31 32M35 32C37 35 40 35 43 32" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <ellipse cx="22" cy="39" rx="3" ry="2" fill="var(--pink)" opacity="0.7" />
      <ellipse cx="44" cy="39" rx="3" ry="2" fill="var(--pink)" opacity="0.7" />
    </svg>
  );
}

export function Crown(props: DoodleProps) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 80 56" fill="none" {...props}>
      <path
        d="M8 46L4 14L24 28L40 6L56 28L76 14L72 46Z"
        fill="var(--gold)"
        stroke={INK}
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <path d="M10 40H70" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <circle cx="40" cy="26" r="4.5" fill="var(--pink)" stroke={INK} strokeWidth="3" />
      <circle cx="18" cy="26" r="3" fill="var(--turquoise)" stroke={INK} strokeWidth="2.5" />
      <circle cx="62" cy="26" r="3" fill="var(--turquoise)" stroke={INK} strokeWidth="2.5" />
    </svg>
  );
}

export function PixelHeart({ filled = true, ...props }: DoodleProps & { filled?: boolean }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 9 8" shapeRendering="crispEdges" {...props}>
      <path
        d="M1 0H3V1H4V2H5V1H6V0H8V1H9V4H8V5H7V6H6V7H5V8H4V7H3V6H2V5H1V4H0V1H1Z"
        fill={filled ? "var(--pink)" : "var(--white)"}
        stroke={INK}
        strokeWidth="0.6"
      />
    </svg>
  );
}

/** A string of pennant flags, hung across a card or screen. */
export function Bunting(props: DoodleProps) {
  const colors = ["var(--pink)", "var(--butter)", "var(--turquoise)", "var(--lime)", "var(--pink-soft)", "var(--butter)", "var(--turquoise)"];
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 420 56" preserveAspectRatio="none" fill="none" {...props}>
      <path d="M2 6C90 34 330 34 418 6" stroke={INK} strokeWidth="3.5" strokeLinecap="round" />
      {colors.map((color, index) => {
        const x = 30 + index * 56;
        const y = 12 + Math.sin((index / (colors.length - 1)) * Math.PI) * 14;
        return (
          <path
            key={index}
            d={`M${x - 14} ${y}L${x + 14} ${y}L${x} ${y + 26}Z`}
            fill={color}
            stroke={INK}
            strokeWidth="3"
            strokeLinejoin="round"
          />
        );
      })}
    </svg>
  );
}

export function Pencil(props: DoodleProps) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 60 60" fill="none" {...props}>
      <path d="M10 50L14 36L40 10L50 20L24 46Z" fill="var(--butter)" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" />
      <path d="M14 36L24 46L10 50Z" fill="var(--paper)" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M40 10L46 4L56 14L50 20Z" fill="var(--pink)" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" />
    </svg>
  );
}

/** Medal with a ribbon. `tone` selects gold, silver or bronze. */
export function Medal({ tone, ...props }: DoodleProps & { tone: "gold" | "silver" | "bronze" }) {
  const fill = tone === "gold" ? "var(--gold)" : tone === "silver" ? "var(--silver)" : "var(--bronze)";
  const rim = tone === "gold" ? "var(--gold-deep)" : tone === "silver" ? "var(--silver-deep)" : "var(--bronze-deep)";
  const ribbon = tone === "gold" ? "var(--berry)" : tone === "silver" ? "var(--sky-deep)" : "var(--meadow-deep)";
  const label = tone === "gold" ? "1" : tone === "silver" ? "2" : "3";
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 60 78" fill="none" {...props}>
      <path d="M14 2L30 30L22 34L6 8Z" fill={ribbon} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M46 2L30 30L38 34L54 8Z" fill={ribbon} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <circle cx="30" cy="52" r="21" fill={fill} stroke={INK} strokeWidth="4" />
      <circle cx="30" cy="52" r="14" fill="none" stroke={rim} strokeWidth="3" />
      <text x="30" y="60" textAnchor="middle" fontFamily="Silkscreen, monospace" fontSize="22" fontWeight="700" fill={INK}>
        {label}
      </text>
    </svg>
  );
}
