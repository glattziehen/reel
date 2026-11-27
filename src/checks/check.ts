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
import { assertionCheck, assertionTimes, readAssertions, type Asserted } from "./assertions.ts";
import { textPixelsCheck } from "./contrast.ts";
import { layoutCheck, type CheckContext } from "./layout.ts";
import { lintModule } from "./lint/index.ts";
import { readTimeCheck, silentFilm, stillnessCheck } from "./timing.ts";
import { sampleTimes, visibleWindows, type SampleOptions } from "./sample.ts";

/** One sampled frame, as a check sees it on the worker that captured it. */
export type Frame = {
  t: number;
  /** The forward view's capture of `t`; absent in a geometry sweep, which captures nothing. */
  png: Buffer | undefined;
  /** The forward view, showing `t`. Checks only read it: the sweep goes on from this page. */
  view: View;
  /** The rendered tree at `t`, walked once per frame however many checks ask. */
  probe(): Promise<ProbedElement[]>;
  /**
   * A view of this worker that only checks use, seeked to `t`: one that
   * must change the page to measure (hide text, force colours) does it here,
   * where nothing the page does in reaction reaches the sweep's captures.
   * It serves every chunk of the worker; the check puts it back as it found it.
   */
  diagnostic(): Promise<View>;
  /** The worker's identity, for what a check keeps between the frames one worker measures. */
  worker: object;
  signal: AbortSignal;
};

/** A sampled frame, after the sweep, in time order. */
export type FrameRecord<D> = {
  t: number;
  /** SHA-1 of the forward capture: equal hashes are equal pixels; `""` in a geometry sweep. */
  hash: string;
  /** What this check's `frame` returned as `data`; absent when the frame failed. */
  data?: D;
};

/** A frame captured after the sweep at a check's request, by its hash. */
export type ExtraFrame = { t: number; hash: string };

/**
 * A check over the sample grid. `frame` runs on the worker for every sampled
 * frame, while its view shows it; `sequence` runs once after the sweep over
 * every frame in time order, for rules that span samples (dead stretches,
 * read time). `refine` may name more times to capture before `sequence`
 * runs, which gets their hashes: a rule that equal samples cannot settle
 * looks between them. A check that throws is reported as a `runtime_error`
 * at that time and does not stop the others.
 */
export type FrameCheck<D = unknown> = {
  name: string;
  frame?(frame: Frame): Promise<{ observations?: Observation[]; data?: D }>;
  refine?(frames: FrameRecord<D>[]): number[];
  sequence?(frames: FrameRecord<D>[], extra: ExtraFrame[]): Observation[];
};

/** A check with whether it reads pixels; one that does not can run in a geometry sweep. */
export type MeasuredCheck = { check: FrameCheck; needsCapture: boolean };

/**
 * Which part of `reel check` a sweep runs. `all` is `reel check`. `reel
 * watch` runs `geometry` first, which seeks and probes without captures or
 * the determinism pass and runs only the checks that need no pixels, then
 * `pixels`, which captures and runs the rest with the determinism pass.
 */
export type Phase = "all" | "geometry" | "pixels";

export type CheckResult = { findings: Finding[]; sampled: number[] };

/**
 * `reel check`: lint, then one sweep over the sample grid whose captures every
 * check consumes, then the findings the pages reported. Sampled findings merge
 * into time spans. The output is the same for every worker count.
 */
export async function checkModule(
  ref: ModuleRef,
  options: SampleOptions & { workers: number },
): Promise<CheckResult> {
  return sweepModule(ref, options, await lintModule(ref));
}

/**
 * The measured checks of a module, given what the booted page reports:
 * layout and timing always, `expect` when a module exports it.
 */
export function measuredChecks(context: CheckContext, asserted: Asserted[]): MeasuredCheck[] {
  return [
    { check: layoutCheck(context) as FrameCheck, needsCapture: false },
    { check: textPixelsCheck(context) as FrameCheck, needsCapture: true },
    { check: readTimeCheck(context) as FrameCheck, needsCapture: false },
    { check: stillnessCheck(context) as FrameCheck, needsCapture: true },
    ...(asserted.length === 0
      ? []
      : [{ check: assertionCheck(context, asserted) as FrameCheck, needsCapture: false }]),
  ];
}

/**
 * `checkModule` after lint: the sweep of `phase` and the pages' findings,
 * with `lint` first. `reel watch` reports `lint` on its own first, then a
 * `geometry` and a `pixels` sweep in its `warm` browsers; the page's own
 * findings and the module-level ones come with `pixels`.
 */
export async function sweepModule(
  ref: ModuleRef,
  options: SampleOptions & { workers: number; signal?: AbortSignal; phase?: Phase },
  lint: Finding[],
  warm?: Warm,
): Promise<CheckResult> {
  const phase = options.phase ?? "all";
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
        const context: CheckContext = {
          width: ref.config.width,
          height: ref.config.height,
          fps: pool.fps,
          total: framesOf(pool.duration, pool.fps),
          modules: pool.modules,
          root: ref.module === "",
        };
        const { asserted, findings: invalid } = readAssertions(pool.modules);
        const checks = measuredChecks(context, asserted)
          .filter((one) => phase === "all" || one.needsCapture === (phase === "pixels"))
          .map((one) => one.check);
        const extra = options.at === undefined ? { extra: assertionTimes(asserted) } : {};
        const { sampled, observations } = await sweep(
          pool,
          { ...options, ...extra },
          checks,
          phase !== "geometry",
        );
        const pageLevel =
          phase === "geometry"
            ? []
            : [...pool.findings(), ...silentFilm(context, pool.duration, pool.media)];
        return {
          findings: [
            ...lint,
            ...sortFindings([...pageLevel, ...(phase === "pixels" ? [] : invalid)]),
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
 * Runs `checks` on every sampled frame and, with `capture`, compares two
 * captures of it. Samples are cut into chunks of `CHUNK` by index, whatever
 * the worker count, and each chunk is one unit of work with fresh views
 * (own context, storage and build):
 * - the forward view seeks the chunk's samples in ascending order, as
 *   `render` does; its capture is the frame every check measures;
 * - the alternate view seeks `alternatePath(t)` before each capture; any
 *   difference is `nondeterministic_frame`;
 * - a diagnostic view, opened only when a check asks, for measurements that
 *   change the page.
 * Without `capture` only the forward view seeks and probes. A sample whose
 * seek throws is a finding at its time; the views are reopened and the
 * sweep goes on.
 */
export async function sweep(
  pool: Pool,
  options: SampleOptions,
  checks: FrameCheck[] = [],
  capture = true,
): Promise<{ sampled: number[]; observations: Observation[] }> {
  const total = framesOf(pool.duration, pool.fps);
  const windows = visibleWindows(pool.modules, pool.fps, total);
  const sampled = sampleTimes(pool.duration, pool.fps, pool.modules, options);
  const chunks = Array.from({ length: Math.ceil(sampled.length / CHUNK) }, (_, i) =>
    sampled.slice(i * CHUNK, (i + 1) * CHUNK),
  );
  const diagnostics = new Map<Session, Diagnostic>();
  let done: Awaited<ReturnType<typeof sweepChunk>>[];
  try {
    done = await pool.map(chunks, (session, times, signal) => {
      let diagnostic = diagnostics.get(session);
      if (diagnostic === undefined) {
        diagnostic = { view: undefined };
        diagnostics.set(session, diagnostic);
      }
      return sweepChunk(session, times, signal, {
        checks,
        windows,
        total,
        modules: pool.modules,
        sampled: new Set(sampled),
        capture,
        diagnostic,
      });
    });
  } finally {
    // Warm browsers outlive the sweep; their diagnostic contexts must not.
    await Promise.all(
      [...diagnostics.values()].map((one) =>
        one.view?.then((view) => view.close()).catch(() => {}),
      ),
    );
  }
  const records = done.flatMap((chunk) => chunk.records);
  const observations = done.flatMap((chunk) => chunk.observations);
  const framesOfCheck = (check: FrameCheck) =>
    records.map((record) => ({
      t: record.t,
      hash: record.hash,
      ...(record.data.has(check) ? { data: record.data.get(check) } : {}),
    }));
  // Extra frames are captured on the sessions' own pages, all checks' at once.
  const wanted = new Map<FrameCheck, number[]>();
  for (const check of checks) {
    if (!capture || check.refine === undefined) continue;
    try {
      wanted.set(check, check.refine(framesOfCheck(check)));
    } catch (error) {
      observations.push(checkFailed(check, sampled[0]!, error));
    }
  }
  const times = [...new Set([...wanted.values()].flat())].sort((a, b) => a - b);
  const hashes = new Map<number, string>();
  if (times.length > 0) {
    const captured = await pool.map(times, async (session, t, signal) =>
      createHash("sha1")
        .update(await session.capture(t, signal))
        .digest("hex"),
    );
    times.forEach((t, i) => hashes.set(t, captured[i]!));
  }
  for (const check of checks) {
    if (check.sequence === undefined) continue;
    const extra = (wanted.get(check) ?? []).map((t) => ({ t, hash: hashes.get(t)! }));
    try {
      observations.push(...check.sequence(framesOfCheck(check), extra));
    } catch (error) {
      observations.push(checkFailed(check, sampled[0]!, error));
    }
  }
  return { sampled, observations };
}

type Record = { t: number; hash: string; data: Map<FrameCheck, unknown> };

/** A worker's diagnostic view, opened on first use. */
type Diagnostic = { view: Promise<View> | undefined };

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
    capture: boolean;
    diagnostic: Diagnostic;
  },
): Promise<{ records: Record[]; observations: Observation[] }> {
  const records: Record[] = [];
  const observations: Observation[] = [];
  let forward: View | undefined;
  let alternate: View | undefined;
  const shared = context.diagnostic;
  try {
    for (const t of times) {
      // A view that failed is closed and reopened, so one bad sample does not spoil the next.
      try {
        forward ??= await session.open(signal);
        if (context.capture) alternate ??= await session.open(signal);
      } catch (error) {
        observations.push(...failedAt(t, error, signal));
        await Promise.all([forward?.close(), alternate?.close()]);
        forward = alternate = undefined;
        continue;
      }
      let png: Buffer | undefined;
      try {
        await forward.seek(t, signal);
        if (context.capture) png = await forward.screenshot(signal);
      } catch (error) {
        observations.push(...failedAt(t, error, signal));
        await forward.close();
        forward = undefined;
        continue;
      }
      const view = forward;
      let probed: Promise<ProbedElement[]> | undefined;
      let diagnosed: Promise<View> | undefined;
      const frame: Frame = {
        t,
        png,
        view,
        probe: () => (probed ??= view.probe(signal)),
        diagnostic: () =>
          (diagnosed ??= (async () => {
            const opening = (shared.view ??= session.open(signal));
            try {
              const view = await opening;
              await view.seek(t, signal);
              return view;
            } catch (error) {
              // Its failure is the check's; the next use opens a fresh one.
              if (shared.view === opening) shared.view = undefined;
              await opening.then((view) => view.close()).catch(() => {});
              throw error;
            }
          })()),
        worker: session,
        signal,
      };
      const record: Record = {
        t,
        hash: png === undefined ? "" : createHash("sha1").update(png).digest("hex"),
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
      if (alternate === undefined || png === undefined) continue;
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
