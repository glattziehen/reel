import { defaultWorkers } from "../../browser/pool.ts";
import { checkProject } from "../../checks/check.ts";
import { writeFindings } from "../../checks/findings.ts";
import { locateVideo } from "../../project/config.ts";
import { defineCommand, parseFrames, parseNumber, parseRange, UsageError } from "../command.ts";

export const check = defineCommand({
  name: "check",
  usage:
    "reel check [--scene <name>] [--range <a-b>] [--at <f,…>] [--samples <per-second>] [--workers <n>] [--json]",
  summary:
    "Check the video: types, lint, then determinism, layout, contrast and timing on sampled frames. Writes .reel/findings.json.",
  options: {
    scene: { type: "string" },
    range: { type: "string" },
    at: { type: "string" },
    samples: { type: "string" },
    workers: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    if (values.at !== undefined && (values.samples !== undefined || values.range !== undefined)) {
      throw new UsageError(
        "--at gives exact frames; it cannot be combined with --samples or --range",
      );
    }
    const root = await locateVideo(".");
    const result = await checkProject(root, {
      ...(values.scene === undefined ? {} : { scene: values.scene }),
      ...(values.range === undefined ? {} : { range: parseRange(values.range) }),
      ...(values.at === undefined ? {} : { at: parseFrames(values.at) }),
      ...(values.samples === undefined
        ? {}
        : { samples: parseNumber("samples", values.samples, { min: 0 }) }),
      workers:
        values.workers === undefined
          ? defaultWorkers()
          : parseNumber("workers", values.workers, { integer: true, min: 1 }),
    });
    await writeFindings(root, result);
    const counts = (["error", "warning", "info"] as const)
      .map(
        (severity) =>
          [severity, result.findings.filter((one) => one.severity === severity).length] as const,
      )
      .filter(([, count]) => count > 0)
      .map(([severity, count]) => `${count} ${severity}${count === 1 ? "" : "s"}`);
    const summary = `${counts.length === 0 ? "no findings" : counts.join(", ")} · ${result.sampled.length} frames sampled`;
    return { json: result, text: summary, findings: result.findings };
  },
});
