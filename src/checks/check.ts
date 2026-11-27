import { withPool, type Pool } from "../browser/pool.ts";
import type { Session } from "../browser/session.ts";
import type { ModuleRef } from "../project/config.ts";
import { framesOf } from "../runtime/frames.ts";
import { arrivalPath, compareFrames } from "./determinism.ts";
import { FindingsError, mergeSamples, type Finding, type Observation } from "./findings.ts";
import { lintModule } from "./lint/index.ts";
import { sampleTimes, visibleWindows, type SampleOptions } from "./sample.ts";

/** One sampled time as the sweep hands it to every check. */
export type Sampled = {
  t: number;
  /** The frame, sought straight from a freshly loaded page, which still shows it. */
  png: Buffer;
  /** The worker that captured it; checks may measure its page. */
  session: Session;
  signal: AbortSignal;
};

/**
 * A check that runs once per sampled time, on the worker that captured it,
 * while the page shows that frame. Checks run in order; one that moves the
 * page must come last.
 */
export type SampleCheck = {
  sample(sampled: Sampled): Observation[] | Promise<Observation[]>;
};

export type CheckResult = { findings: Finding[]; sampled: number[] };

/**
 * `reel check`: lint, then one sweep over the sample grid whose captures every
 * sampled check consumes, then the findings the page reported. Sampled
 * findings merge into time spans.
 */
export async function checkModule(
  ref: ModuleRef,
  options: SampleOptions & { workers: number },
): Promise<CheckResult> {
  const lint = await lintModule(ref);
  try {
    return await withPool(ref, { workers: options.workers, scale: 1 }, async (pool) => {
      const { sampled, observations } = await sweep(pool, options);
      return {
        findings: [...lint, ...pool.findings(), ...mergeSamples(sampled, observations)],
        sampled,
      };
    });
  } catch (error) {
    if (!(error instanceof FindingsError)) throw error;
    // The static tree reports most boot failures too, at their line; keep one of each.
    const known = new Set(lint.map((one) => `${one.code} ${one.file}`));
    const fresh = error.findings.filter((one) => !known.has(`${one.code} ${one.file}`));
    return { findings: [...lint, ...fresh], sampled: [] };
  }
}

/**
 * Captures every sampled time twice and runs `checks` and the determinism
 * check on it. Sample `i` is one unit of work on a freshly loaded page: it
 * seeks straight to `t[i]` and captures it (the frame every check measures),
 * then visits the arrival path of the next sample, `t[i + 1]`, and captures
 * that. So each frame is captured once cold and once on a page whose first
 * seek was the previous sample, which catches state that a first seek leaves
 * behind, and what a sample shows never depends on how the samples were
 * spread over the workers. Costs one page load and two captures per sample.
 */
export async function sweep(
  pool: Pool,
  options: SampleOptions,
  checks: SampleCheck[] = [],
): Promise<{ sampled: number[]; observations: Observation[] }> {
  const total = framesOf(pool.duration, pool.fps);
  const windows = visibleWindows(pool.modules, pool.fps, total);
  const sampled = sampleTimes(pool.duration, pool.fps, pool.modules, options);
  const observations: Observation[] = [];
  // Each sample's two captures, kept until both exist; usually only briefly,
  // since neighbouring samples run at about the same time.
  const pending = new Map<number, { straight?: Buffer; arrived?: Buffer }>();
  const deliver = (index: number, kind: "straight" | "arrived", png: Buffer) => {
    const pair = { ...pending.get(index), [kind]: png };
    if (pair.straight === undefined || pair.arrived === undefined) {
      pending.set(index, pair);
      return;
    }
    pending.delete(index);
    observations.push(
      ...compareFrames(sampled[index]!, pair.straight, pair.arrived, pool.fps, total, windows),
    );
  };
  // Sessions that have sought since they last loaded the page.
  const used = new Set<Session>();
  await pool.map(
    sampled.map((_, index) => index),
    async (session, index, signal) => {
      if (used.has(session)) await session.reload(signal);
      used.add(session);
      const t = sampled[index]!;
      const png = await session.capture(t, signal);
      for (const check of checks) {
        observations.push(...(await check.sample({ t, png, session, signal })));
      }
      const next = (index + 1) % sampled.length;
      const arrival = sampled[next]!;
      for (const visit of arrivalPath(arrival, pool.fps, total, windows)) {
        await session.seek(visit, signal);
      }
      const arrived = await session.capture(arrival, signal);
      deliver(index, "straight", png);
      deliver(next, "arrived", arrived);
    },
  );
  return { sampled, observations };
}
