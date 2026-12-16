import { Cloud } from "@/components/doodles/Doodles";

const BUSHES = Array.from({ length: 16 }, (_, index) => ({
  x: -10 + index * 80,
  height: index % 3 === 0 ? 58 : index % 3 === 1 ? 46 : 52,
  light: index % 2 === 0,
}));

/** The shared sticker-world backdrop: sky, clouds and a meadow strip with bushes. */
export function World() {
  return (
    <div aria-hidden="true" className="world">
      <Cloud className="world__cloud world__cloud--a" />
      <Cloud className="world__cloud world__cloud--b" />
      <Cloud className="world__cloud world__cloud--c" />
      <svg className="world__meadow" viewBox="0 0 1280 110" preserveAspectRatio="xMidYMax slice">
        <path
          className="world__meadow-fill"
          d="M0 56C160 34 300 34 460 52C620 70 760 36 920 40C1080 44 1180 58 1280 46V110H0Z"
        />
        <path className="world__meadow-line" d="M0 56C160 34 300 34 460 52C620 70 760 36 920 40C1080 44 1180 58 1280 46" />
        {BUSHES.map((bush) => (
          <rect
            key={bush.x}
            className={"world__bush" + (bush.light ? " world__bush--light" : "")}
            x={bush.x}
            y={112 - bush.height}
            width={84}
            height={bush.height + 10}
            rx={30}
          />
        ))}
      </svg>
    </div>
  );
}
