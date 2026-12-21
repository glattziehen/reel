import { join, resolve } from "node:path";
import { footageFrames } from "../../frames/footage.ts";
import { captureFrames } from "../../frames/frames.ts";
import type { Rect } from "../../runtime/probe.ts";
import { SourceError } from "../../media/video.ts";
import { locateProject, locateVideo } from "../../project/config.ts";
import { defineCommand, parseWorkers } from "../command.ts";
import { parseFrames, parseNumber, parseRange, UsageError } from "../parse.ts";

/** Frames `--range` shows without `--count`. */
const RANGE_COUNT = 8;

export const frames = defineCommand({
  usage:
    "reel frames [--video <name>] [--at <f,…>] [--range <a-b> [--count <n>]] [--cuts] [--scene <name>] [-o <dir>] [--workers <n>] [--json]\n       reel frames --at <f,…> --crop <x,y,w,h> [--video <name>] [--scene <name>] [-o <dir>] [--workers <n>] [--json]\n       reel frames <file> [--at <s,…>] [--range <a-b> [--count <n>]] [-o <dir>] [--json]",
  summary:
    "Write labelled contact sheets: with no flag every named clip early, middle and late; --at those frames (one at full size); --range a spread; --cuts a strip across every cut; --at with --crop only that region of each frame, in video pixels, enlarged. With a video file, its frames with a pixel grid and the times its picture changes; times in seconds of the file.",
  options: {
    video: { type: "string" },
    at: { type: "string" },
    range: { type: "string" },
    count: { type: "string" },
    cuts: { type: "boolean", default: false },
    crop: { type: "string" },
    scene: { type: "string" },
    output: { type: "string", short: "o" },
    workers: { type: "string" },
  },
  maxPositionals: 1,
  async run({ values, positionals }) {
    if (values.count !== undefined && values.range === undefined) {
      throw new UsageError("--count needs --range <a-b>");
    }
    const file = positionals[0];
    // A file's frames are times in seconds of the file, as in `#t=`.
    const ofFile = file !== undefined;
    if (ofFile && values.cuts) {
      throw new UsageError("--cuts looks at the video's cuts; a file has none");
    }
    if (ofFile && values.workers !== undefined) {
      throw new UsageError("--workers sets browsers for the video; a file is read by FFmpeg alone");
    }
    if (ofFile && values.video !== undefined) {
      throw new UsageError("--video names a video of the project, not a file");
    }
    if (ofFile && values.scene !== undefined) {
      throw new UsageError("--scene names a clip of the video, not of a file");
    }
    if (
      values.crop !== undefined &&
      (ofFile || values.at === undefined || values.range !== undefined || values.cuts)
    ) {
      throw new UsageError(
        "--crop takes --at <f,…> alone: it writes a region of each frame, not a sheet or a file's frames",
      );
    }
    const at = values.at === undefined ? undefined : parseFrames(values.at, ofFile);
    const range = values.range === undefined ? undefined : parseRange(values.range, ofFile);
    const options = {
      ...(at === undefined ? {} : { at }),
      ...(range === undefined
        ? {}
        : {
            range: {
              from: range[0],
              to: range[1],
              count:
                values.count === undefined
                  ? RANGE_COUNT
                  : parseNumber("count", values.count, { integer: true, min: 1 }),
            },
          }),
    };
    if (file !== undefined) return footage(file, options, values.output);
    const { root, video } = await locateVideo(".", values.video);
    const result = await captureFrames(root, {
      ...options,
      video: video.name,
      output: values.output ?? join(root, video.frames),
      cuts: values.cuts,
      ...(values.crop === undefined ? {} : { crop: parseCrop(values.crop) }),
      ...(values.scene === undefined ? {} : { scene: values.scene }),
      workers: parseWorkers(values.workers),
    });
    return { json: result, text: result.sheets.join("\n"), findings: result.findings };
  },
});

/**
 * Parses `--crop x,y,w,h`: whole video pixels, as a finding's `rect` gives
 * them; `x` and `y` may be negative, since such a rect can start off the
 * frame. Only the canvas, known once the video boots, clamps it.
 */
function parseCrop(value: string): Rect {
  const parts = value.split(",");
  const numbers = parts.map(Number);
  const [x, y, w, h] = numbers;
  if (
    parts.length !== 4 ||
    parts.some((part) => part.trim() === "") ||
    !numbers.every(Number.isSafeInteger) ||
    w! < 1 ||
    h! < 1
  ) {
    throw new UsageError(
      `--crop must be x,y,w,h: whole video pixels, width and height at least 1, got "${value}"`,
    );
  }
  return { x: x!, y: y!, w: w!, h: h! };
}

/** `reel frames <file>`. */
async function footage(
  file: string,
  options: { at?: number[]; range?: { from: number; to: number; count: number } },
  output: string | undefined,
) {
  const root = await locateProject(".").catch(() => process.cwd());
  try {
    const result = await footageFrames(file, {
      ...options,
      output: resolve(output ?? join(root, ".reel", "frames")),
    });
    const text = [
      ...result.sheets,
      `${result.width}×${result.height}, ${result.duration} s`,
      ...(result.changes === undefined
        ? []
        : result.changes.length === 0
          ? ["changes: none"]
          : [`changes (${result.changes.length}), still from t1 on:`]),
      ...(result.changes ?? []).map(
        ({ t0, t1, box }) =>
          `  ${seconds(t0)}–${seconds(t1)}s at x ${box.x}, y ${box.y}, ${box.w}×${box.h}`,
      ),
    ].join("\n");
    return { json: result, text, findings: result.findings };
  } catch (error) {
    if (error instanceof SourceError) {
      throw new UsageError(`${file} cannot be read as video: ${error.message}`);
    }
    throw error;
  }
}

/** A time as the JSON gives it, with at least three decimals: `1.500`, `0.00104`. */
function seconds(t: number): string {
  const decimals = (String(t).split(".")[1] ?? "").length;
  return t.toFixed(Math.min(9, Math.max(3, decimals)));
}
