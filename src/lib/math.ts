/** Maps progress in [0, 1] to eased progress; 0 → 0 and 1 → 1. */
export type Ease = (p: number) => number;

/**
 * 0 at or before frame `from`, 1 at or after `to`, linear in between and
 * then eased. `to` equal to `from` steps from 0 to 1 at `from`.
 */
export function progress(frame: number, from: number, to: number, ease?: Ease): number {
  const p = to === from ? (frame < from ? 0 : 1) : (frame - from) / (to - from);
  const clamped = Math.min(1, Math.max(0, p));
  return ease === undefined ? clamped : ease(clamped);
}

/** `a + (b − a) · p`; `p` is not clamped, so an overshooting ease overshoots. */
export function lerp(a: number, b: number, p: number): number {
  return a + (b - a) * p;
}

// Back's overshoot constant: about 10% past the target.
const BACK = 1.70158;

export const ease = {
  linear: (p) => p,
  in: (p) => p * p * p,
  out: (p) => 1 - (1 - p) ** 3,
  inOut: (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2),
  back: (p) => 1 + (BACK + 1) * (p - 1) ** 3 + BACK * (p - 1) ** 2,
  // A damped spring that settles on 1 by p = 1; ends exactly there so a
  // clip that holds its last frame does not jump.
  spring: (p) => (p >= 1 ? 1 : 1 - Math.exp(-6 * p) * Math.cos(3 * Math.PI * p)),
} satisfies Record<string, Ease>;

/**
 * A number in [0, 1) that depends only on `seed`: the same on every frame,
 * worker and run. A string seed is hashed first.
 */
export function random(seed: number | string): number {
  // FNV-1a over the seed's text, then a 32-bit avalanche (splitmix-style
  // finaliser), so neighbouring seeds give unrelated values.
  let h = 0x811c9dc5;
  const text = typeof seed === "number" ? String(seed) : `s:${seed}`;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 0x1_0000_0000;
}
