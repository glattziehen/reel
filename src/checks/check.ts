import { createHash } from "node:crypto";
import { withPool, type Pool, type Warm } from "../browser/pool.ts";
import type { Session, View } from "../browser/session.ts";
import type { ModuleRef } from "../project/config.ts";
import { framesOf } from "../runtime/frames.ts";
import type { ProbedElement } from "../runtime/probe.ts";
import { alternatePath, compareFrames } from "./determinism.ts";
import {
  FindingsError,
  finding,
  mergeSamples,
  sortFindings,
  type Finding,
  type Observation,
} from "./findings.ts";
import { lintModule } from "./lint/index.ts";
import { sampleTimes, visibleWindows, type SampleOptions } from "./sample.ts";

/** One sampled frame, as a check sees it on the worker that captured it. */
export type Frame = {
  t: number;
  /** The forward view's capture of `t`. */
  png: Buffer;
  /** The forward view, showing `t`. A check that changes the page must restore it before it returns. */
  view: View;
  /** The rendered tree at `t`, walked once per frame however many checks ask. */
  probe(): Promise<ProbedElement[]>;
  signal: AbortSignal;
};

/** A sampled frame, after the sweep, in time order. */
export type FrameRecord<D> = {
  t: number;
  /** SHA-1 of the forward capture: equal hashes are equal pixels. */
  hash: string;
  /** What this check's `frame` returned as `data`; absent when the frame failed. */
  data?: D;
};

/**
 * A check over the sample grid. `frame` runs on the worker for every sampled
 * frame, while its view shows it; `sequence` runs once after the sweep over
 * every frame in time order, for rules that span samples (dead stretches,
 * read time). A check that throws is reported as a `runtime_error` at that
 * time and does not stop the others.
 */
export type FrameCheck<D = unknown> = {
  name: string;
  frame?(frame: Frame): Promise<{ observations?: Observation[]; data?: D }>;
  sequence?(frames: FrameRecord<D>[]): Observation[];
};

export type CheckResult = { findings: Finding[]; sampled: number[] };

/**
 * `reel check`: lint, then one sweep over the sample grid whose captures every
 * check consumes, then the findings the pages reported. Sampled findings merge
 * into time spans. The output is the same for every worker count.
 */
export async function checkModule(
  ref: ModuleRef,
  options: SampleOptions & { workers: number },
  checks: FrameCheck[] = [],
): Promise<CheckResult> {
  return sweepModule(ref, options, checks, await lintModule(ref));
}

/**
 * `checkModule` after lint: the sweep and the pages' findings, with `lint`
 * first. `reel watch` reports `lint` on its own first, and sweeps in its
 * `warm` browsers.
 */
export async function sweepModule(
  ref: ModuleRef,
  options: SampleOptions & { workers: number; signal?: AbortSignal },
  checks: FrameCheck[],
  lint: Finding[],
  warm?: Warm,
): Promise<CheckResult> {
  try {
    return await withPool(
      ref,
      {
        workers: options.workers,
        scale: 1,
        ...(options.range === undefined ? {} : { range: options.range }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      async (pool) => {
        const { sampled, observations } = await sweep(pool, options, checks);
        return {
          findings: [
            ...lint,
            ...sortFindings(pool.findings()),
            ...mergeSamples(sampled, observations),
          ],
          sampled,
        };
      },
      warm,
    );
  } catch (error) {
    if (!(error instanceof FindingsError)) throw error;
    // The static tree reports most boot failures too, at their line; keep one of each.
    const known = new Set(lint.map((one) => `${one.code} ${one.file}`));
    const fresh = error.findings.filter((one) => !known.has(`${one.code} ${one.file}`));
    return { findings: [...lint, ...sortFindings(fresh)], sampled: [] };
  }
}

/**
 * Samples per chunk. Each chunk opens two fresh views, so a larger chunk
 * spends less on page loads and seeks cold less often; see the plan's
 * determinism section for what that trades.
 */
export const CHUNK = 8;

/**
 * Captures every sampled frame twice and runs `checks` on it. Samples are cut
 * into chunks of `CHUNK` by index, whatever the worker count, and each chunk
 * is one unit of work with two fresh views (own context, storage and build):
 * - the forward view seeks the chunk's samples in ascending order, as
 *   `render` does; its capture is the frame every check measures;
 * - the alternate view seeks `alternatePath(t)` before each capture.
 * Any difference is `nondeterministic_frame`. A sample whose seek throws is a
 * finding at its time; the views are reopened and the sweep goes on.
 */
export async function sweep(
  pool: Pool,
  options: SampleOptions,
  checks: FrameCheck[] = [],
): Promise<{ sampled: number[]; observations: Observation[] }> {
  const total = framesOf(pool.duration, pool.fps);
  const windows = visibleWindows(pool.modules, pool.fps, total);
  const sampled = sampleTimes(pool.duration, pool.fps, pool.modules, options);
  const chunks = Array.from({ length: Math.ceil(sampled.length / CHUNK) }, (_, i) =>
    sampled.slice(i * CHUNK, (i + 1) * CHUNK),
  );
  const done = await pool.map(chunks, (session, times, signal) =>
    sweepChunk(session, times, signal, {
      checks,
      windows,
      total,
      modules: pool.modules,
      sampled: new Set(sampled),
    }),
  );
  const records = done.flatMap((chunk) => chunk.records);
  const observations = done.flatMap((chunk) => chunk.observations);
  for (const check of checks) {
    if (check.sequence === undefined) continue;
    const frames = records.map((record) => ({
      t: record.t,
      hash: record.hash,
      ...(record.data.has(check) ? { data: record.data.get(check) } : {}),
    }));
    try {
      observations.push(...check.sequence(frames));
    } catch (error) {
      observations.push(checkFailed(check, sampled[0]!, error));
    }
  }
  return { sampled, observations };
}

type Record = { t: number; hash: string; data: Map<FrameCheck, unknown> };

async function sweepChunk(
  session: Session,
  times: number[],
  signal: AbortSignal,
  context: {
    checks: FrameCheck[];
    windows: ReturnType<typeof visibleWindows>;
    total: number;
    modules: Pool["modules"];
    sampled: Set<number>;
  },
): Promise<{ records: Record[]; observations: Observation[] }> {
  const records: Record[] = [];
  const observations: Observation[] = [];
  let forward: View | undefined;
  let alternate: View | undefined;
  try {
    for (const t of times) {
      // A view that failed is closed and reopened, so one bad sample does not spoil the next.
      try {
        forward ??= await session.open(signal);
        alternate ??= await session.open(signal);
      } catch (error) {
        observations.push(...failedAt(t, error, signal));
        await Promise.all([forward?.close(), alternate?.close()]);
        forward = alternate = undefined;
        continue;
      }
      let png: Buffer;
      try {
        await forward.seek(t, signal);
        png = await forward.screenshot(signal);
      } catch (error) {
        observations.push(...failedAt(t, error, signal));
        await forward.close();
        forward = undefined;
        continue;
      }
      const view = forward;
      let probed: Promise<ProbedElement[]> | undefined;
      const frame: Frame = { t, png, view, probe: () => (probed ??= view.probe(signal)), signal };
      const record: Record = {
        t,
        hash: createHash("sha1").update(png).digest("hex"),
        data: new Map(),
      };
      for (const check of context.checks) {
        if (check.frame === undefined) continue;
        try {
          const result = await check.frame(frame);
          observations.push(...(result.observations ?? []));
          if ("data" in result) record.data.set(check, result.data);
        } catch (error) {
          signal.throwIfAborted();
          observations.push(checkFailed(check, t, error));
        }
      }
      records.push(record);
      try {
        const fps = session.fps;
        for (const visit of alternatePath(t, fps, context.total, context.windows)) {
          await alternate.seek(visit, signal);
        }
        await alternate.seek(t, signal);
        const other = await alternate.screenshot(signal);
        if (!other.equals(png)) {
          const shown = [...(await frame.probe()), ...(await alternate.probe(signal))];
          observations.push(...compareFrames(t, png, other, shown, context.modules));
        }
      } catch (error) {
        // A sampled time the path passes through reports its own failure.
        const at = error instanceof FindingsError ? error.findings[0]?.time?.[0] : undefined;
        if (at === undefined || at === t || !context.sampled.has(at)) {
          observations.push(...failedAt(t, error, signal));
        }
        await alternate.close();
        alternate = undefined;
      }
    }
  } finally {
    await Promise.all([forward?.close(), alternate?.close()]);
  }
  return { records, observations };
}

/**
 * The findings of a failed step, as observations at sample `t`. A failure
 * that carries no finding, such as a crashed page, becomes a `runtime_error`;
 * an abort is rethrown.
 */
function failedAt(t: number, error: unknown, signal: AbortSignal): Observation[] {
  signal.throwIfAborted();
  const findings =
    error instanceof FindingsError
      ? error.findings
      : [
          finding("runtime_error", {
            message: `the page failed: ${error instanceof Error ? error.message : String(error)}`,
            fix: "fix the error in the module's scene.js or scene.html",
          }),
        ];
  return findings.map(({ time, ...rest }) => ({
    ...rest,
    t,
    message:
      time === undefined || time[0] === t
        ? rest.message
        : `${rest.message} (seeking ${time[0]} s on the way to ${t} s)`,
  }));
}

function checkFailed(check: FrameCheck, t: number, error: unknown): Observation {
  return {
    ...finding("runtime_error", {
      message: `check ${check.name} failed: ${error instanceof Error ? error.message : String(error)}`,
      fix: "report this as a bug in reel; the other checks ran",
    }),
    t,
  };
}
