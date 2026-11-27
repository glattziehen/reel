import { chromium } from "playwright";
import { FindingsError, type Finding } from "../checks/findings.ts";
import type { ModuleRef } from "../project/config.ts";
import { blockExternalRequests } from "./network.ts";
import type { Server } from "./server.ts";

/** Draws the module at time `t` and returns the frame as an image. The capture method lives behind this. */
export type Renderer = { capture(t: number): Promise<Buffer> };

/** One Chromium process with one page that has booted the module. */
export type Session = Renderer & {
  duration: number;
  fps: number;
  /** Problems seen after boot (blocked requests, page errors); boot problems throw instead. */
  findings: Finding[];
  close(): Promise<void>;
};

export type SessionOptions = {
  /** Captured pixels per CSS pixel: 1 for full size, 0.5 for drafts. */
  scale: number;
};

const BOOT_TIMEOUT_MS = 30_000;

// Partial raster repaints only the invalidated part of a tile, so
// anti-aliased edges there depend on earlier frames. Full raster makes a
// frame the same whichever seek path reached it, at no measured cost.
const CHROMIUM_ARGS = ["--disable-partial-raster"];

/**
 * Launches Chromium, freezes its clock, loads the module page and waits until
 * the module is built. Throws `FindingsError` when the page fails to boot.
 */
export async function openSession(
  server: Server,
  ref: ModuleRef,
  options: SessionOptions,
): Promise<Session> {
  const browser = await chromium.launch({ args: CHROMIUM_ARGS });
  try {
    const context = await browser.newContext({
      viewport: {
        width: Math.round(ref.config.width * options.scale),
        height: Math.round(ref.config.height * options.scale),
      },
    });
    const findings: Finding[] = [];
    await blockExternalRequests(context, server.origin, (finding) => findings.push(finding));
    const page = await context.newPage();
    // Date, timers and requestAnimationFrame stand still: only seek(t) changes what the page shows.
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(0);
    const pageError = new Promise<never>((_, reject) => {
      page.on("pageerror", (error) => {
        findings.push(runtimeError(error.message));
        reject(error);
      });
    });
    pageError.catch(() => {});

    await page.goto(server.pageUrl);
    try {
      await Promise.race([
        page.waitForFunction(() => window.__reel !== undefined, null, { timeout: BOOT_TIMEOUT_MS }),
        pageError,
      ]);
    } catch {
      if (findings.length === 0) {
        findings.push(
          runtimeError(`the module did not finish building within ${BOOT_TIMEOUT_MS / 1000} s`),
        );
      }
      throw new FindingsError(findings.splice(0));
    }
    if (options.scale !== 1) {
      // A fractional deviceScaleFactor still rasters at full size; a scaled
      // stage in a smaller viewport rasters fewer pixels and captures faster.
      await page.addStyleTag({
        content: `#reel-stage { transform: scale(${options.scale}); transform-origin: 0 0; }`,
      });
    }
    const { duration, fps } = await page.evaluate(() => ({
      duration: window.__reel!.duration,
      fps: window.__reel!.fps,
    }));
    const cdp = await context.newCDPSession(page);

    return {
      duration,
      fps,
      findings,
      async capture(t) {
        try {
          await page.evaluate(async (time) => {
            await window.__reel!.seek(time);
            await document.fonts.ready;
          }, t);
        } catch (error) {
          throw new FindingsError([
            {
              ...runtimeError(error instanceof Error ? error.message : String(error)),
              time: [t, t],
            },
          ]);
        }
        // CDP directly: Playwright's page.screenshot adds work per call that a
        // fixed viewport does not need. optimizeForSpeed trades PNG size for a
        // faster zlib level; it measured fastest end to end (see plan: Rendering).
        const { data } = await cdp.send("Page.captureScreenshot", {
          format: "png",
          optimizeForSpeed: true,
        });
        return Buffer.from(data, "base64");
      },
      close: () => browser.close(),
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

function runtimeError(message: string): Finding {
  return {
    code: "runtime_error",
    severity: "error",
    message: `the page threw: ${message}`,
    fix: "fix the error in the module's scene.js or scene.html",
  };
}
