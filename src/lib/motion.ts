import type { CSSProperties } from "react";
import { lerp, progress } from "./math.ts";
import { TimelineError } from "./timeline.ts";

// The default motion: one value each, used by `appear` and by a transition
// given no length. Durations are seconds, turned into frames at the video's
// fps, so a default lasts as long at 24 fps as at 60.

/** How long an element's entrance takes. */
const ENTRANCE_SECONDS = 0.8;
/** How much later each sibling starts its entrance than the one before. */
const STAGGER_SECONDS = 0.2;
/** How far an element rises as it enters, as a share of the frame's short side: 28 px at 1080. */
const TRAVEL = 0.026;
/** How long a transition between clips takes. */
export const TRANSITION_SECONDS = 0.6;
/** The curve of entrances and transitions: fast at first, settling gently. */
export const EASE = (p: number) => 1 - (1 - p) ** 2;

/**
 * The mounted video's fps and short side. `<Reel>` sets them as it renders,
 * before its children, so `appear` can stay a plain function of the frame.
 * One video per page.
 */
export const motionScale: { fps?: number; short?: number } = {};

/**
 * The video's fps and short side. Code that runs before `<Reel>` renders
 * (in the component that returns it) would read none, or a value left from
 * an earlier render, and draw a frame differently on the next render: it
 * is refused.
 */
function scale(what: string): { fps: number; short: number } {
  const { fps, short } = motionScale;
  if (fps === undefined || short === undefined) {
    throw new TimelineError(
      `${what} was used before <Reel> rendered, so the video's fps and size are not known`,
      `call it in a component rendered inside <Reel>, not in the one that returns it`,
      undefined,
    );
  }
  return { fps, short };
}

/** `seconds` in whole frames at the video's fps, at least 1. */
export function framesOf(seconds: number, what: string): number {
  return Math.max(1, Math.round(seconds * scale(what).fps));
}

/**
 * The style of an element entering: it fades in and rises into place. The
 * element `order` places among its siblings starts `STAGGER_SECONDS` after
 * the one before; the first (order 0) starts one step before frame 0, so it
 * is already showing on frame 0 and the video's first frame is not blank.
 * Spread it before the element's own style; it sets `opacity` and `translate`.
 */
export function appear(frame: number, order = 0): CSSProperties {
  const { fps, short } = scale("appear()");
  const start = (order - 1) * STAGGER_SECONDS;
  const p = progress(frame / fps, start, start + ENTRANCE_SECONDS, EASE);
  return { opacity: p, translate: `0 ${(lerp(TRAVEL, 0, p) * short).toFixed(2)}px` };
}
