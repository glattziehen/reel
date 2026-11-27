import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { FindingsError, type Finding } from "../checks/findings.ts";
import type { ModuleRef } from "../project/config.ts";
import type { MediaInfo, ModuleInfo } from "../runtime/index.ts";
import type { FrameSources } from "../runtime/media.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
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

/**
 * A page of its own: a fresh browser context (so no storage, cache or
 * window state from another page) that has loaded and built the module.
 * Each call works on the frame the page shows now. A step that overruns the
 * capture timeout, or whose `signal` aborts, closes the view and rejects.
 */
export type View = {
  /** Seeks to `t`; fails with a `FindingsError` carrying the module's finding, at `t`. */
  seek(t: number, signal?: AbortSignal): Promise<void>;
  /** Screenshots what the page shows now, without seeking; only `clip` (canvas pixels) when given. */
  screenshot(signal?: AbortSignal, clip?: Rect): Promise<Buffer>;
  /** Walks the rendered tree as it is now; see `src/runtime/probe.ts`. */
  probe(signal?: AbortSignal): Promise<ProbedElement[]>;
  /** Runs `fn` in the page, for in-page measurements such as hiding text before a second screenshot. */
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A, signal?: AbortSignal): Promise<R>;
  close(): Promise<void>;
};

/** One Chromium process with one page that has booted the module. */
export type Session = Renderer & {
  duration: number;
  fps: number;
  /** Every mounted module with its place in time; see `ReelPage.modules`. */
  modules: ModuleInfo[];
  /** Every `<video>` and `<audio>` of the mounted modules; see `ReelPage.media`. */
  media: MediaInfo[];
  /** Makes each `<video>` show extracted frames by time, in this page and every view opened after; see `src/media/video.ts`. */
  useFrames(sources: FrameSources): Promise<void>;
  /** Problems seen after boot (blocked requests, page errors), from every page; boot problems throw instead. */
  findings: Finding[];
  /** Seeks to `t` like `capture` and walks the rendered tree; see `src/runtime/probe.ts`. */
  probe(t: number, signal?: AbortSignal): Promise<ProbedElement[]>;
  /**
   * The border box, in canvas pixels, of each shown mount's host in the frame
   * the last seek drew, by mount id. A hidden mount has no box and is absent.
   */
  hosts(): Promise<Record<string, Rect>>;
  /**
   * Screenshots a standalone HTML document, `width` CSS pixels wide and as
   * tall as its content, in a second page of this browser. Contact sheets use
   * it; images must be inline `data:` URLs, since the network is blocked.
   */
  screenshotHtml(html: string, width: number): Promise<Buffer>;
  /**
   * Opens a fresh view in this browser: a new context, page load and build,
   * so nothing a seek left behind in another page reaches it. Throws
   * `FindingsError` when the module does not boot.
   */
  open(signal?: AbortSignal): Promise<View>;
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

/** A page that has built the module, with unguarded steps on it. */
type Booted = {
  context: BrowserContext;
  page: Page;
  duration: number;
  fps: number;
  modules: ModuleInfo[];
  media: MediaInfo[];
  seek(t: number): Promise<void>;
  screenshot(scale: number, clip?: Rect): Promise<Buffer>;
};

/**
 * Opens a context, freezes its clock, loads the module page and waits until
 * the module is built. Problems after boot go to `findings`. Throws
 * `FindingsError` when the page fails to boot, after closing the context.
 */
async function boot(
  browser: Browser,
  server: Server,
  ref: ModuleRef,
  findings: Finding[],
): Promise<Booted> {
  const context = await browser.newContext({
    ...networkContextOptions,
    viewport: { width: ref.config.width, height: ref.config.height },
  });
  try {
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
    // Boot problems are thrown, not left in the shared findings.
    const bootFindings: Finding[] = [];
    let booting = true;
    const pageError = new Promise<never>((_, reject) => {
      page.on("pageerror", (error) => {
        (booting ? bootFindings : findings).push(runtimeError(error.message));
        reject(error);
      });
    });
    pageError.catch(() => {});

    await page.goto(`${server.pageUrl}?capture=1&module=${encodeURIComponent(ref.module)}`);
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
      if (bootFindings.length === 0) {
        bootFindings.push(
          runtimeError(`the module did not finish building within ${BOOT_TIMEOUT_MS / 1000} s`),
        );
      }
      throw new FindingsError(bootFindings);
    }
    booting = false;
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
    const cdp = await context.newCDPSession(page);
    return {
      context,
      page,
      ...booted,
      async seek(t) {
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
      },
      async screenshot(scale, clip) {
        // CDP directly: Playwright's page.screenshot adds work per call that a
        // fixed viewport does not need. optimizeForSpeed trades PNG size for a
        // faster zlib level; it measured fastest end to end (see plan: Rendering).
        const { data } = await cdp.send("Page.captureScreenshot", {
          format: "png",
          optimizeForSpeed: true,
          ...(clip !== undefined
            ? { clip: { x: clip.x, y: clip.y, width: clip.w, height: clip.h, scale } }
            : scale === 1
              ? {}
              : {
                  clip: { x: 0, y: 0, width: ref.config.width, height: ref.config.height, scale },
                }),
        });
        return Buffer.from(data, "base64");
      },
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}

/**
 * Runs one step with the capture timeout. When it overruns or `signal`
 * aborts, `stop` ends the stuck page and the step rejects: with
 * `signal.reason`, or with a `runtime_error` naming `what`, at `t` if given.
 */
async function guarded<T>(
  timeoutMs: number,
  what: string,
  t: number | undefined,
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
        ...runtimeError(`${what} did not settle within ${timeoutMs / 1000} s`),
        ...(t === undefined ? {} : { time: [t, t] as [number, number] }),
      },
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forward);
  }
}

/**
 * Launches Chromium, freezes its clock, loads the module page and waits until
 * the module is built. Throws `FindingsError` when the page fails to boot.
 * Given a `browser` launched with `chromiumArgs`, the session lives in its
 * own contexts there instead, and closing it closes only those: `reel watch`
 * keeps its browsers warm from one check to the next.
 */
export async function openSession(
  server: Server,
  ref: ModuleRef,
  options: SessionOptions,
  shared?: Browser,
): Promise<Session> {
  const browser = shared ?? (await chromium.launch({ args: chromiumArgs(server, options.scale) }));
  // In a shared browser: the main page's context and every open view's.
  const contexts = new Set<BrowserContext>();
  const shutdown =
    shared === undefined
      ? () => browser.close()
      : async () => {
          await Promise.all([...contexts].map((context) => context.close().catch(() => {})));
        };
  try {
    const findings: Finding[] = [];
    const main = await boot(browser, server, ref, findings);
    contexts.add(main.context);
    const timeoutMs = options.captureTimeoutMs ?? CAPTURE_TIMEOUT_MS;
    // A stuck main page takes the whole session down, as render expects.
    const closeBrowser = shutdown;
    let sheetPage: Page | undefined;
    let frames: FrameSources | undefined;
    const showFrames = (page: Page, sources: FrameSources) =>
      page.evaluate((one) => window.__reel!.useFrames(one), sources);

    return {
      duration: main.duration,
      fps: main.fps,
      modules: main.modules,
      media: main.media,
      findings,
      async useFrames(sources) {
        frames = sources;
        await showFrames(main.page, sources);
      },
      capture: (t, signal, scale = 1) =>
        guarded(
          timeoutMs,
          `seek(${t})`,
          t,
          main.seek(t).then(() => main.screenshot(scale)),
          closeBrowser,
          signal,
        ),
      probe: (t, signal) =>
        guarded(
          timeoutMs,
          `seek(${t})`,
          t,
          main.seek(t).then(() => probeOf(main.page)),
          closeBrowser,
          signal,
        ),
      hosts: () =>
        main.page.evaluate(() => {
          const reel = window.__reel!;
          const origin = document.getElementById("reel-stage")!.getBoundingClientRect();
          const boxes: Record<string, Rect> = {};
          for (const { id } of reel.modules) {
            const box = reel.host(id)?.getBoundingClientRect();
            // A hidden module's host is `display: none`, which has no box.
            if (box === undefined || box.width === 0 || box.height === 0) continue;
            boxes[id] = {
              x: box.x - origin.x,
              y: box.y - origin.y,
              w: box.width,
              h: box.height,
            };
          }
          return boxes;
        }),
      async screenshotHtml(html, width) {
        sheetPage ??= await main.context.newPage();
        await sheetPage.setViewportSize({ width, height: 1 });
        await sheetPage.setContent(html);
        return sheetPage.screenshot({ fullPage: true });
      },
      async open(signal) {
        let opened: Booted | undefined;
        const view = boot(browser, server, ref, findings).then(async (booted) => {
          opened = booted;
          if (frames !== undefined) await showFrames(booted.page, frames);
          return booted;
        });
        // A boot that overruns closes only its own context, once it exists.
        await guarded(
          timeoutMs,
          "loading the page",
          undefined,
          view,
          async () => {
            await view.then((booted) => booted.context.close()).catch(() => {});
          },
          signal,
        );
        const booted = opened!;
        contexts.add(booted.context);
        const close = async () => {
          contexts.delete(booted.context);
          await booted.context.close().catch(() => {});
        };
        const step = <T>(what: string, t: number | undefined, work: Promise<T>, s?: AbortSignal) =>
          guarded(timeoutMs, what, t, work, close, s);
        return {
          seek: (t, s) => step(`seek(${t})`, t, booted.seek(t), s),
          screenshot: (s, clip) => step("a screenshot", undefined, booted.screenshot(1, clip), s),
          probe: (s) => step("probing the page", undefined, probeOf(booted.page), s),
          evaluate: (fn, arg, s) =>
            step(
              "an in-page measurement",
              undefined,
              booted.page.evaluate(fn as (arg: unknown) => unknown, arg) as Promise<never>,
              s,
            ),
          close,
        };
      },
      close: shutdown,
    };
  } catch (error) {
    await shutdown();
    throw error;
  }
}

/**
 * The probe of what `page` shows now. Sent as one JSON string: Playwright's
 * value serializer took ten times longer than the walk on a frame of a
 * thousand elements.
 */
async function probeOf(page: Page): Promise<ProbedElement[]> {
  return JSON.parse(
    await page.evaluate(() => JSON.stringify(window.__reel!.probe())),
  ) as ProbedElement[];
}

function runtimeError(message: string): Finding {
  return {
    code: "runtime_error",
    severity: "error",
    message: `the page threw: ${message}`,
    fix: "fix the error in the module's scene.js or scene.html",
  };
}
