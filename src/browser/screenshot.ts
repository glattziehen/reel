import { setTimeout as delay } from "node:timers/promises";

const ATTEMPTS = 5;
const PAUSE_MS = 100;

/**
 * Takes a screenshot with `shoot`, again if Chromium could not. On macOS with
 * WebGL on Metal, a page's first one fails now and then, at worst in 4% of
 * launches; the cause is unknown. The page keeps its state, so a later attempt
 * shows the same frame. At once it fails again, hence the pause.
 */
export async function retryScreenshot<T>(shoot: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await shoot();
    } catch (error) {
      const isTransient =
        process.platform === "darwin" &&
        error instanceof Error &&
        error.message.includes("Unable to capture screenshot");
      if (!isTransient || attempt === ATTEMPTS) throw error;
      await delay(PAUSE_MS);
    }
  }
}
