import { chromium, type Browser, type Page } from "playwright";
import { FindingsError, type Finding } from "../checks/findings.ts";
import type { ProbedElement } from "../runtime/probe.ts";
import type { Window } from "../runtime/frames.ts";
import type { ClipInfo, FrameSources, MediaInfo, PageFinding } from "../runtime/index.ts";
import { untilAborted } from "../abort.ts";
import { blockExternalRequests, networkContextOptions, networkLaunchArgs } from "./network.ts";
import type { Server } from "./server.ts";

/** What the page reports once the video is mounted; see `ReelPage`. */
export type VideoInfo = {
  width: number;
  height: number;
  fps: number;
  frames: number;
  clips: ClipInfo[];
  /** Every `<video>` and `<audio>` in the tree at boot. */
  media: MediaInfo[];
};

/**
 * Draws one frame and returns it as a PNG. The capture method lives behind
 * this. When `signal` aborts, the capture stops at once: the session closes
 * and the call rejects with `signal.reason`. `scale` shrinks the image
 * (rastered at that scale, not resampled); default 1.
 */
export type Renderer = {
  capture(frame: number, signal?: AbortSignal, scale?: number): Promise<Buffer>;
};

/** One Chromium process with one page that has mounted the video. */
export type Session = Renderer & {
  info: VideoInfo;
  /** Problems seen after boot (blocked requests, page errors); boot problems throw instead. */
  findings: Finding[];
  /** Warnings the page found at boot (`timeline_cut`). */
  bootFindings: Finding[];
  /** Seeks to `frame` as `capture` does and walks the rendered tree; see `src/runtime/probe.ts`. */
  probe(frame: number, signal?: AbortSignal): Promise<ProbedElement[]>;
  /** Makes each `<video>` show extracted frames from the next capture on; see `src/media/video.ts`. */
  useFrames(sources: FrameSources, captures: Window[]): Promise<void>;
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
const GUESS = { width: 1920, height: 1080 };

type Booted = { info: VideoInfo; findings: PageFinding[] };
const CAPTURE_TIMEOUT_MS = 30_000;

export function chromiumArgs(server: Server, scale: number): string[] {
  return [
    // Partial raster repaints only the invalidated part of a tile, so
    // anti-aliased edges there depend on earlier frames. Full raster removed
    // the differences measured between seek paths, at no measured cost.
    "--disable-partial-raster",
    // LCD anti-aliasing tints glyph edges, which is wrong in a video, and
    // Chromium turns it on or off by a layer's history, so frames differed by
    // seek path.
    "--disable-lcd-text",
    // Rasters at `scale` while CSS keeps the project's viewport, so vw units
    // and media queries match the full render. Playwright's deviceScaleFactor
    // still rasters at full size, and a smaller viewport changes layout.
    `--force-device-scale-factor=${scale}`,
    ...networkLaunchArgs(server.origin),
  ];
}

/**
 * Launches Chromium, loads the page and waits until the video is mounted.
 * Throws `FindingsError` when it does not mount.
 */
export async function openSession(server: Server, options: SessionOptions): Promise<Session> {
  const open = async (deviceScale: number, clipScale: number) => {
    const browser = await chromium.launch({ args: chromiumArgs(server, deviceScale) });
    try {
      return await boot(browser, server, options, clipScale);
    } catch (error) {
      await browser.close();
      throw error;
    }
  };
  try {
    return await open(options.scale, 1);
  } catch (error) {
    if (!(error instanceof ViewportChanged)) throw error;
    // Rasters at full size and scales the capture: slower, same layout.
    return open(1, options.scale);
  }
}

/**
 * A device scale factor below 1 rounds an odd viewport side up (181 CSS px
 * became 182 at 0.5), which changes layout against the full render.
 */
class ViewportChanged extends Error {}

async function boot(
  browser: Browser,
  server: Server,
  options: SessionOptions,
  clipScale: number,
): Promise<Session> {
  const context = await browser.newContext({ ...networkContextOptions, viewport: GUESS });
  const findings: Finding[] = [];
  blockExternalRequests(context, server.origin, (finding) => findings.push(finding));
  const page = await context.newPage();
  // Date stands at 0, so a video that reads the clock draws the same on
  // every worker and run. Timers keep running: React schedules the reveal
  // of suspended content on one, and a paused clock never fired it (the
  // first frame of a video that suspends at boot never came).
  await page.clock.setFixedTime(0);
  let booting = true;
  let bootErrors: Finding[] = [];
  page.on("pageerror", (error) => {
    (booting ? bootErrors : findings).push(runtimeError(error.message));
  });
  const load = async (): Promise<Booted> => {
    bootErrors = [];
    await page.goto(server.pageUrl);
    try {
      await page.waitForFunction(
        () =>
          window.__reel !== undefined ||
          window.__reelFindings !== undefined ||
          window.__reelPageError === true,
        null,
        { timeout: BOOT_TIMEOUT_MS },
      );
    } catch {
      bootErrors.push(
        runtimeError(`the video did not finish mounting within ${BOOT_TIMEOUT_MS / 1000} s`),
      );
    }
    const booted = await page.evaluate(() => {
      const reel = window.__reel;
      if (reel === undefined) return { failed: window.__reelFindings ?? [] };
      const { width, height, fps, frames, clips, findings, media } = reel;
      return { info: { width, height, fps, frames, clips, media }, findings };
    });
    if ("failed" in booted || bootErrors.length > 0) {
      // A module Vite could not transform explains a failed import better
      // than the page can; a blocked request may be why the page failed.
      const transform = server.errors();
      const page = "failed" in booted ? booted.failed : [];
      throw new FindingsError([
        ...findings,
        ...(transform.length > 0 ? transform : [...bootErrors, ...page]),
      ]);
    }
    return booted;
  };
  // Most videos are 1920×1080. Another size reloads at that size, so the
  // first render already sees the viewport it is captured at.
  let booted = await load();
  const { width, height } = booted.info;
  if (width !== GUESS.width || height !== GUESS.height) {
    await page.setViewportSize({ width, height });
    booted = await load();
    if (booted.info.width !== width || booted.info.height !== height) {
      throw new FindingsError([
        ...findings,
        runtimeError(
          `the video's size depends on the window's: ${width}×${height} at 1920×1080, then ${booted.info.width}×${booted.info.height} at ${width}×${height}; give <Reel> a fixed width and height`,
        ),
      ]);
    }
  }
  booting = false;
  if (options.scale !== 1 && clipScale === 1) {
    const [w, h] = await page.evaluate(() => [window.innerWidth, window.innerHeight]);
    if (w !== booted.info.width || h !== booted.info.height) {
      throw new ViewportChanged();
    }
  }
  const cdp = await context.newCDPSession(page);
  const timeoutMs = options.captureTimeoutMs ?? CAPTURE_TIMEOUT_MS;
  const close = () => browser.close();
  let sheetPage: Page | undefined;

  const seek = async (frame: number): Promise<void> => {
    const before = findings.length;
    // The page rejects with an error carrying its finding;
    // page.evaluate would keep only the message.
    const result = await page.evaluate(async (at) => {
      try {
        await window.__reel!.seek(at);
      } catch (error) {
        const finding = (error as { finding?: PageFinding }).finding;
        if (finding !== undefined) return finding;
        throw error;
      }
      return { settled: await window.__reel!.settle() };
    }, frame);
    if ("settled" in result) {
      findings.push(...result.settled);
      return;
    }
    // As at boot: a module Vite could not transform, or a blocked request,
    // says more than the page's "Failed to fetch" does.
    // Findings from before this seek keep no frame; those it caused get it.
    const transform = server.errors();
    const at = (finding: Finding): Finding => ({ ...finding, frames: [frame, frame] });
    throw new FindingsError([
      ...findings.slice(0, before),
      ...findings.slice(before).map(at),
      ...(transform.length > 0 ? transform : [result]).map(at),
    ]);
  };
  const screenshot = async (asked: number): Promise<Buffer> => {
    const scale = asked * clipScale;
    // CDP directly: Playwright's page.screenshot adds work per call that a
    // fixed viewport does not need. optimizeForSpeed trades PNG size for a
    // faster zlib level; it measured fastest end to end (see plan: Rendering).
    const { width, height } = booted.info;
    const { data } = await cdp.send("Page.captureScreenshot", {
      format: "png",
      optimizeForSpeed: true,
      ...(scale === 1 ? {} : { clip: { x: 0, y: 0, width, height, scale } }),
    });
    return Buffer.from(data, "base64");
  };

  return {
    info: booted.info,
    findings,
    bootFindings: booted.findings,
    async useFrames(sources, captures) {
      await page.evaluate(([one, two]) => window.__reel!.useFrames(one, two), [
        sources,
        captures,
      ] as const);
    },
    capture: (frame, signal, scale = 1) =>
      guarded(
        timeoutMs,
        frame,
        seek(frame).then(() => screenshot(scale)),
        close,
        signal,
      ),
    probe: (frame, signal) =>
      guarded(
        timeoutMs,
        frame,
        seek(frame).then(async () =>
          // One JSON string: Playwright's value serializer took ten times
          // longer than the walk on a frame of a thousand elements.
          JSON.parse(await page.evaluate(() => JSON.stringify(window.__reel!.probe()))),
        ),
        close,
        signal,
      ),
    async screenshotHtml(html, width) {
      sheetPage ??= await context.newPage();
      await sheetPage.setViewportSize({ width, height: 1 });
      await sheetPage.setContent(html);
      return sheetPage.screenshot({ fullPage: true });
    },
    close,
  };
}

/**
 * Runs one seek and capture with the capture timeout. When it overruns or
 * `signal` aborts, `stop` ends the stuck page and the step rejects: with
 * `signal.reason`, or with a `runtime_error` at `frame`.
 */
async function guarded<T>(
  timeoutMs: number,
  frame: number,
  step: Promise<T>,
  stop: () => Promise<void>,
  signal?: AbortSignal,
): Promise<T> {
  // One controller per step, fed by the timeout and by `signal`, with
  // both detached afterwards so the long-lived `signal` retains nothing.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  const forward = () => abort.abort();
  signal?.addEventListener("abort", forward, { once: true });
  if (signal?.aborted) forward();
  try {
    return await untilAborted(step, abort.signal);
  } catch (error) {
    if (!abort.signal.aborted) throw error;
    await stop();
    if (signal?.aborted) throw signal.reason;
    throw new FindingsError([
      {
        ...runtimeError(`seek(${frame}) did not settle within ${timeoutMs / 1000} s`),
        frames: [frame, frame],
      },
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forward);
  }
}

function runtimeError(message: string): Finding {
  return {
    code: "runtime_error",
    severity: "error",
    message: `the page threw: ${message}`,
    fix: "fix the error in the component that threw",
  };
}
