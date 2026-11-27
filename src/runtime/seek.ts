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
