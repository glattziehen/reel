import { lerp } from "reel";

// The little painting the agent's component draws: a sun rising over hills.
// `t` is how far the sun has risen, 0 to 1; the sky warms as it climbs.
export function Sunrise({ t }: { t: number }) {
  const sky = `color-mix(in oklab, #b7a6bf ${Math.round((1 - t) * 100)}%, #f3c98b)`;
  return (
    <svg viewBox="0 0 800 500" width="100%" height="100%" style={{ display: "block" }} aria-hidden>
      <rect x="-20" y="-20" width="840" height="540" style={{ fill: sky }} filter="url(#edge-1)" />
      <circle cx="500" cy={lerp(470, 190, t)} r="78" fill="#c0583a" filter="url(#brush-2)" />
      <path
        d="M -30 360 Q 180 250 380 330 T 830 300 L 830 530 L -30 530 Z"
        fill="#9fb08c"
        filter="url(#brush-3)"
      />
      <path
        d="M -30 430 Q 260 350 520 420 T 830 400 L 830 530 L -30 530 Z"
        fill="#2d6a68"
        filter="url(#brush-1)"
      />
    </svg>
  );
}
