import { availableParallelism } from "node:os";
import type { Finding } from "../checks/findings.ts";
import type { ModuleRef } from "../project/config.ts";
import { videoClips, videoSources } from "../media/clips.ts";
import { prepareVideos } from "../media/video.ts";
import type { MediaInfo, ModuleInfo } from "../runtime/index.ts";
import type { Browser } from "playwright";
import { startServer, type Server } from "./server.ts";
import { openSession, type Session, type SessionOptions } from "./session.ts";

/** Parallel browser workers, each a separate Chromium process with one page. */
export type Pool = {
  size: number;
  duration: number;
  fps: number;
  /** Every mounted module with its place in time; see `ReelPage.modules`. */
  modules: ModuleInfo[];
  /** Every `<video>` and `<audio>` of the mounted modules; see `ReelPage.media`. */
  media: MediaInfo[];
  /**
   * Runs `work` on every item; each worker takes the next item when it is
   * free. Results keep the order of `items`. On the first failure it stops
   * handing out items, aborts `signal` so running work can stop early, waits
   * for all work to end, and rethrows that first failure.
   */
  map<I, O>(
    items: I[],
    work: (session: Session, item: I, signal: AbortSignal) => Promise<O>,
  ): Promise<O[]>;
  /** Findings every worker collected after boot. */
  findings(): Finding[];
};

export type PoolOptions = SessionOptions & {
  workers: number;
  /** Seconds `[from, to)` the work will capture; video frames are extracted only for these. */
  range?: [number, number];
  /** Project root whose `.reel/cache/video/` holds extracted frames; default the module's own. */
  cacheRoot?: string;
  /** Stops `map` early, as a failure would, rejecting with its reason: `reel watch` superseding a check. */
  signal?: AbortSignal;
};

/** Half the logical CPUs, at least 1. */
export function defaultWorkers(): number {
  return Math.max(1, Math.floor(availableParallelism() / 2));
}

/** Browsers kept open across pools, launched with `chromiumArgs` for `server`: `reel watch`'s. */
export type Warm = { server: Server; browsers: Browser[] };

/**
 * Serves the module, opens `workers` sessions on it, runs `use`, and closes
 * everything. With `warm`, it uses that server and one session in each of
 * its browsers instead, and leaves them open.
 */
export async function withPool<T>(
  ref: ModuleRef,
  options: PoolOptions,
  use: (pool: Pool) => Promise<T>,
  warm?: Warm,
): Promise<T> {
  const cacheRoot = options.cacheRoot ?? ref.projectRoot;
  const server = warm?.server ?? (await startServer(ref, { capture: true, cacheRoot }));
  try {
    const opened = await Promise.allSettled(
      warm === undefined
        ? Array.from({ length: options.workers }, () => openSession(server, ref, options))
        : warm.browsers.map((browser) => openSession(server, ref, options, browser)),
    );
    const sessions = opened.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    try {
      const failed = opened.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
      const first = sessions[0]!;
      // Every worker mounts the same tree, so one session's media stands for all.
      const videos = await prepareVideos(
        ref.projectRoot,
        cacheRoot,
        videoSources(first.media, first.modules),
        videoClips(first.media, first.modules, first.fps, options.range),
        first.fps,
      );
      // Every capture swaps frames in, even with nothing extracted: a clip
      // outside the range must still hide, at its source's size.
      await Promise.all(sessions.map((session) => session.useFrames(videos.sources)));
      return await use({
        size: sessions.length,
        duration: first.duration,
        fps: first.fps,
        modules: first.modules,
        media: first.media,
        map: (items, work) => distribute(sessions, items, work, options.signal),
        findings: () =>
          dedupe([...videos.findings, ...sessions.flatMap((session) => session.findings)]),
      });
    } finally {
      await Promise.all(sessions.map((session) => session.close()));
    }
  } finally {
    if (warm === undefined) await server.close();
  }
}

async function distribute<I, O>(
  sessions: Session[],
  items: I[],
  work: (session: Session, item: I, signal: AbortSignal) => Promise<O>,
  stop?: AbortSignal,
): Promise<O[]> {
  const results: O[] = [];
  const abort = new AbortController();
  let failure: { error: unknown } | undefined;
  let next = 0;
  const stopped = () => {
    failure ??= { error: stop!.reason };
    abort.abort();
  };
  if (stop?.aborted) stopped();
  stop?.addEventListener("abort", stopped, { once: true });
  const worker = async (session: Session) => {
    while (failure === undefined && next < items.length) {
      const index = next++;
      try {
        results[index] = await work(session, items[index]!, abort.signal);
      } catch (error) {
        // Later failures are usually the abort this one caused; report the cause.
        failure ??= { error };
        abort.abort();
      }
    }
  };
  await Promise.all(sessions.map(worker));
  stop?.removeEventListener("abort", stopped);
  if (failure !== undefined) throw failure.error;
  return results;
}

/**
 * Every worker loads the same page, so each reports the same blocked
 * request. The page reports some of them again with the module that made
 * the request; that copy replaces the one without a file.
 */
function dedupe(findings: Finding[]): Finding[] {
  const located = new Set(
    findings.flatMap((finding) =>
      finding.file === undefined ? [] : [JSON.stringify({ ...finding, file: undefined })],
    ),
  );
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = JSON.stringify(finding);
    if (seen.has(key)) return false;
    seen.add(key);
    return (
      finding.file !== undefined || !located.has(JSON.stringify({ ...finding, file: undefined }))
    );
  });
}
