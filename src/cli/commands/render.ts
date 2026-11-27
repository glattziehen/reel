import { defaultWorkers } from "../../browser/pool.ts";
import { locateModule } from "../../project/config.ts";
import { renderVideo } from "../../render/encode.ts";
import { defineCommand, parseNumber, UsageError } from "../command.ts";

export const render = defineCommand({
  name: "render",
  usage:
    "reel render [dir] [-o <file>] [--range <a,b>] [--workers <n>] [--draft] [--crf <n>] [--preset <name>] [--json]",
  summary: "Encode the module (default: the project root) to an MP4.",
  options: {
    output: { type: "string", short: "o", default: "render.mp4" },
    range: { type: "string" },
    workers: { type: "string" },
    draft: { type: "boolean", default: false },
    crf: { type: "string" },
    preset: { type: "string" },
  },
  maxPositionals: 1,
  async run({ positionals, values }) {
    const ref = await locateModule(positionals[0] ?? ".");
    const started = performance.now();
    const result = await renderVideo(ref, {
      output: values.output,
      draft: values.draft,
      workers:
        values.workers === undefined
          ? defaultWorkers()
          : parseNumber("workers", values.workers, { integer: true, min: 1 }),
      ...(values.range === undefined ? {} : { range: parseRange(values.range) }),
      ...(values.crf === undefined
        ? {}
        : { crf: parseNumber("crf", values.crf, { integer: true, min: 0 }) }),
      ...(values.preset === undefined ? {} : { preset: values.preset }),
    });
    const wall = (performance.now() - started) / 1000;
    return {
      json: result,
      text: `wrote ${result.path}: ${result.frames} frames, ${result.seconds} s, rendered in ${wall.toFixed(1)} s (${(result.frames / wall).toFixed(0)} fps)`,
      findings: result.findings,
    };
  },
});

function parseRange(value: string): [number, number] {
  const parts = value.split(",");
  if (parts.length !== 2)
    throw new UsageError(`--range must be <from,to> in seconds, got "${value}"`);
  const from = parseNumber("range", parts[0]!, { min: 0 });
  const to = parseNumber("range", parts[1]!, { min: 0 });
  if (to <= from) throw new UsageError(`--range end must be after its start, got "${value}"`);
  return [from, to];
}
