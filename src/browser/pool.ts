import { availableParallelism } from "node:os";
import type { Finding } from "../checks/findings.ts";
import type { ModuleRef } from "../project/config.ts";
import type { ModuleInfo } from "../runtime/index.ts";
import { startServer } from "./server.ts";
import { openSession, type Session, type SessionOptions } from "./session.ts";

/** Parallel browser workers, each a separate Chromium process with one page. */
export type Pool = {
  size: number;
  duration: number;
  fps: number;
  /** Every mounted module with its place in time; see `ReelPage.modules`. */
  modules: ModuleInfo[];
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

export type PoolOptions = SessionOptions & { workers: number };

/** Half the logical CPUs, at least 1. */
export function defaultWorkers(): number {
  return Math.max(1, Math.floor(availableParallelism() / 2));
}

/** Serves the module, opens `workers` sessions on it, runs `use`, and closes everything. */
export async function withPool<T>(
  ref: ModuleRef,
  options: PoolOptions,
  use: (pool: Pool) => Promise<T>,
): Promise<T> {
  const server = await startServer(ref);
  try {
    const opened = await Promise.allSettled(
      Array.from({ length: options.workers }, () => openSession(server, ref, options)),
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
        duration: first.duration,
        fps: first.fps,
        modules: first.modules,
        map: (items, work) => distribute(sessions, items, work),
        findings: () => dedupe(sessions.flatMap((session) => session.findings)),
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

/** Every worker loads the same page, so each reports the same blocked request. */
function dedupe(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = JSON.stringify(finding);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
