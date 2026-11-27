import { defaultWorkers } from "../../browser/pool.ts";
import { diff as diffModule } from "../../diff/diff.ts";
import { locateModule } from "../../project/config.ts";
import { seconds } from "../../snapshot/snapshot.ts";
import { defineCommand, parseNumber } from "../command.ts";

export const diff = defineCommand({
  name: "diff",
  usage: "reel diff [dir] [--base <rev>] [--at <t,…>] [--workers <n>] [--json]",
  summary:
    "Compare the module's frames with a git revision (default HEAD) and report changes outside the modules whose files changed.",
  options: {
    base: { type: "string", default: "HEAD" },
    at: { type: "string" },
    workers: { type: "string" },
  },
  maxPositionals: 1,
  async run({ positionals, values }) {
    const ref = await locateModule(positionals[0] ?? ".");
    const started = performance.now();
    const result = await diffModule(ref, {
      base: values.base,
      workers:
        values.workers === undefined
          ? defaultWorkers()
          : parseNumber("workers", values.workers, { integer: true, min: 1 }),
      ...(values.at === undefined
        ? {}
        : { at: values.at.split(",").map((t) => parseNumber("at", t, { min: 0 })) }),
    });
    const wall = ((performance.now() - started) / 1000).toFixed(1);
    const count = (code: string) =>
      result.findings.filter((finding) => finding.code === code).length;
    const unexpected = count("unexpected_change");
    const expected = count("expected_change");
    const verdict =
      result.commit === undefined
        ? ""
        : unexpected > 0
          ? `${unexpected} unexpected change${unexpected === 1 ? "" : "s"}, ${expected} expected`
          : expected > 0
            ? `only expected changes (${expected})`
            : "no changes";
    const summary =
      result.commit === undefined
        ? ""
        : `${verdict} against ${values.base} (${result.commit.slice(0, 12)}): ${result.changed} of ${result.sampled.length} sampled times differ, in ${wall} s`;
    return {
      json: { findings: result.findings, images: result.images },
      text: [
        summary,
        ...result.images.map(
          (image) =>
            `image of finding ${image.finding + 1} at t=${seconds(image.t)}s: ${image.path}`,
        ),
      ]
        .filter((line) => line !== "")
        .join("\n"),
      findings: result.findings,
    };
  },
});
