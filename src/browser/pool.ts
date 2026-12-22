import type { Finding } from "../checks/findings.ts";
import { prepareVideos } from "../media/video.ts";
import type { Samples } from "../runtime/frames.ts";
import type { FrameSources } from "../runtime/media.ts";
import { startServer } from "./server.ts";
import { openSession, type Session, type SessionOptions, type VideoInfo } from "./session.ts";

/** Parallel browser workers, each a separate Chromium process with one page. */
export type Pool = {
  /** Sessions booted so far. */
  readonly size: number;
  info: VideoInfo;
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
  /**
   * Opens sessions in the background until the pool has `workers`, for a
   * command that learns how much work it has only from the booted video.
   * Each joins the running `map`, and every later one, once it has booted;
   * one that fails to boot is left out, since a session already mounted
   * the same video.
   */
  grow(workers: number): void;
  /** Findings the page reported at boot and every worker collected after it. */
  findings(): Finding[];
  /** The probed frames of each `<video>` file a captured frame shows; `null` for one that cannot be read. */
  sources: FrameSources;
};

export type PoolOptions = SessionOptions & {
  workers: number;
  /**
   * The frames the command will capture, from the booted video; frames of
   * footage are extracted for these only. None leaves footage alone, for a
   * command that only reads the video's info.
   */
  captures: (info: VideoInfo) => Samples[];
  /**
   * Frames the command seeks without capturing them (`reel check`'s
   * alternate path). Footage a capture shows is extracted for them too; a
   * file only they show is not read, so it cannot fail the command. Default: none.
   */
  visits?: (info: VideoInfo) => Samples[];
  /** The captures are 2× and FFmpeg halves them, so footage is sharpened for that. Default: false. */
  halved?: boolean;
  /**
   * A project the served one lives inside and borrows from (`reel diff`'s
   * base tree): its footage cache serves extracted frames, and its files,
   * such as the dependencies the base links to, may be served. Default: none.
   */
  cacheRoot?: string;
};

/** Serves the project at `root`, opens `workers` sessions on it, runs `use`, and closes everything. */
export async function withPool<T>(
  root: string,
  options: PoolOptions,
  use: (pool: Pool) => Promise<T>,
): Promise<T> {
  const server = await startServer(root, undefined, options.cacheRoot);
  try {
    const opened = await Promise.allSettled(
      Array.from({ length: options.workers }, () => openSession(server, options)),
    );
    const sessions = opened.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    const joiners = new Set<(session: Session) => void>();
    const growing: Promise<void>[] = [];
    try {
      const failed = opened.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
      const first = sessions[0]!;
      // Every worker mounts the same tree, so one session's media stand for all.
      const spans = options.captures(first.info);
      const visits = options.visits?.(first.info) ?? [];
      // A command that captures nothing (`reel audio` reading the fps) touches no footage.
      const videos = await prepareVideos(
        server.root,
        first.info,
        spans,
        visits,
        server.cacheRoot,
        options.halved,
      );
      // Every capture swaps frames in, even with nothing extracted: a video
      // outside the captured frames must still hide.
      const useFrames = (session: Session) =>
        session.useFrames(videos.sources, [...spans, ...visits]);
      await Promise.all(sessions.map(useFrames));
      return await use({
        get size() {
          return sessions.length;
        },
        info: first.info,
        sources: videos.sources,
        map: (items, work) => distribute(sessions, joiners, items, work),
        grow(workers) {
          for (let n = sessions.length + growing.length; n < workers; n++) {
            growing.push(
              openSession(server, options).then(
                async (session) => {
                  // Closed with the others even if it fails here.
                  sessions.push(session);
                  await useFrames(session);
                  for (const join of joiners) join(session);
                },
                () => {},
              ),
            );
          }
        },
        // Every worker mounts the same video and so reports the same problems.
        findings: () =>
          dedupe([
            ...first.bootFindings,
            ...videos.findings,
            ...sessions.flatMap((session) => session.findings),
          ]),
      });
    } finally {
      await Promise.all(growing);
      await Promise.all(sessions.map((session) => session.close()));
    }
  } finally {
    await server.close();
  }
}

async function distribute<I, O>(
  sessions: Session[],
  joiners: Set<(session: Session) => void>,
  items: I[],
  work: (session: Session, item: I, signal: AbortSignal) => Promise<O>,
): Promise<O[]> {
  const results: O[] = [];
  const abort = new AbortController();
  let failure: { error: unknown } | undefined;
  let next = 0;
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
  // Sessions that boot while this runs take items too.
  const running = sessions.map(worker);
  const join = (session: Session) => void running.push(worker(session));
  joiners.add(join);
  try {
    // `running` grows while it is awaited.
    for (let i = 0; i < running.length; i++) await running[i];
  } finally {
    joiners.delete(join);
  }
  if (failure !== undefined) throw failure.error;
  return results;
}

/**
 * Findings once each. A blocked request the page also reported, with the
 * line that asked for it, is kept only in that form.
 */
function dedupe(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  const located = new Set(
    findings.flatMap((finding) =>
      finding.code === "network_request_blocked" && finding.file !== undefined
        ? [finding.message]
        : [],
    ),
  );
  return findings.filter((finding) => {
    if (
      finding.code === "network_request_blocked" &&
      finding.file === undefined &&
      located.has(finding.message)
    ) {
      return false;
    }
    const key = JSON.stringify(finding);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
