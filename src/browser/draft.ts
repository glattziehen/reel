import type { CDPSession } from "playwright";
import { setTimeout as delay } from "node:timers/promises";

// Headless shell stops ticking on its own with these flags. One beginFrame
// paints the seek and returns its pixels without waiting for a display tick.
export const frameControlArgs = [
  "--enable-begin-frame-control",
  "--run-all-compositor-stages-before-draw",
];

// beginFrame crashes headless Chromium on macOS. Let Chromium paint at
// its own pace and take ordinary screenshots without waiting for vsync.
export const macDraftArgs = ["--disable-frame-rate-limit", "--disable-gpu-vsync"];

/** Mounting can itself wait for animation frames. So can a clipped screenshot. */
export async function withFrames<T>(cdp: CDPSession, work: () => Promise<T>): Promise<T> {
  let done = false;
  const tick = async () => {
    while (!done) {
      await cdp.send("HeadlessExperimental.beginFrame");
      await delay(10);
    }
  };
  // A browser without frame control drives the page itself.
  const ticking = tick().catch(() => {});
  try {
    return await work();
  } finally {
    done = true;
    // Chromium rejects a second beginFrame while the first is in flight.
    await ticking;
  }
}
