// The preview's background drafts: stretches of the video, each rendered
// into its own silent MP4, at half resolution or more, as soon as one worker
// has drawn it. One pool serves many chunks, so a chunk of a second costs
// its frames, not a browser's boot; each free worker asks for the most
// wanted chunk then, so a seek or a moving playhead reorders what is left.
import { withPool } from "../browser/pool.ts";
import { FindingsError } from "../checks/findings.ts";
import type { Window } from "../runtime/frames.ts";
import { encodeChunk, encoderArgs, type Encoding } from "./encode.ts";

export type DraftChunk = Window & { path: string };

export type DraftOptions<C extends DraftChunk> = {
  video: string;
  /** Draft pixels per video pixel, at least 0.5: Chromium paints no smaller. */
  scale: number;
  workers: number;
  /** Every chunk `take` may hand out: footage is prepared for these. */
  chunks: C[];
  /** The next chunk to draw, or `undefined` when none is wanted; called by each free worker. */
  take: () => C | undefined;
  /** Stops the pool; the chunks written by then stay. */
  signal: AbortSignal;
  /** Hears of each chunk once its file is complete. */
  written: (chunk: C) => void;
};

/**
 * Draws chunks until `take` has none. Throws `FindingsError` before drawing
 * any when the page or its footage has errors: a draft of it would show
 * what the render cannot.
 */
export async function renderDraftChunks<C extends DraftChunk>(
  root: string,
  options: DraftOptions<C>,
): Promise<void> {
  const { chunks, signal, scale } = options;
  signal.throwIfAborted();
  const captures = (info: { fps: number }) =>
    chunks.map(({ first, end }) => ({
      first,
      end,
      grid: { origin: first, fps: info.fps, rate: info.fps },
    }));
  const workers = Math.min(options.workers, chunks.length);
  // `draft` lets the pool trade exactness for capture speed, which drafts can afford.
  const poolOptions = { workers, scale, video: options.video, captures, draft: true };
  await withPool(root, poolOptions, async (pool) => {
    const errors = pool.findings().filter((finding) => finding.severity === "error");
    if (errors.length > 0) throw new FindingsError(errors);
    const { width, height, fps } = pool.info;
    const encoding: Encoding = {
      format: "jpeg",
      fps,
      frameAt: (index) => index,
      encoderArgs: encoderArgs({ quality: "draft" }, width * height * scale ** 2),
    };
    // One item a worker: each draws chunk after chunk while any is wanted.
    await pool.map(
      Array.from({ length: pool.size }, () => undefined),
      async (session, _, poolSignal) => {
        const stop = AbortSignal.any([poolSignal, signal]);
        for (let chunk = options.take(); chunk !== undefined; chunk = options.take()) {
          await encodeChunk(session, { chunk, path: chunk.path }, encoding, stop, () => {});
          options.written(chunk);
        }
      },
    );
  });
}
