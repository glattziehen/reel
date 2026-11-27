import { chromium, type Page } from "playwright";
import { FindingsError, type Finding } from "../checks/findings.ts";
import type { ModuleRef } from "../project/config.ts";
import type { MediaInfo, ModuleInfo } from "../runtime/index.ts";
import type { FrameSources } from "../runtime/media.ts";
import type { ProbedElement } from "../runtime/probe.ts";
import { blockExternalRequests, networkContextOptions, networkLaunchArgs } from "./network.ts";
import type { Server } from "./server.ts";
import { untilAborted } from "../abort.ts";

/**
 * Draws the module at time `t` and returns the frame as an image. The capture
 * method lives behind this. When `signal` aborts, the capture stops at once:
 * the session closes and the call rejects with `signal.reason`. `scale`
 * shrinks the image (rastered at that scale, not resampled); default 1.
 */
export type Renderer = {
  capture(t: number, signal?: AbortSignal, scale?: number): Promise<Buffer>;
};

/** One Chromium process with one page that has booted the module. */
export type Session = Renderer & {
  duration: number;
  fps: number;
  /** Every mounted module with its place in time; see `ReelPage.modules`. */
  modules: ModuleInfo[];
  /** Every `<video>` and `<audio>` of the mounted modules; see `ReelPage.media`. */
  media: MediaInfo[];
  /** Makes each `<video>` show extracted frames by time; see `src/media/video.ts`. */
  useFrames(sources: FrameSources): Promise<void>;
  /** Problems seen after boot (blocked requests, page errors); boot problems throw instead. */
  findings: Finding[];
  /** Seeks to `t` like `capture` and walks the rendered tree; see `src/runtime/probe.ts`. */
  probe(t: number, signal?: AbortSignal): Promise<ProbedElement[]>;
  /**
   * Screenshots a standalone HTML document, `width` CSS pixels wide and as
   * tall as its content, in a second page of this browser. Contact sheets use
   * it; images must be inline `data:` URLs, since the network is blocked.
   */
  screenshotHtml(html: string, width: number): Promise<Buffer>;
  close(): Promise<void>;
};

export type SessionOptions = {
  /** Captured pixels per CSS pixel: 1 for full size, 0.5 for drafts. */
  scale: number;
  /** How long one seek and capture may take before the session is closed as failed. */
  captureTimeoutMs?: number;
};

const BOOT_TIMEOUT_MS = 30_000;
const CAPTURE_TIMEOUT_MS = 30_000;

function chromiumArgs(server: Server, scale: number): string[] {
  return [
    // Partial raster repaints only the invalidated part of a tile, so
    // anti-aliased edges there depend on earlier frames. Full raster removed
    // the differences measured between seek paths, at no measured cost.
    "--disable-partial-raster",
    // Rasters at `scale` while CSS keeps the project's viewport, so vw units
    // and media queries match the full render. Playwright's deviceScaleFactor
    // still rasters at full size, and a smaller viewport changes layout.
    `--force-device-scale-factor=${scale}`,
    ...networkLaunchArgs(server.origin),
  ];
}

/**
 * Launches Chromium, freezes its clock, loads the module page and waits until
 * the module is built. Throws `FindingsError` when the page fails to boot.
 */
export async function openSession(
  server: Server,
  ref: ModuleRef,
  options: SessionOptions,
): Promise<Session> {
  const browser = await chromium.launch({ args: chromiumArgs(server, options.scale) });
  try {
    const context = await browser.newContext({
      ...networkContextOptions,
      viewport: { width: ref.config.width, height: ref.config.height },
    });
    const findings: Finding[] = [];
    blockExternalRequests(context, server.origin, (finding) => findings.push(finding));
    const page = await context.newPage();
    // Date, timers and requestAnimationFrame stand still: only seek(t) changes
    // what the page shows. An installed clock runs until it is paused, and
    // pauseAt only moves forward, so installing at 0 failed under load
    // ("Cannot fast-forward to the past"). Installed a minute early, it is
    // still before 0 when paused. Nothing has loaded yet to see the early
    // time. (On the context instead, CSS animations no longer seek back.)
    await page.clock.install({ time: -60_000 });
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
        page.waitForFunction(
          () => window.__reel !== undefined || window.__reelFindings !== undefined,
          null,
          { timeout: BOOT_TIMEOUT_MS },
        ),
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
    const booted = await page.evaluate(() =>
      window.__reel === undefined
        ? { findings: window.__reelFindings! }
        : {
            duration: window.__reel.duration,
            fps: window.__reel.fps,
            modules: window.__reel.modules,
            media: window.__reel.media,
          },
    );
    // A blocked stylesheet stops the mount; its request's finding says why.
    if ("findings" in booted) throw new FindingsError([...findings, ...booted.findings]);
    const { duration, fps, modules, media } = booted;
    const cdp = await context.newCDPSession(page);

    const seek = async (t: number): Promise<void> => {
      let failed: Finding | undefined;
      try {
        // A module's seek rejects with an error carrying its finding, which
        // names the module's file; page.evaluate would keep only the message.
        const seeked = await page.evaluate(async (time) => {
          try {
            await window.__reel!.seek(time);
          } catch (error) {
            const finding = (error as { finding?: Finding }).finding;
            if (finding !== undefined) return { failed: finding };
            throw error;
          }
          return { problems: await window.__reel!.settle() };
        }, t);
        if ("failed" in seeked) failed = seeked.failed;
        else findings.push(...seeked.problems);
      } catch (error) {
        failed = runtimeError(error instanceof Error ? error.message : String(error));
      }
      if (failed !== undefined) throw new FindingsError([{ ...failed, time: [t, t] }]);
    };

    const captureFrame = async (t: number, scale: number): Promise<Buffer> => {
      await seek(t);
      // CDP directly: Playwright's page.screenshot adds work per call that a
      // fixed viewport does not need. optimizeForSpeed trades PNG size for a
      // faster zlib level; it measured fastest end to end (see plan: Rendering).
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "png",
        optimizeForSpeed: true,
        ...(scale === 1
          ? {}
          : { clip: { x: 0, y: 0, width: ref.config.width, height: ref.config.height, scale } }),
      });
      return Buffer.from(data, "base64");
    };

    const timeoutMs = options.captureTimeoutMs ?? CAPTURE_TIMEOUT_MS;
    /** Runs one seek-based step with the capture timeout, closing the browser when it overruns or `signal` aborts. */
    const guarded = async <T>(t: number, step: Promise<T>, signal?: AbortSignal): Promise<T> => {
      // One controller per step, fed by the timeout and by `signal`, with
      // both detached afterwards so the long-lived `signal` retains nothing.
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), timeoutMs);
      const forward = () => stop.abort();
      signal?.addEventListener("abort", forward, { once: true });
      if (signal?.aborted) forward();
      try {
        return await untilAborted(step, stop.signal);
      } catch (error) {
        if (!stop.signal.aborted) throw error;
        // The page is stuck or no longer wanted; closing it ends the step.
        await browser.close();
        if (signal?.aborted) throw signal.reason;
        throw new FindingsError([
          {
            ...runtimeError(`seek(${t}) did not settle within ${timeoutMs / 1000} s`),
            time: [t, t],
          },
        ]);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", forward);
      }
    };
    let sheetPage: Page | undefined;

    return {
      duration,
      fps,
      modules,
      media,
      findings,
      async useFrames(sources) {
        await page.evaluate((frames) => window.__reel!.useFrames(frames), sources);
      },
      capture: (t, signal, scale = 1) => guarded(t, captureFrame(t, scale), signal),
      probe: (t, signal) =>
        guarded(
          t,
          seek(t).then(() => page.evaluate(() => window.__reel!.probe())),
          signal,
        ),
      async screenshotHtml(html, width) {
        sheetPage ??= await context.newPage();
        await sheetPage.setViewportSize({ width, height: 1 });
        await sheetPage.setContent(html);
        return sheetPage.screenshot({ fullPage: true });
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
