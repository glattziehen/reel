import { frameControlArgs, macDraftArgs, withFrames } from "./draft.ts";
import type { Browser, BrowserContext, Page } from "playwright";
import { launchChromium } from "./launch.ts";
import { FindingsError, type Finding } from "../checks/findings.ts";
import type { Samples } from "../runtime/frames.ts";
import type { ClipInfo, FrameSources, MediaInfo, PageFinding } from "../runtime/index.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
import { untilAborted } from "../abort.ts";
import { blockExternalRequests, networkContextOptions, networkLaunchArgs } from "./network.ts";
import { retryScreenshot } from "./screenshot.ts";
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
 * How a frame is encoded. `png` is exact, for anything that compares or
 * measures pixels. `jpeg` is lossy and much cheaper on gradients and footage,
 * for frames that are only looked at or re-encoded.
 */
export type ImageFormat = "png" | "jpeg";

/**
 * `scale` sizes the image (rastered at that scale, not resampled); default 1.
 * `clip` captures only that region, in canvas pixels. Default format `png`.
 */
type Shot = { scale?: number; format?: ImageFormat; clip?: Rect };

/**
 * Draws one frame and returns it as an image. The capture method lives behind
 * this. When `signal` aborts, the capture stops at once: the session closes
 * and the call rejects with `signal.reason`.
 */
export type Renderer = {
  capture(frame: number, signal?: AbortSignal, shot?: Shot): Promise<Buffer>;
};

/**
 * A page of its own: a fresh browser context (no storage, cache or window
 * state from another page) that has loaded and mounted the video. Each call
 * works on the frame the page shows now. A step that overruns the capture
 * timeout, or whose `signal` aborts, closes the view and rejects.
 */
export type View = {
  /**
   * Seeks to `frame`; fails with a `FindingsError` carrying the page's
   * finding, at `frame`. A run of frames is seeked in one call to the page,
   * so the page draws none of them but the last; a failure names only the
   * frame whose seek threw, as `Session.probeRun`.
   */
  seek(frame: number | number[], signal?: AbortSignal): Promise<void>;
  /** Screenshots the whole frame the page shows now, without seeking: a PNG unless `shot` says otherwise. */
  screenshot(signal?: AbortSignal, shot?: Pick<Shot, "format">): Promise<Buffer>;
  /** Walks the rendered tree as it is now; see `src/runtime/probe.ts`. */
  probe(signal?: AbortSignal): Promise<ProbedElement[]>;
  /** Runs `fn` in the page, such as waiting for its next frames before a screenshot. */
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A, signal?: AbortSignal): Promise<R>;
  close(): Promise<void>;
};

/** One Chromium process with one page that has mounted the video. */
export type Session = Renderer & {
  info: VideoInfo;
  /** Problems seen after boot (blocked requests, page errors), from every page; boot problems throw instead. */
  findings: Finding[];
  /** Notes the page found at boot (`timeline_cut`). */
  bootFindings: Finding[];
  /** Seeks to `frame` as `capture` does and walks the rendered tree; see `src/runtime/probe.ts`. */
  probe(frame: number, signal?: AbortSignal): Promise<ProbedElement[]>;
  /** `probe` for each of `frames`, in one call to the page. */
  probeRun(frames: number[], signal?: AbortSignal): Promise<ProbedElement[][]>;
  /**
   * Makes each `<video>` show extracted frames from the next capture on, in
   * this page and every view opened after; see `src/media/video.ts`.
   */
  useFrames(sources: FrameSources, captures: Samples[]): Promise<void>;
  /**
   * Opens a fresh view in this browser: a new context, page load and mount,
   * so nothing a seek left behind in another page reaches it. Throws
   * `FindingsError` when the video does not mount.
   */
  open(signal?: AbortSignal): Promise<View>;
  /**
   * Screenshots a standalone HTML document, `width` CSS pixels wide and as
   * tall as its content, in a second page of this browser. Contact sheets use
   * it; images must be inline `data:` URLs, since the network is blocked.
   */
  screenshotHtml(html: string, width: number): Promise<Buffer>;
  close(): Promise<void>;
};

export type SessionOptions = {
  /** Full-frame JPEG captures for draft playback. */
  draft?: boolean;
  /** Captured pixels per CSS pixel: 1 for full size, 0.5 for drafts. */
  scale: number;
  /** The name of the project's video the page mounts. */
  video: string;
};

const BOOT_TIMEOUT_MS = 30_000;
const CAPTURE_TIMEOUT_MS = 30_000;
const GUESS = { width: 1920, height: 1080 };
/**
 * After the H.264 encode, 80 lost 0.7 dB more than 90 on gradients, and 95
 * gained 0.2 dB for 5% more CPU in a full render.
 */
const JPEG_QUALITY = 90;

type Booted = { info: VideoInfo; findings: PageFinding[] };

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
    // Hinting snaps glyphs to the pixel grid, so text that moves or scales
    // slowly jumps between grid positions and its word gaps change from frame
    // to frame. Unhinted glyphs follow their exact positions; measured on a
    // slow zoom, the largest frame-to-frame change of a word gap fell from
    // 2.0 to 0.7 px, at no measured cost.
    "--font-render-hinting=none",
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
    const args = chromiumArgs(server, deviceScale);
    const frameControl = options.draft === true && process.platform === "linux" && clipScale === 1;
    if (frameControl) args.push(...frameControlArgs);
    if (options.draft && process.platform === "darwin") args.push(...macDraftArgs);
    const browser = await launchChromium(args);
    try {
      return await start(browser, server, options, clipScale, frameControl);
    } catch (error) {
      await browser.close();
      throw error;
    }
  };
  try {
    return await open(options.scale, 1);
  } catch (error) {
    if (!(error instanceof ViewportChanged)) throw error;
    // A draft rasters at full size and scales the capture: slower, same
    // layout. Enlarging the capture that way would only stretch 1× pixels.
    if (options.scale > 1) throw new Error(error.message);
    return open(1, options.scale);
  }
}

/**
 * A device scale factor below 1 rounds an odd viewport side up (181 CSS px
 * became 182 at 0.5), which changes layout against the full render.
 */
class ViewportChanged extends Error {
  constructor(scale: number, actual: [number, number], wanted: VideoInfo) {
    super(
      `at device scale ${scale} Chromium laid the page out at ${actual[0]}×${actual[1]} CSS px, not the video's ${wanted.width}×${wanted.height}`,
    );
  }
}

/** A page in a context of its own, with the unguarded steps every view and the session use. */
type Loaded = {
  context: BrowserContext;
  page: Page;
  /** Loads the page and waits for the mount; throws `FindingsError` when it fails. */
  load(): Promise<Booted>;
  seek(target: number | number[]): Promise<void>;
  /** A frame, or a run of frames whose browser errors keep no frame; one walk a frame. */
  seekAndProbe(target: number | number[]): Promise<ProbedElement[][]>;
  screenshot(info: VideoInfo, scale: number, format: ImageFormat, clip?: Rect): Promise<Buffer>;
  probe(): Promise<ProbedElement[]>;
  useFrames(sources: FrameSources, captures: Samples[]): Promise<void>;
};

/**
 * Opens a context and page on the video's page. Problems after boot go to
 * `shared`; problems during a `load` are thrown with it.
 */
async function openPage(
  browser: Browser,
  server: Server,
  video: string,
  viewport: { width: number; height: number },
  shared: Finding[],
  frameControl: boolean,
): Promise<Loaded> {
  const context = await browser.newContext({ ...networkContextOptions, viewport });
  // This page's own, so a failed seek takes the frame only for what this page saw meanwhile.
  const findings: Finding[] = [];
  const report = (...found: Finding[]) => {
    findings.push(...found);
    shared.push(...found);
  };
  try {
    blockExternalRequests(context, server.origin, report);
    const page = await context.newPage();
    // Date stands at 0, so a video that reads the clock draws the same on
    // every worker and run. Timers keep running: React schedules the reveal
    // of suspended content on one, and a paused clock never fired it (the
    // first frame of a video that suspends at boot never came). A video
    // driven by a timer is caught by lint and by the determinism check.
    await page.clock.setFixedTime(0);
    let booting = true;
    let bootErrors: Finding[] = [];
    page.on("pageerror", (error) => {
      if (booting) bootErrors.push(runtimeError(error.message));
      else report(runtimeError(error.message));
    });
    const cdp = await context.newCDPSession(page);
    const drive = <T>(work: () => Promise<T>) => (frameControl ? withFrames(cdp, work) : work());
    let direct = frameControl;
    /**
     * Seeks to each of `frames` in turn and, with `probe`, walks the tree
     * after each, all in one call: a run of frames costs one round trip, not
     * two a frame. Returns the walks, one JSON string a frame. An array is a
     * run, whose browser events cannot be told apart by frame, even of one.
     */
    const seek = async (target: number | number[], probe: boolean): Promise<string[]> => {
      const run = Array.isArray(target);
      const frames = run ? target : [target];
      const before = findings.length;
      // The page rejects with an error carrying its finding;
      // page.evaluate would keep only the message.
      const result = await page.evaluate(
        async ([all, walk]) => {
          const settled: PageFinding[] = [];
          const probed: string[] = [];
          for (const [index, at] of all.entries()) {
            try {
              await window.__reel!.seek(at);
            } catch (error) {
              const finding = (error as { finding?: PageFinding }).finding;
              if (finding !== undefined) return { settled, failed: index, finding };
              throw error;
            }
            settled.push(...(await window.__reel!.settle()));
            // One JSON string: see `probe` below.
            if (walk) probed.push(JSON.stringify(window.__reel!.probe()));
          }
          return { settled, probed };
        },
        [frames, probe] as const,
      );
      report(...result.settled);
      if ("probed" in result) return result.probed;
      const transform = server.errors();
      // A render above the video's fps seeks between frames; findings name the frame it falls in.
      const whole = Math.floor(frames[result.failed]!);
      const at = (finding: Finding): Finding => ({ ...finding, frames: [whole, whole] });
      if (run) {
        // Browser events and Vite's errors of a run name no frame of their
        // own: only the failed seek's finding is known to be at its frame.
        throw new FindingsError([...findings, ...transform, at(result.finding)]);
      }
      // As at boot: a module Vite could not transform, or a blocked request,
      // says more than the page's "Failed to fetch" does.
      // Findings from before this seek keep no frame; those it caused get it.
      throw new FindingsError([
        ...findings.slice(0, before),
        ...findings.slice(before).map(at),
        ...(transform.length > 0 ? transform : [result.finding]).map(at),
      ]);
    };
    return {
      context,
      page,
      load: () =>
        drive(async () => {
          booting = true;
          bootErrors = [];
          await page.goto(`${server.pageUrl}?video=${video}`);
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
            const failed = "failed" in booted ? booted.failed : [];
            throw new FindingsError([
              ...findings,
              ...(transform.length > 0 ? transform : [...bootErrors, ...failed]),
            ]);
          }
          booting = false;
          return booted;
        }),
      seek: async (target) => void (await seek(target, false)),
      seekAndProbe: async (target) => (await seek(target, true)).map((one) => JSON.parse(one)),
      async screenshot(info, scale, format, clip) {
        if (direct && format === "jpeg" && clip === undefined && scale === 1) {
          const result = await cdp
            .send("HeadlessExperimental.beginFrame", {
              screenshot: { format, quality: JPEG_QUALITY, optimizeForSpeed: true },
            })
            .catch(() => undefined);
          if (result?.screenshotData) return Buffer.from(result.screenshotData, "base64");
          direct = false;
        }
        // CDP directly: Playwright's page.screenshot adds work per call that a
        // fixed viewport does not need. optimizeForSpeed trades PNG size for a
        // faster zlib level; it measured fastest end to end.
        const { data } = await retryScreenshot(() =>
          drive(() =>
            cdp.send("Page.captureScreenshot", {
              format,
              ...(format === "jpeg" ? { quality: JPEG_QUALITY } : {}),
              optimizeForSpeed: true,
              ...(clip !== undefined
                ? { clip: { x: clip.x, y: clip.y, width: clip.w, height: clip.h, scale } }
                : scale === 1
                  ? {}
                  : { clip: { x: 0, y: 0, width: info.width, height: info.height, scale } }),
            }),
          ),
        );
        return Buffer.from(data, "base64");
      },
      // One JSON string: Playwright's value serializer took ten times longer
      // than the walk on a frame of a thousand elements.
      probe: async () =>
        JSON.parse(await page.evaluate(() => JSON.stringify(window.__reel!.probe()))),
      async useFrames(sources, captures) {
        await page.evaluate(([one, two]) => window.__reel!.useFrames(one, two), [
          sources,
          captures,
        ] as const);
      },
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function start(
  browser: Browser,
  server: Server,
  options: SessionOptions,
  clipScale: number,
  frameControl: boolean,
): Promise<Session> {
  const findings: Finding[] = [];
  const main = await openPage(browser, server, options.video, GUESS, findings, frameControl);
  // Most videos are 1920×1080. Another size reloads at that size, so the
  // first render already sees the viewport it is captured at.
  let booted = await main.load();
  const { width, height } = booted.info;
  if (width !== GUESS.width || height !== GUESS.height) {
    await main.page.setViewportSize({ width, height });
    booted = await main.load();
    if (booted.info.width !== width || booted.info.height !== height) {
      throw new FindingsError([
        ...findings,
        runtimeError(
          `the video's size depends on the window's: ${width}×${height} at 1920×1080, then ${booted.info.width}×${booted.info.height} at ${width}×${height}; give <Reel> a fixed width and height`,
        ),
      ]);
    }
  }
  const { info } = booted;
  if (options.scale !== 1 && clipScale === 1) {
    const [w, h] = await main.page.evaluate(() => [window.innerWidth, window.innerHeight]);
    if (w !== info.width || h !== info.height) {
      throw new ViewportChanged(options.scale, [w!, h!], info);
    }
  }
  const close = () => browser.close();
  let sheetPage: Page | undefined;
  let frames: [FrameSources, Samples[]] | undefined;
  /** A fresh page that has mounted the video and shows extracted frames. */
  const load = async (): Promise<Loaded> => {
    const loaded = await openPage(browser, server, options.video, info, findings, frameControl);
    try {
      await loaded.load();
      if (frames !== undefined) await loaded.useFrames(...frames);
      return loaded;
    } catch (error) {
      await loaded.context.close().catch(() => {});
      throw error;
    }
  };
  // A page booted once has only mounted, as a fresh view has, so the first
  // `open` takes it as its view and saves a page load. One reloaded at the
  // video's size keeps what the first mount stored, so it is no fresh view.
  // Until then it is spare; once the session seeks a page of its own, it keeps one.
  const isReloaded = width !== GUESS.width || height !== GUESS.height;
  let spare: Loaded | undefined = isReloaded ? undefined : main;
  let own: Promise<Loaded> | undefined = isReloaded ? Promise.resolve(main) : undefined;
  const ownPage = (): Promise<Loaded> => {
    own ??= spare === undefined ? load() : Promise.resolve(spare);
    spare = undefined;
    return own;
  };

  return {
    info,
    findings,
    bootFindings: booted.findings,
    capture: (frame, signal, { scale = 1, format = "png", clip } = {}) =>
      guarded(
        `seek(${frame})`,
        frame,
        ownPage().then(async (page) => {
          await page.seek(frame);
          return page.screenshot(info, scale * clipScale, format, clip);
        }),
        close,
        signal,
      ),
    probe: (frame, signal) =>
      guarded(
        `seek(${frame})`,
        frame,
        ownPage().then(async (page) => (await page.seekAndProbe(frame))[0]!),
        close,
        signal,
      ),
    probeRun: (frames, signal) =>
      guarded(
        `seeking frames ${frames[0]} to ${frames.at(-1)}`,
        undefined,
        ownPage().then((page) => page.seekAndProbe(frames)),
        close,
        signal,
      ),
    async useFrames(sources, captures) {
      frames = [sources, captures];
      await (spare ?? (await own))?.useFrames(sources, captures);
    },
    async open(signal) {
      const booted = spare;
      spare = undefined;
      const loading = booted === undefined ? load() : Promise.resolve(booted);
      // A load that overruns closes its context once it exists.
      const view = await guarded(
        "loading the page",
        undefined,
        loading,
        async () => {
          await loading.then((loaded) => loaded.context.close()).catch(() => {});
        },
        signal,
      );
      const shut = () => view.context.close().catch(() => {});
      const step = <T>(
        what: string,
        frame: number | undefined,
        work: Promise<T>,
        s?: AbortSignal,
      ) => guarded(what, frame, work, shut, s);
      return {
        seek: (target, s) =>
          Array.isArray(target)
            ? step(
                `seeking frames ${target[0]} to ${target.at(-1)}`,
                undefined,
                view.seek(target),
                s,
              )
            : step(`seek(${target})`, target, view.seek(target), s),
        screenshot: (s, { format = "png" } = {}) =>
          step("a screenshot", undefined, view.screenshot(info, clipScale, format), s),
        probe: (s) => step("probing the page", undefined, view.probe(), s),
        evaluate: (fn, arg, s) =>
          step(
            "an in-page measurement",
            undefined,
            view.page.evaluate(fn as (arg: unknown) => unknown, arg) as Promise<never>,
            s,
          ),
        close: shut,
      };
    },
    async screenshotHtml(html, width) {
      const page = (sheetPage ??= await (await ownPage()).context.newPage());
      await page.setViewportSize({ width, height: 1 });
      await page.setContent(html);
      return retryScreenshot(() => page.screenshot({ fullPage: true }));
    },
    close,
  };
}

/**
 * Runs one step with the capture timeout. When it overruns or `signal`
 * aborts, `stop` ends the stuck page and the step rejects: with
 * `signal.reason`, or with a `runtime_error` naming `what`, at `frame` if given.
 */
async function guarded<T>(
  what: string,
  frame: number | undefined,
  step: Promise<T>,
  stop: () => Promise<unknown>,
  signal?: AbortSignal,
): Promise<T> {
  // One controller per step, fed by the timeout and by `signal`, with
  // both detached afterwards so the long-lived `signal` retains nothing.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), CAPTURE_TIMEOUT_MS);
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
        ...runtimeError(`${what} did not settle within ${CAPTURE_TIMEOUT_MS / 1000} s`),
        ...(frame === undefined
          ? {}
          : { frames: [Math.floor(frame), Math.floor(frame)] as [number, number] }),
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
