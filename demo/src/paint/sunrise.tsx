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
    <svg viewBox="0 0 800 450" width="100%" height="100%" style={{ display: "block" }} aria-hidden>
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
        <path
          fill={mix("#765570", "#e78560")}
          d="M-10 235L98 217 201 262 282 247 344 269 387 259 481 292 526 296 590 288 675 248 701 254 810 203V306H-10Z"
        />
        <path
          fill={mix("#503f62", "#b85449")}
          d="M-10 198L75 222 114 218 151 249 216 268 268 264 369 298 465 306H0Z M612 306L695 282 722 266 747 268 810 237V306Z"
        />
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
      <g filter="url(#edge-3)">
        <path
          fill="#623950"
          d="M-10 243Q83 240 153 276T325 318L366 329H0Z M810 272L762 286 726 323 655 342 812 345Z"
        />
        <path
          fill="#302b45"
          d="M-10 281L94 307 127 342 211 353 247 375 373 401 407 414 472 423 517 470H-10Z M810 307L763 334 748 361 691 378 652 409 594 424 556 470H810Z"
        />
        <path
          fill="#171f35"
          d="M-10 327L60 350 89 381 180 400 256 470H-10Z M810 370L730 401 713 425 636 470H810Z"
        />
      </g>
      <g filter="url(#brush-2)" opacity=".55" fill="#b4645b">
        <path d="M-20 286L76 305 114 339 53 311 -20 308Z M111 347L212 351 244 374 182 359Z M240 379L363 399 386 409 290 396Z M810 311L766 338 753 359 696 379 746 354 760 329Z" />
        <path
          fill="#576075"
          d="M-8 349L64 363 85 390 38 374Z M68 386L179 402 201 416Z M802 374L736 409 762 386Z"
        />
      </g>
      <g fill="#171f35">
        {[
          [6, 351, 128],
          [34, 360, 77],
          [59, 371, 96],
          [72, 381, 55],
          [102, 398, 72],
          [120, 400, 40],
          [142, 405, 34],
          [771, 403, 94],
          [796, 391, 122],
          [738, 420, 63],
          [721, 429, 44],
        ].map(([x, y, h]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${h / 100})`}>
            <path d="M-2 0L0 -100 2 0Z" />
            {Array.from({ length: 19 }, (_, i) => {
              const w = (3 + i * 0.95) * (0.7 + random(i + x) * 0.5);
              return (
                <path
                  key={i}
                  transform={`translate(0 ${-99 + i * 4.4})`}
                  d={`M0 0L${-w} 16 -3 13 0 17 ${w} 15Z`}
                />
              );
            })}
          </g>
        ))}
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
  );
}
