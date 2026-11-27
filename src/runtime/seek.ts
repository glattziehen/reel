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
  return {
    duration,
    async seek(t) {
      await drive(t);
      // Read animations after the driver ran: a tween may have just made an
      // element visible and so started its CSS animation.
      for (const animation of root.getAnimations()) {
        animation.pause();
        animation.currentTime = t * 1000;
      }
    },
  };
}
