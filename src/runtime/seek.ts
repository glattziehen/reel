import { flushSync } from "react-dom";
import { videoFrame } from "../lib/frame.ts";
import { stage } from "../lib/reel.tsx";
import { fitText } from "./fit.ts";

/**
 * Seeks the video to `frame`: React renders and commits it synchronously
 * (effects included, so a canvas drawn in an effect is drawn), the page
 * waits until the video's Suspense boundary shows no fallback, and every CSS
 * and Web Animation is paused at its clip's local time, and then `data-fit`
 * text is fitted to the layout that shows. `fps` is read on each seek: a
 * hot update in the viewer may change it.
 */
export function createSeek(fps: () => number, root: HTMLElement): (frame: number) => Promise<void> {
  // getAnimations() drops a finished animation without fill once its time
  // passes its end, so seeking back would leave it at the wrong time. Keep
  // every animation seen until it is cancelled or its element leaves the tree.
  const animations = new Set<Animation>();
  return async (frame) => {
    flushSync(() => videoFrame.set(frame));
    await stage.ready();
    const rate = fps();
    for (const animation of root.getAnimations({ subtree: true })) animations.add(animation);
    for (const animation of animations) {
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
      if (animation.playState === "idle" || target === null || !target.isConnected) {
        animations.delete(animation);
        continue;
      }
      const clip = target.closest<HTMLElement>("[data-reel-clip]");
      const local = frame - Number(clip?.dataset["reelStart"] ?? 0);
      animation.pause();
      animation.currentTime = (local * 1000) / rate;
    }
    const { width, height } = stage.info!;
    await fitText(root, Math.min(width, height));
  };
}
