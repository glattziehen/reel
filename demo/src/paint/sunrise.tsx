import { Landscape } from "./landscape";
import { Canvas } from "./canvas";
import { lerp, random } from "reel";

const ripples = Array.from({ length: 105 }, (_, i) => ({
  x: random(i + 1) * 800,
  y: 306 + random(i + 200) * 144,
  width: 3 + random(i + 400) * 38,
}));

// A gouache study. Each copy owns its gradients so the contact strip can
// show five different skies at once.
export function Sunrise({ t, id, drift = 0 }: { t: number; id: string; drift?: number }) {
  const mix = (night: string, day: string) =>
    `color-mix(in oklab, ${night} ${(1 - t) * 100}%, ${day})`;
  const y = lerp(300, 133.33, t);
  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <svg
        viewBox="0 0 800 450"
        width="100%"
        height="100%"
        style={{ display: "block" }}
        aria-hidden
      >
        <defs>
          <linearGradient id={id} x2="0" y2="1">
            <stop stopColor={mix("#27365b", "#ff995d")} />
            <stop offset=".43" stopColor={mix("#b58596", "#ffdc97")} />
            <stop offset=".68" stopColor={mix("#ffad80", "#ffe5ae")} />
            <stop offset=".68" stopColor={mix("#897a92", "#ffa65f")} />
            <stop offset="1" stopColor={mix("#314867", "#de6651")} />
          </linearGradient>
          <clipPath id={`${id}-sky`}>
            <rect width="800" height="306" />
          </clipPath>
        </defs>
        <rect width="800" height="450" fill={`url(#${id})`} />
        <g fill="#fff3bd" clipPath={`url(#${id}-sky)`}>
          <g transform={`translate(559 ${y})`}>
            <path
              fill="#ffe59a"
              opacity=".6"
              filter="url(#brush-1)"
              d="M-91 -28 Q-70 -82 1 -76 T83 4 Q80 78 -4 75 T-78 -17Z"
            />
            <path
              filter="url(#edge-1)"
              d="M-65 -7 Q-63 -56 -15 -63 C24 -74 61 -44 64 -9 Q72 34 31 58 Q-8 78 -45 49 Q-70 29 -65 -7Z"
            />
            <path
              fill="#fffade"
              filter="url(#brush-2)"
              d="M-60 -14Q-39 -66 8 -58 L-20 -47 30 -51 53 -31 -28 -17 54 -25 59 -6 -37 11 47 1 54 18 -53 33Z"
            />
          </g>
        </g>
        <g
          filter="url(#brush-1)"
          fill="#fff0bc"
          opacity=".55"
          transform={`translate(${drift * 28} 0)`}
        >
          <path d="M300 113Q370 110 390 99T453 98L502 108 463 109 538 116 376 119Z M610 74Q665 68 690 53T756 53L810 67 704 72Z M560 169L651 151Q689 134 705 148L817 160 679 162Z M-15 47L98 31Q128 23 167 41L244 50 114 47Z" />
        </g>
        <g filter="url(#edge-2)">
          {ripples.map(({ x, y, width }, i) => (
            <path key={i} d={`M${x} ${y}l${width} -1 -4 1.5z`} fill="#ffe1aa" opacity=".48" />
          ))}
          {Array.from({ length: 42 }, (_, i) => {
            const w = (62 - i * 1.1) * (0.35 + random(i + 800) * 0.75);
            const x = 559 + Math.sin(i * 3 + drift * 9) * 9;
            return (
              <path key={i} d={`M${x - w} ${307 + i * 3.5}l${w * 2} -1 -7 2.5z`} fill="#fff3b9" />
            );
          })}
        </g>
        {[0, 1, 2].map((i) => (
          <g
            key={i}
            transform={`translate(${690 - i * 31 - drift * 92} ${106 + i * 16 - Math.sin(i * 4 + drift * 4) * 12}) scale(${1 - i * 0.17})`}
          >
            <path
              d={`M-12 ${-5 * Math.cos(drift * 14 + i)} Q-5 -3 0 1 Q5 -4 12 ${-5 * Math.cos(drift * 14 + i)} Q5 -1 0 3 Q-5 -1 -12 ${-5 * Math.cos(drift * 14 + i)}`}
              fill="#302b45"
            />
          </g>
        ))}
        <Canvas id={id} />
      </svg>
      <Landscape t={t} />
    </div>
  );
}
