import { join, resolve } from "node:path";
import { defaultWorkers } from "../../browser/pool.ts";
import { footageFrames } from "../../frames/footage.ts";
import { captureFrames } from "../../frames/frames.ts";
import { SourceError } from "../../media/video.ts";
import { locateProject, locateVideo } from "../../project/config.ts";
import { defineCommand, parseFrames, parseNumber, parseRange, UsageError } from "../command.ts";

/** Frames `--range` shows without `--count`. */
const RANGE_COUNT = 8;

export const frames = defineCommand({
  name: "frames",
  usage:
    "reel frames [--at <f,…>] [--range <a-b> [--count <n>]] [--cuts] [--scene <name>] [-o <dir>] [--workers <n>] [--json]\n       reel frames <file> [--at <s,…>] [--range <a-b> [--count <n>]] [-o <dir>] [--json]",
  summary:
    "Write labelled contact sheets: with no flag every named clip early, middle and late; --at those frames (one at full size); --range a spread; --cuts a strip across every cut. With a video file, its frames with a pixel grid and the times its picture changes; times in seconds of the file.",
  options: {
    at: { type: "string" },
    range: { type: "string" },
    count: { type: "string" },
    cuts: { type: "boolean", default: false },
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
    if (file !== undefined) return footage(file, values);
    const range = values.range === undefined ? undefined : parseRange(values.range);
    const root = await locateVideo(".");
    const result = await captureFrames(root, {
      ...(values.at === undefined ? {} : { at: parseFrames(values.at) }),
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
      cuts: values.cuts,
      ...(values.scene === undefined ? {} : { scene: values.scene }),
      workers:
        values.workers === undefined
          ? defaultWorkers()
          : parseNumber("workers", values.workers, { integer: true, min: 1 }),
      ...(values.output === undefined ? {} : { output: values.output }),
    });
    return { json: result, text: result.sheets.join("\n"), findings: result.findings };
  },
});

/** `reel frames <file>`: times are seconds of the file, as in `#t=`. */
async function footage(
  file: string,
  values: {
    workers?: string;
    at?: string;
    range?: string;
    count?: string;
    cuts: boolean;
    scene?: string;
    output?: string;
  },
) {
  if (values.cuts) throw new UsageError("--cuts looks at the video's cuts; a file has none");
  if (values.workers !== undefined) {
    throw new UsageError("--workers sets browsers for the video; a file is read by FFmpeg alone");
  }
  if (values.scene !== undefined)
    throw new UsageError("--scene names a clip of the video, not of a file");
  const at = values.at?.split(",").map((part) => parseNumber("at", part, { min: 0 }));
  let range: { from: number; to: number; count: number } | undefined;
  if (values.range !== undefined) {
    const match = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(values.range);
    if (match === null || Number(match[2]) < Number(match[1])) {
      throw new UsageError(
        `--range must be <a-b>, seconds of the file with b not before a, got "${values.range}"`,
      );
    }
    range = {
      from: Number(match[1]),
      to: Number(match[2]),
      count:
        values.count === undefined
          ? RANGE_COUNT
          : parseNumber("count", values.count, { integer: true, min: 1 }),
    };
  }
  const root = await locateProject(".").catch(() => process.cwd());
  try {
    const result = await footageFrames(file, {
      ...(at === undefined ? {} : { at }),
      ...(range === undefined ? {} : { range }),
      output: resolve(values.output ?? join(root, ".reel", "frames")),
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
