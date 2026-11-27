import { lintModule } from "../../checks/lint/index.ts";
import { locateModule } from "../../project/config.ts";
import { versionFinding } from "../../project/version.ts";
import { defineCommand } from "../command.ts";

export const lint = defineCommand({
  name: "lint",
  usage: "reel lint [dir] [--json]",
  summary:
    "Check the module (default: the current directory) and its children statically, without a browser.",
  options: {},
  maxPositionals: 1,
  async run({ positionals }) {
    const ref = await locateModule(positionals[0] ?? ".");
    const version = versionFinding(ref.config);
    const findings = [...(await lintModule(ref)), ...(version === undefined ? [] : [version])];
    return {
      json: { findings },
      text:
        findings.length === 0
          ? "no findings"
          : `${findings.length} finding${findings.length === 1 ? "" : "s"}`,
      findings,
    };
  },
});
