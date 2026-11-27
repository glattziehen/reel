import { defaultWorkers } from "../../browser/pool.ts";
import { locateModule } from "../../project/config.ts";
import { snapshot as takeSnapshot } from "../../snapshot/snapshot.ts";
import { defineCommand, parseNumber, UsageError } from "../command.ts";

export const snapshot = defineCommand({
  name: "snapshot",
  usage:
    "reel snapshot [dir] [--at <t,…>] [--range <a,b> [--frames <n>]] [--review] [--in-parent] [-o <dir>] [--workers <n>] [--json]",
  summary:
    "Write stills at chosen times and contact sheets for review; with --in-parent, a time before the module starts is written --at=-0.2.",
  options: {
    at: { type: "string" },
    range: { type: "string" },
    frames: { type: "string" },
    review: { type: "boolean", default: false },
    "in-parent": { type: "boolean", default: false },
    output: { type: "string", short: "o" },
    workers: { type: "string" },
  },
  maxPositionals: 1,
  async run({ positionals, values }) {
    if (values.at === undefined && values.range === undefined && !values.review) {
      throw new UsageError("nothing to capture: pass --at <t,…>, --range <a,b> or --review");
    }
    if (values.frames !== undefined && values.range === undefined) {
      throw new UsageError("--frames needs --range <a,b>");
    }
    // Negative times reach back before the module's start, which only its parent shows.
    const min = values["in-parent"] ? -Infinity : 0;
    const at = (values.at?.split(",") ?? []).map((t) => parseNumber("at", t, { min }));
    const range = values.range === undefined ? undefined : parseRange(values.range, min);
    const ref = await locateModule(positionals[0] ?? ".");
    const started = performance.now();
    const result = await takeSnapshot(ref, {
      at,
      ...(range === undefined
        ? {}
        : {
            range: {
              ...range,
              count:
                values.frames === undefined
                  ? 5
                  : parseNumber("frames", values.frames, { integer: true, min: 1 }),
            },
          }),
      review: values.review,
      inParent: values["in-parent"],
      ...(values.output === undefined ? {} : { output: values.output }),
      workers:
        values.workers === undefined
          ? defaultWorkers()
          : parseNumber("workers", values.workers, { integer: true, min: 1 }),
    });
    const wall = ((performance.now() - started) / 1000).toFixed(1);
    const { findings, ...json } = result;
    return {
      json,
      text: [
        ...result.stills.map((still) => `t=${still.t}s  ${still.path}`),
        ...result.sheets,
        `${result.stills.length} stills, ${result.sheets.length} sheets in ${wall} s`,
      ].join("\n"),
      findings,
    };
  },
});

function parseRange(value: string, min: number): { from: number; to: number } {
  const parts = value.split(",");
  if (parts.length !== 2) {
    throw new UsageError(`--range must be <from,to> in seconds, got "${value}"`);
  }
  const from = parseNumber("range", parts[0]!, { min });
  const to = parseNumber("range", parts[1]!, { min });
  if (to <= from) throw new UsageError(`--range end must be after its start, got "${value}"`);
  return { from, to };
}
