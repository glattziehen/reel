import { defaultWorkers } from "../../browser/pool.ts";
import { checkModule } from "../../checks/check.ts";
import { locateModule } from "../../project/config.ts";
import { versionFinding } from "../../project/version.ts";
import { defineCommand, parseNumber, parseRange } from "../command.ts";

export const check = defineCommand({
  name: "check",
  usage:
    "reel check [dir] [--samples <per-second>] [--at <t,…>] [--range <a,b>] [--workers <n>] [--json]",
  summary:
    "Lint the module (default: the project root), then seek a sample grid in the browser and check every frame.",
  options: {
    samples: { type: "string" },
    at: { type: "string" },
    range: { type: "string" },
    workers: { type: "string" },
  },
  maxPositionals: 1,
  async run({ positionals, values }) {
    const ref = await locateModule(positionals[0] ?? ".");
    const started = performance.now();
    const checked = await checkModule(ref, {
      workers:
        values.workers === undefined
          ? defaultWorkers()
          : parseNumber("workers", values.workers, { integer: true, min: 1 }),
      ...(values.samples === undefined
        ? {}
        : { samples: parseNumber("samples", values.samples, { min: Number.MIN_VALUE }) }),
      ...(values.at === undefined
        ? {}
        : { at: values.at.split(",").map((t) => parseNumber("at", t, { min: 0 })) }),
      ...(values.range === undefined ? {} : { range: parseRange(values.range) }),
    });
    const version = versionFinding(ref.config);
    const result = {
      ...checked,
      findings: version === undefined ? checked.findings : [...checked.findings, version],
    };
    const wall = (performance.now() - started) / 1000;
    const count = result.sampled.length;
    return {
      json: result,
      text: `checked ${count} sampled time${count === 1 ? "" : "s"} in ${wall.toFixed(1)} s (${(count / wall).toFixed(0)} samples/s): ${result.findings.length === 0 ? "no findings" : `${result.findings.length} finding${result.findings.length === 1 ? "" : "s"}`}`,
      findings: result.findings,
    };
  },
});
