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

/** A mounted child module and where it sits in its parent's local time. */
export type Placed = {
  host: HTMLElement;
  module: Seekable;
  /** Parent-local second the child's time 0 falls on. */
  start: number;
};

/**
 * Seeks every child active at parent-local `t` to its own local time and hides
 * the others. A hidden child is `display: none`: it costs no layout or paint,
 * and is not seeked until it shows again, when its seek draws its state from
 * scratch.
 */
export function seekChildren(children: Placed[], fps: number): Drive {
  const shown = children.map(() => true);
  return async (t) => {
    const seeks: Promise<void>[] = [];
    children.forEach((child, i) => {
      const local = localTime(t, child.start, fps);
      const active = local >= 0 && local < child.module.duration;
      if (active !== shown[i]) {
        child.host.style.display = active ? "" : "none";
        shown[i] = active;
      }
      if (active) seeks.push(child.module.seek(local));
    });
    await Promise.all(seeks);
  };
}

/**
 * `t − start`, snapped to the frame grid when it lies on it. Frame `n` of a
 * module rendered alone shows `n / fps`; in its parent the same frame would be
 * `(start·fps + n) / fps − start`, which floating point rounds differently. The
 * snap gives the child the exact time it gets alone, so the two render alike.
 */
export function localTime(t: number, start: number, fps: number): number {
  const local = t - start;
  const frame = Math.round(local * fps);
  return Math.abs(local * fps - frame) < 1e-6 ? frame / fps : local;
}

/** A child's declared timing in its sequence, before placement. */
export type Slot = { duration: number; start?: number; overlap?: number };

/**
 * Each child's start in a sequence: back to back by duration, `overlap`
 * seconds earlier than the previous child's end, or at its explicit `start`.
 * Returns how many seconds each child shares with the one before it.
 */
export function placeSequence(slots: Slot[]): { start: number; overlap: number }[] {
  let previous: { start: number; end: number } | undefined;
  return slots.map((slot) => {
    const start = slot.start ?? (previous?.end ?? 0) - (slot.overlap ?? 0);
    const end = start + slot.duration;
    const overlap =
      previous === undefined
        ? 0
        : Math.max(0, Math.min(previous.end, end) - Math.max(previous.start, start));
    previous = { start, end };
    return { start, overlap };
  });
}
