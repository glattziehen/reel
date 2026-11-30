import { availableParallelism } from "node:os";
import type { Finding } from "../checks/findings.ts";
import { startServer } from "./server.ts";
import { openSession, type Session, type SessionOptions, type VideoInfo } from "./session.ts";

/** Parallel browser workers, each a separate Chromium process with one page. */
export type Pool = {
  size: number;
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
  /** Findings the page reported at boot and every worker collected after it. */
  findings(): Finding[];
};

export type PoolOptions = SessionOptions & { workers: number };

/** Half the logical CPUs, at least 1. */
export function defaultWorkers(): number {
  return Math.max(1, Math.floor(availableParallelism() / 2));
}

/** Serves the project at `root`, opens `workers` sessions on it, runs `use`, and closes everything. */
export async function withPool<T>(
  root: string,
  options: PoolOptions,
  use: (pool: Pool) => Promise<T>,
): Promise<T> {
  const server = await startServer(root);
  try {
    const opened = await Promise.allSettled(
      Array.from({ length: options.workers }, () => openSession(server, options)),
    );
    const sessions = opened.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    try {
      const failed = opened.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
      const first = sessions[0]!;
      return await use({
        size: sessions.length,
        info: first.info,
        map: (items, work) => distribute(sessions, items, work),
        // Every worker mounts the same video and so reports the same problems.
        findings: () =>
          dedupe([...first.bootFindings, ...sessions.flatMap((session) => session.findings)]),
      });
    } finally {
      await Promise.all(sessions.map((session) => session.close()));
    }
  } finally {
    await server.close();
  }
}

async function distribute<I, O>(
  sessions: Session[],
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
  await Promise.all(sessions.map(worker));
  if (failure !== undefined) throw failure.error;
  return results;
}

function dedupe(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = JSON.stringify(finding);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
