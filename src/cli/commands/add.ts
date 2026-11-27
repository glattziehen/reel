import { addModule } from "../../project/add.ts";
import { defineCommand, parseNumber, UsageError } from "../command.ts";

export const add = defineCommand({
  name: "add",
  usage: "reel add <dir> [--after <sibling>] [--duration <s>] [--json]",
  summary: "Scaffold a module and insert it into its parent's <reel-sequence>.",
  options: {
    after: { type: "string" },
    duration: { type: "string", default: "3" },
  },
  maxPositionals: 1,
  async run({ positionals, values }) {
    const dir = positionals[0];
    if (dir === undefined)
      throw new UsageError("missing the new module's directory: reel add <dir>");
    const duration = parseNumber("duration", values.duration, { min: 0 });
    if (duration === 0) throw new UsageError("--duration must be > 0");
    const result = await addModule(dir, {
      duration,
      ...(values.after === undefined ? {} : { after: values.after }),
    });
    const parent = result.parent === "" ? "the root module" : result.parent;
    return {
      // The root module is "." wherever a person or agent reads it.
      json: { ...result, parent: result.parent === "" ? "." : result.parent },
      text: [...result.created.map((file) => `created ${file}`), `mounted in ${parent}`].join("\n"),
      findings: [],
    };
  },
});
