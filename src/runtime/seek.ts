import { firstFrameAtOrAfter } from "./frames.ts";

/** What every module resolves to: its length and a function from time to visible state. */
export type Seekable = { duration: number; seek(t: number): Promise<void> };

/** Draws the module's state at local time `t`: the GSAP timeline or the module's own `seek`. */
export type Drive = (t: number) => void | Promise<void>;

/**
 * Wraps a module's driver so one `seek(t)` also positions every CSS and Web
 * Animation in its shadow root. `ShadowRoot.getAnimations()` returns only the
 * animations in that root, not those in nested modules' roots, so each module
 * seeks exactly its own.
 */
export function seekable(root: ShadowRoot, duration: number, drive: Drive): Seekable {
  // getAnimations() drops a finished animation without fill once t passes
  // its end, so seeking back would leave it stopped at the wrong time. Keep
  // every animation seen until it is cancelled or its element leaves the tree.
  const animations = new Set<Animation>();
  return {
    duration,
    async seek(t) {
      await drive(t);
      // Read animations after the driver ran: a tween may have just made an
      // element visible and so started its CSS animation.
      for (const animation of root.getAnimations()) animations.add(animation);
      for (const animation of animations) {
        if (!isLive(animation)) {
          animations.delete(animation);
          continue;
        }
        animation.pause();
        animation.currentTime = t * 1000;
      }
    },
  };
}

function isLive(animation: Animation): boolean {
  const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
  return animation.playState !== "idle" && target !== null && target.isConnected;
}

/** A mounted child module and where it sits in its parent's frames. */
export type Placed = {
  module: Seekable & {
    /** Frames the module renders alone; see `framesOf`. */
    frames: number;
    /** Shows or hides the module's host; see `mountModule`. */
    hide(hidden: boolean): void;
  };
  /** Parent frame on which the child's frame 0 falls. */
  startFrame: number;
};

/**
 * Seeks every child active at parent-local `t` to its own local time and hides
 * the others. A hidden child costs no layout or paint and is not seeked; when
 * it shows again, its seek draws its state from scratch.
 */
export function seekChildren(children: Placed[], fps: number): Drive {
  // Keyed by module, not by index: the viewer replaces a child in place when
  // it re-mounts it, and the new module starts shown.
  const hidden = new WeakSet<Placed["module"]>();
  return async (t) => {
    const seeks: Promise<void>[] = [];
    for (const child of children) {
      const local = localTime(t, child.startFrame, child.module.frames, fps);
      const active = local !== undefined;
      if (active === hidden.has(child.module)) {
        child.module.hide(!active);
        if (active) hidden.delete(child.module);
        else hidden.add(child.module);
      }
      if (active) seeks.push(child.module.seek(local));
    }
    await Promise.all(seeks);
  };
}

/**
 * The child's local time at parent time `t`, or `undefined` outside its
 * window. On the frame grid (`t` is exactly `m / fps`, as the renderer
 * computes it), parent frame `m` is child frame `m − startFrame`, and the
 * child gets exactly the time `(m − startFrame) / fps` it gets when rendered
 * alone, so it draws the same pixels; a subtraction of seconds would round
 * differently. Off the grid (a viewer playing in real time) the child shows
 * while `t` lies in `[startFrame / fps, (startFrame + frames) / fps)`, both
 * bounds computed as the grid computes them, so neighbours at a cut share one
 * bound and exactly one of them shows; its local time is `t − startFrame / fps`.
 */
export function localTime(
  t: number,
  startFrame: number,
  frames: number,
  fps: number,
): number | undefined {
  const frame = Math.round(t * fps);
  if (frame / fps === t) {
    const local = frame - startFrame;
    return local >= 0 && local < frames ? local / fps : undefined;
  }
  const start = startFrame / fps;
  return t >= start && t < (startFrame + frames) / fps ? t - start : undefined;
}

/** A child's declared timing in its sequence, before placement. */
export type Slot = { frames: number; start?: number; overlap?: number };

/**
 * Each child's first frame in a sequence: back to back by frame count,
 * `overlap` seconds (as whole frames) earlier than the previous child's end,
 * or at its explicit `start` (the first frame at or after it). Every boundary
 * is a whole frame, so a cut shows exactly one of its neighbours. Returns
 * how many frames each child shares with the one before it.
 */
export function placeSequence(
  slots: Slot[],
  fps: number,
): { startFrame: number; overlapFrames: number }[] {
  let previous: { start: number; end: number } | undefined;
  return slots.map((slot) => {
    const start =
      slot.start === undefined
        ? (previous?.end ?? 0) - firstFrameAtOrAfter(slot.overlap ?? 0, fps)
        : firstFrameAtOrAfter(slot.start, fps);
    const end = start + slot.frames;
    const overlapFrames =
      previous === undefined
        ? 0
        : Math.max(0, Math.min(previous.end, end) - Math.max(previous.start, start));
    previous = { start, end };
    return { startFrame: start, overlapFrames };
  });
}
