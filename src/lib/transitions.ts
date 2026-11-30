import type { CSSProperties } from "react";
import { EASE, framesOf, TRANSITION_SECONDS } from "./motion.ts";

export type Side = "left" | "right" | "top" | "bottom";

/** How a clip in a sequence enters over the previous clip's last frames; see `fade`, `slide`, `wipe`. */
export type Transition = {
  kind: "fade" | "slide" | "wipe";
  /** Undefined: `TRANSITION_SECONDS` at the video's fps. */
  frames: number | undefined;
  from: Side;
};

/** Raises the incoming clip's opacity from 0 to 1 over `frames`. */
export function fade(frames?: number): Transition {
  return { kind: "fade", frames, from: "left" };
}

/** Moves the incoming clip in from `from` over `frames`: `slide()`, `slide("left")`, `slide(20, "left")`. */
export function slide(from?: Side): Transition;
export function slide(frames: number, from?: Side): Transition;
export function slide(frames?: number | Side, from: Side = "right"): Transition {
  return typeof frames === "string"
    ? { kind: "slide", frames: undefined, from: frames }
    : { kind: "slide", frames, from };
}

/** Reveals the incoming clip from `from` over `frames`: `wipe()`, `wipe("top")`, `wipe(20, "top")`. */
export function wipe(from?: Side): Transition;
export function wipe(frames: number, from?: Side): Transition;
export function wipe(frames?: number | Side, from: Side = "left"): Transition {
  return typeof frames === "string"
    ? { kind: "wipe", frames: undefined, from: frames }
    : { kind: "wipe", frames, from };
}

/** The transition's length in frames: its own, or the default at the video's fps. */
export function transitionFrames(transition: Transition): number {
  return transition.frames ?? framesOf(TRANSITION_SECONDS, `${transition.kind}() without a length`);
}

/**
 * The incoming clip's style on its local `frame`; none once the transition
 * is over. A fade rises to the clip's own `opacity`, so it ends without a jump.
 */
export function transitionStyle(
  transition: Transition,
  frame: number,
  opacity: CSSProperties["opacity"] = 1,
): CSSProperties {
  const frames = transitionFrames(transition);
  if (frame >= frames) return {};
  const p = EASE(frame / frames);
  const rest = `${((1 - p) * 100).toFixed(4)}%`;
  switch (transition.kind) {
    case "fade":
      // A percentage or another CSS value: let CSS multiply.
      return { opacity: typeof opacity === "number" ? p * opacity : `calc(${p} * ${opacity})` };
    case "slide": {
      const sign = transition.from === "left" || transition.from === "top" ? "-" : "";
      // `translate`, not `transform`, so a transform in the clip's own style still applies.
      return {
        translate:
          transition.from === "left" || transition.from === "right"
            ? `${sign}${rest} 0`
            : `0 ${sign}${rest}`,
      };
    }
    case "wipe": {
      // inset() takes top, right, bottom, left: the side opposite `from` is cut.
      const opposite = { left: 1, right: 3, top: 2, bottom: 0 }[transition.from];
      const sides = ["0", "0", "0", "0"];
      sides[opposite] = rest;
      return { clipPath: `inset(${sides.join(" ")})` };
    }
  }
}
