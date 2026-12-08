import { createHash } from "node:crypto";
import { withPool, type Pool } from "../browser/pool.ts";
import type { Video } from "../project/config.ts";
import type { Session, VideoInfo, View } from "../browser/session.ts";
import { scopeOf, shownWindows } from "../frames/pick.ts";
import { mediaEndsEarly } from "../media/ends.ts";
import { sameFootageTransitions } from "../media/transitions.ts";
import { videoMix } from "../audio/mix.ts";
import { frameSpan, shift } from "../render/encode.ts";
import type { Window } from "../runtime/frames.ts";
import type { ProbedElement } from "../runtime/probe.ts";
import { textPixelsCheck } from "./contrast.ts";
import { alternatePath, compareFrames } from "./determinism.ts";
import {
  dedupeFindings,
  finding,
  FindingsError,
  mergeSamples,
  sortFindings,
  withClipFrames,
  type Finding,
  type Observation,
} from "./findings.ts";
import { layoutCheck, type CheckContext } from "./layout.ts";
import { lintProject } from "./lint/index.ts";
import { sampleFrames, type SampleOptions } from "./sample.ts";
import { readTimeCheck, silentFilm, stillnessCheck } from "./timing.ts";
import { typeCheck } from "./types.ts";

/** One sampled frame, as a check sees it on the worker that captured it. */
export type Frame = {
  /** The video's frame. */
  frame: number;
  /**
   * The forward view, showing `frame`. Checks only read it, and capture
   * exact pixels of it where they measure them: the sweep goes on from this page.
   */
  view: View;
  /** The rendered tree at `frame`, walked once per frame however many checks ask. */
  probe(): Promise<ProbedElement[]>;
  /**
   * A view of this worker that only checks use, seeked to `frame`: one that
   * must change the page to measure (hide text, force colours) does it here,
   * where nothing the page does in reaction reaches the sweep's captures.
   * It serves every chunk of the worker and is seeked with whatever the
   * check left in it, so the check leaves nothing a seek would disturb.
   */
  diagnostic(): Promise<View>;
  /** The worker's identity, for what a check keeps between the frames one worker measures. */
  worker: object;
  signal: AbortSignal;
};

/**
 * How the sweep captures a frame to compare it with others: as `render`
 * hands frames to the encoder, a JPEG at quality 90. A difference this
 * capture does not keep does not reach a rendered video. It is a third of a
 * fast PNG's encode time and a twentieth of its bytes, which Node parsed
 * twice a sample (see plan: Checks).
 */
const FINGERPRINT = { format: "jpeg" } as const;

/** A sampled frame, after the sweep, in frame order. */
export type FrameRecord<D> = {
  frame: number;
  /** SHA-1 of the forward view's `FINGERPRINT`: equal hashes are equal pictures. */
  hash: string;
  /** What this check's `frame` returned as `data`; absent when the frame failed. */
  data?: D;
};

/** A frame captured after the sweep at a check's request, by its hash. */
export type ExtraFrame = {
  frame: number;
  /** `undefined` when its capture failed: what it showed is unknown. */
  hash: string | undefined;
};

/**
 * A check over the sampled frames. `frame` runs on the worker for every
 * sampled frame, while its view shows it; `sequence` runs once after the
 * sweep over every frame in order, for rules that span samples (dead
 * stretches, read time). `refine` may name more frames to capture before
 * `sequence` runs, which gets their hashes: a rule that equal samples cannot
 * settle looks between them. A check that throws is reported as a
 * `runtime_error` at that frame and does not stop the others.
 */
export type FrameCheck<D = unknown> = {
  name: string;
  frame?(frame: Frame): Promise<{ observations?: Observation[]; data?: D }>;
  refine?(frames: FrameRecord<D>[]): number[];
  sequence?(frames: FrameRecord<D>[], extra: ExtraFrame[]): Observation[];
};

type CheckOptions = SampleOptions & {
  /** Name of the clip to check alone, with frames local to it. */
  scene?: string;
  workers: number;
};

/** `sampled` counts from the scope's first frame, as the findings' spans do. */
type CheckResult = { findings: Finding[]; sampled: number[] };

/** One video's result; see `checkProject`. */
export type VideoCheck = CheckResult & { video: Video };

/**
 * Most samples per chunk. Each chunk opens fresh views and compares one
 * sample's seek history, so a larger chunk spends less on page loads and
 * compares fewer samples; see the plan's determinism section.
 */
const CHUNK = 8;

/** Browsers to boot before the sample count is known; the pool grows to the chunks after. */
const FIRST_WORKERS = 3;

/**
 * `reel check`: types and lint beside the browser boot, then one sweep over
 * the sampled frames whose captures every measured check consumes, then the
 * findings the pages reported. Sampled findings merge into frame spans. The
 * output is the same for every worker count.
 *
 * Types and lint cover the project, so they run once and every video's
 * result holds them. The videos are swept one after another, each with all
 * the workers.
 */
export async function checkProject(
  root: string,
  videos: Video[],
  options: CheckOptions,
): Promise<VideoCheck[]> {
  // Started beside the first sweep's browser boot.
  const checked = Promise.all([typeCheck(root), lintProject(root)]);
  const results: VideoCheck[] = [];
  for (const video of videos) {
    const outcome = await sweepProject(root, video.name, options).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    const statics = (await checked).flat();
    if ("result" in outcome) {
      results.push({
        video,
        findings: [...statics, ...withoutStatic(outcome.result.findings, statics)],
        sampled: outcome.result.sampled,
      });
      continue;
    }
    if (!(outcome.error instanceof FindingsError)) throw outcome.error;
    results.push({
      video,
      findings: [...statics, ...sortFindings(bootFindings(outcome.error.findings, statics))],
      sampled: [],
    });
  }
  return results;
}

/**
 * The page's findings without those lint already made at the same line: a
 * missing image the page could not load is the `missing_file` lint names.
 * The page reports a stylesheet's missing image without a line, under the
 * importing sheet when Vite inlined an `@import`, and by the URL as the page
 * resolved it: Vite leaves a URL that names no file as written, so the page
 * resolves it against the document. Lint's finding in the same sheet for a
 * URL that resolves the same way is the one kept; a URL alone cannot tell
 * two sheets' declarations apart, so another sheet's keeps both.
 */
function withoutStatic(findings: Finding[], statics: Finding[]): Finding[] {
  const known = new Set(statics.map((one) => `${one.code} ${one.file}:${one.line}`));
  const missing = new Set(
    statics.flatMap((one) => {
      const url = one.code === "missing_file" ? LINT_MISSING.exec(one.message)?.[1] : undefined;
      return url === undefined ? [] : [`${one.file} ${pagePath(url)}`];
    }),
  );
  return findings.filter((one) => {
    if (one.file === undefined) return true;
    if (one.line !== undefined) return !known.has(`${one.code} ${one.file}:${one.line}`);
    const path = one.code === "missing_file" ? PAGE_MISSING.exec(one.message)?.[1] : undefined;
    return path === undefined || !missing.has(`${one.file} ${path}`);
  });
}

/** The messages of lint's `missing_file` for a stylesheet URL and of the page's for a CSS image. */
const LINT_MISSING = /^(?:url|image-set)\(\) (.+) is not a file in the project$/s;
const PAGE_MISSING = /^CSS image (.+) does not exist in the project$/s;

/** The path the page requests for `url` written in a stylesheet Vite left as is, as the page reports it. */
function pagePath(url: string): string {
  const parsed = URL.parse(url.trim(), "http://page/");
  if (parsed === null) return url;
  try {
    return decodeURIComponent(parsed.pathname).replace(/^\//, "");
  } catch {
    return parsed.pathname.replace(/^\//, "");
  }
}

/**
 * A page that does not mount reports why; a file that does not compile,
 * which the type check names at its line, also fails Vite's transform.
 * Keep one report per file: the type error's.
 */
function bootFindings(findings: Finding[], statics: Finding[]): Finding[] {
  const typed = new Set(statics.filter((one) => one.code === "type_error").map((one) => one.file));
  return withoutStatic(
    dedupeFindings(
      findings.filter(
        (one) => !(one.code === "runtime_error" && one.file !== undefined && typed.has(one.file)),
      ),
    ),
    statics,
  );
}

/** The browser part of `reel check`: the sweep and the pages' own findings. */
async function sweepProject(
  root: string,
  video: string,
  options: CheckOptions,
): Promise<CheckResult> {
  let offset = 0;
  // Planned once from the booted video: footage is extracted for these frames only.
  let planned: ReturnType<typeof plan> | undefined;
  const planOf = (info: VideoInfo) => (planned ??= plan(info, options));
  try {
    return await withPool(
      root,
      {
        workers: Math.min(options.workers, FIRST_WORKERS),
        scale: 1,
        video,
        captures: (info) => planOf(info).captures,
        visits: (info) => planOf(info).visits,
      },
      async (pool) => {
        const { info } = pool;
        const { scope, windows, sampled, chunks, captures } = planOf(info);
        offset = scope.first;
        const context: CheckContext = {
          width: info.width,
          height: info.height,
          fps: info.fps,
          first: scope.first,
          end: scope.end,
          frames: info.frames,
          clips: info.clips,
          video: options.scene === undefined,
          exact: options.at !== undefined,
          audio: info.media.some((one) => one.audio),
        };
        const checks = [
          layoutCheck(context),
          textPixelsCheck(context),
          readTimeCheck(context),
          stillnessCheck(context),
        ] as FrameCheck[];
        pool.grow(Math.min(options.workers, chunks.length));
        // The sound files are checked as render checks them, and the mix is
        // measured, while frames are captured. `--at` checks frames, not
        // sound. With `--range` the mix is the range's, as a render of it.
        const checked = { ...scope, ...frameSpan(info, options.range, options.scene) };
        const mix =
          options.at === undefined
            ? videoMix(root, info, checked, pool.sources)
            : Promise.resolve(undefined);
        mix.catch(() => {});
        const { observations, failures } = await sweep(pool, chunks, checks, windows, scope);
        const spans = mergeSamples(sampled, observations, info.fps);
        // A problem a sample's seek ran into is reported at its frames, not also without.
        const spanned = new Set(spans.map((one) => `${one.code} ${one.message}`));
        const sound = await mix;
        const pages = [
          ...pool.findings(),
          ...(sound?.findings ?? []),
          ...mediaEndsEarly(info, pool.sources, scope, captures),
          ...sameFootageTransitions(info, pool.sources, scope),
        ].filter((one) => !spanned.has(`${one.code} ${one.message}`));
        return {
          findings: withClipFrames(
            [
              ...shift(
                [...sortFindings([...pages, ...silentFilm(context)]), ...spans, ...failures],
                offset,
              ),
              // In frames from the checked frames' first.
              ...shift(sound?.report.findings ?? [], scope.first - checked.first),
            ],
            info.clips,
            offset,
          ),
          sampled: sampled.map((frame) => frame - offset),
        };
      },
    );
  } catch (error) {
    // With --scene, frame numbers are the clip's own.
    if (error instanceof FindingsError) throw new FindingsError(shift(error.findings, offset));
    throw error;
  }
}

/**
 * What the sweep seeks: the scope, the clips' windows, the sampled frames
 * and their chunks, the frames it captures and the frames it only visits.
 * Captures are every frame from the first sample to the last (the frames
 * `dead_stretch` looks at between samples lie there); visits are the other
 * frames the alternate paths of the chunks' first samples seek. A `--at 0`
 * check of a long video extracts a few frames, not all of them, and footage
 * only a visit shows is not read.
 */
function plan(info: VideoInfo, options: CheckOptions) {
  const scope = scopeOf(info, options.scene);
  const windows = [...shownWindows(info).values()];
  const sampled = sampleFrames(scope, info.fps, windows, options);
  const chunks = chunksOf(sampled);
  // With --at, exactly those frames: nothing looks between them.
  const captures: Window[] =
    options.at === undefined
      ? [{ first: sampled[0]!, end: sampled.at(-1)! + 1 }]
      : sampled.map((frame) => ({ first: frame, end: frame + 1 }));
  const captured = (frame: number) =>
    captures.some((span) => frame >= span.first && frame < span.end);
  const paths = new Set(chunks.flatMap(([head]) => alternatePath(head!, info.frames, windows)));
  const visits = [...paths]
    .filter((frame) => !captured(frame))
    .map((frame): Window => ({ first: frame, end: frame + 1 }));
  return { scope, windows, sampled, chunks, captures, visits };
}

/**
 * The samples cut into consecutive chunks of at most `CHUNK`, as even as
 * they divide (17 into 6, 6 and 5, not 8, 8 and 1), by index alone: the
 * chunks, and so the findings, do not depend on the worker count.
 */
function chunksOf(sampled: number[]): number[][] {
  const count = Math.ceil(sampled.length / CHUNK);
  return Array.from({ length: count }, (_, i) =>
    sampled.slice(
      Math.ceil((i * sampled.length) / count),
      Math.ceil(((i + 1) * sampled.length) / count),
    ),
  );
}

/**
 * Runs `checks` on every sampled frame, and compares two fingerprints of
 * each chunk's first sample. Each chunk of `chunksOf` is one unit of work
 * with fresh views (own context, storage and mount):
 * - the forward view seeks the chunk's samples in ascending order, as
 *   `render` does; it shows the frame every check measures;
 * - the alternate view seeks `alternatePath(frame)` to the first sample,
 *   beside the forward view's work; a difference is `nondeterministic_frame`;
 * - the worker's diagnostic view, for measurements that change the page.
 * A sample whose seek throws is a finding at its frame; the forward view is
 * reopened and the sweep goes on.
 */
async function sweep(
  pool: Pool,
  chunks: number[][],
  checks: FrameCheck[],
  windows: Window[],
  scope: Window,
): Promise<{ observations: Observation[]; failures: Finding[] }> {
  const sampled = chunks.flat();
  const diagnostics = new Map<Session, Diagnostic>();
  const sampledSet = new Set(sampled);
  let done: Awaited<ReturnType<typeof sweepChunk>>[];
  try {
    done = await pool.map(chunks, (session, frames, signal) => {
      let diagnostic = diagnostics.get(session);
      if (diagnostic === undefined) {
        diagnostic = { view: undefined };
        diagnostics.set(session, diagnostic);
      }
      return sweepChunk(session, frames, signal, {
        checks,
        windows,
        total: pool.info.frames,
        sampled: sampledSet,
        scope,
        diagnostic,
      });
    });
  } finally {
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
      frame: record.frame,
      hash: record.hash,
      ...(record.data.has(check) ? { data: record.data.get(check) } : {}),
    }));
  // Extra frames are captured on the sessions' own pages, all checks' at once.
  const wanted = new Map<FrameCheck, number[]>();
  for (const check of checks) {
    if (check.refine === undefined) continue;
    try {
      wanted.set(check, check.refine(framesOfCheck(check)));
    } catch (error) {
      observations.push(checkFailed(check, sampled[0]!, error));
    }
  }
  const extraFrames = [...new Set([...wanted.values()].flat())].sort((a, b) => a - b);
  const hashes = new Map<number, string | undefined>();
  const failures: Finding[] = done.flatMap((chunk) => chunk.excursions);
  if (extraFrames.length > 0) {
    // A frame that fails here is no sample: the sweep's findings stand, the
    // check that asked treats the frame as unknown, and the failure is
    // reported at its own frame.
    const captured = await pool.map(extraFrames, async (session, frame, signal) => {
      try {
        return createHash("sha1")
          .update(await session.capture(frame, signal, FINGERPRINT))
          .digest("hex");
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof FindingsError)) throw error;
        failures.push(...error.findings.filter((one) => one.frames?.[0] === frame));
        return undefined;
      }
    });
    extraFrames.forEach((frame, i) => hashes.set(frame, captured[i]));
  }
  for (const check of checks) {
    if (check.sequence === undefined) continue;
    const extra = (wanted.get(check) ?? []).map((frame) => ({ frame, hash: hashes.get(frame) }));
    try {
      observations.push(...check.sequence(framesOfCheck(check), extra));
    } catch (error) {
      observations.push(checkFailed(check, sampled[0]!, error));
    }
  }
  // A page whose render threw stays broken: its later captures fail the same
  // way. Each failure is reported once, at its first frame.
  const first = new Map<string, Finding>();
  for (const one of failures.sort((a, b) => a.frames![0] - b.frames![0])) {
    const key = `${one.code} ${one.message}`;
    if (!first.has(key)) first.set(key, one);
  }
  return { observations, failures: [...first.values()] };
}

type Sampled = { frame: number; hash: string; data: Map<FrameCheck, unknown> };

/** A worker's diagnostic view, opened with its first chunk and again after it fails. */
type Diagnostic = { view: Promise<View> | undefined };

async function sweepChunk(
  session: Session,
  frames: number[],
  signal: AbortSignal,
  context: {
    checks: FrameCheck[];
    windows: Window[];
    total: number;
    sampled: Set<number>;
    /** The checked frames; messages count from the first, as spans do. */
    scope: Window;
    diagnostic: Diagnostic;
  },
): Promise<{ records: Sampled[]; observations: Observation[]; excursions: Finding[] }> {
  const records: Sampled[] = [];
  const observations: Observation[] = [];
  const excursions: Finding[] = [];
  let forward: View | undefined;
  let alternate: View | undefined;
  // The diagnostic view's seek for the sample before, which no check may
  // have awaited: the next seek or chunk on that page waits for it.
  let earlySeek: Promise<void> | undefined;
  const shared = context.diagnostic;
  const dropDiagnostic = async (opening: Promise<View>) => {
    if (shared.view === opening) shared.view = undefined;
    await opening.then((one) => one.close()).catch(() => {});
  };
  // Opened beside the chunk's other views, so the first check that measures
  // there does not wait for a page load.
  if (shared.view === undefined) {
    shared.view = session.open(signal);
    shared.view.catch(() => {});
  }
  try {
    for (const [index, at] of frames.entries()) {
      await earlySeek?.catch(() => {});
      // The alternate view serves the chunk's first sample only (see plan: Checks).
      await alternate?.close();
      alternate = undefined;
      // A forward view that failed is closed and reopened, so one bad sample
      // does not spoil the next. Opened apart, so a view that opens is kept,
      // and measured, when the other fails.
      const [one, two] = await Promise.allSettled([
        forward ?? session.open(signal),
        index === 0 ? session.open(signal) : undefined,
      ]);
      // Both kept before a failure is reported, which throws on abort, so `finally` closes them.
      forward = one.status === "fulfilled" ? one.value : undefined;
      alternate = two.status === "fulfilled" ? two.value : undefined;
      if (two.status === "rejected") {
        observations.push(...failedAt(at, two.reason, signal, context.scope.first));
      }
      if (one.status === "rejected") {
        observations.push(...failedAt(at, one.reason, signal, context.scope.first));
        continue;
      }
      forward = one.value;
      // The diagnostic view, once open, seeks beside the forward view, so a
      // check that measures there does not wait for it. A view whose seek
      // fails is dropped; a check that uses it reports the failure.
      const early = shared.view;
      earlySeek = early
        ?.then((one) => one.seek(at, signal))
        .catch(async (error: unknown) => {
          await dropDiagnostic(early);
          throw error;
        });
      earlySeek?.catch(() => {});
      // The alternate view is another page: its path and capture run while
      // the forward view seeks, captures and is measured.
      const second = alternate;
      const secondShot = second && alternateFingerprint(second, at, context, signal);
      secondShot?.catch(() => {});
      let fingerprint: Buffer;
      try {
        await forward.seek(at, signal);
        fingerprint = await forward.screenshot(signal, FINGERPRINT);
      } catch (error) {
        observations.push(...failedAt(at, error, signal, context.scope.first));
        await forward.close();
        forward = undefined;
        // Nothing to compare with.
        continue;
      }
      const view = forward;
      let probed: Promise<ProbedElement[]> | undefined;
      let diagnosed: Promise<View> | undefined;
      const frame: Frame = {
        frame: at,
        view,
        probe: () => (probed ??= view.probe(signal)),
        diagnostic: () =>
          (diagnosed ??= (async () => {
            const opening = (shared.view ??= session.open(signal));
            try {
              const one = await opening;
              if (opening === early) await earlySeek;
              else await one.seek(at, signal);
              return one;
            } catch (error) {
              // Its failure is the check's; the next use opens a fresh one.
              await dropDiagnostic(opening);
              throw error;
            }
          })()),
        worker: session,
        signal,
      };
      const record: Sampled = {
        frame: at,
        hash: createHash("sha1").update(fingerprint).digest("hex"),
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
          observations.push(checkFailed(check, at, error));
        }
      }
      records.push(record);
      if (second === undefined || secondShot === undefined) continue;
      try {
        let other = await secondShot;
        if (!other.equals(fingerprint)) {
          // A capture right after a seek can keep stale pixels at anti-aliased
          // edges when a seek before it moved them and was never captured, as
          // the path's seeks are not: under a slow frame-driven scale a line's
          // end differed by up to 12 levels, and two frames later the same page
          // matched the forward view (see plan: Checks). State and clocks
          // still differ after the wait; equal samples never pay for it.
          await second.evaluate(
            () =>
              new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done())),
              ),
            undefined,
            signal,
          );
          other = await second.screenshot(signal, FINGERPRINT);
        }
        if (!other.equals(fingerprint)) {
          // Exact pixels for the comparison, which allows raster noise and
          // finds the rect that differs; both views still show the frame.
          // Both settle before either failure is thrown, so neither view is
          // still busy when the next sample uses it.
          const [mine, theirs] = await Promise.allSettled([
            Promise.all([view.screenshot(signal), frame.probe()]),
            Promise.all([second.screenshot(signal), second.probe(signal)]),
          ]);
          if (mine.status === "rejected") {
            // The forward view is reopened, as when its own capture fails.
            forward = undefined;
            await view.close();
            throw mine.reason;
          }
          if (theirs.status === "rejected") throw theirs.reason;
          const [[png, one], [otherPng, two]] = [mine.value, theirs.value];
          observations.push(...(await compareFrames(at, png, otherPng, one, two)));
        }
      } catch (error) {
        // A failure on the way is the frame's that threw, not this sample's:
        // a sampled frame reports its own, another is reported at its frame
        // when it lies in the checked frames, and the comparison is skipped.
        const failed =
          error instanceof FindingsError
            ? error.findings.find((one) => one.frames !== undefined)?.frames?.[0]
            : undefined;
        if (failed === undefined || failed === at) {
          observations.push(...failedAt(at, error, signal, context.scope.first));
        } else if (
          !context.sampled.has(failed) &&
          failed >= context.scope.first &&
          failed < context.scope.end
        ) {
          signal.throwIfAborted();
          excursions.push(
            ...(error as FindingsError).findings.filter((one) => one.frames?.[0] === failed),
          );
        }
      }
    }
  } finally {
    await earlySeek?.catch(() => {});
    await Promise.all([forward?.close(), alternate?.close()]);
  }
  return { records, observations, excursions };
}

/** The alternate view's fingerprint of `at`, after seeking `alternatePath(at)`. */
async function alternateFingerprint(
  view: View,
  at: number,
  context: { total: number; windows: Window[] },
  signal: AbortSignal,
): Promise<Buffer> {
  await view.seek([...alternatePath(at, context.total, context.windows), at], signal);
  return view.screenshot(signal, FINGERPRINT);
}

/**
 * The findings of a failed step, as observations at sampled `frame`. A
 * failure that carries no finding, such as a crashed page, becomes a
 * `runtime_error`; an abort is rethrown.
 */
function failedAt(
  frame: number,
  error: unknown,
  signal: AbortSignal,
  offset: number,
): Observation[] {
  signal.throwIfAborted();
  // A failed seek also carries what the page reported before it, without a
  // frame; the pool reports those once.
  const findings =
    error instanceof FindingsError
      ? error.findings.some((one) => one.frames !== undefined)
        ? error.findings.filter((one) => one.frames !== undefined)
        : error.findings
      : [
          finding("runtime_error", {
            message: `the page failed: ${error instanceof Error ? error.message : String(error)}`,
            fix: "fix the error in the component that threw",
          }),
        ];
  return findings.map(({ frames, ...rest }) => ({
    ...rest,
    frame,
    message:
      frames === undefined || frames[0] === frame
        ? rest.message
        : `${rest.message} (seeking f${frames[0] - offset} on the way to f${frame - offset})`,
  }));
}

function checkFailed(check: FrameCheck, frame: number, error: unknown): Observation {
  return {
    ...finding("runtime_error", {
      message: `check ${check.name} failed: ${error instanceof Error ? error.message : String(error)}`,
      fix: "report this as a bug in reel; the other checks ran",
    }),
    frame,
  };
}
