import { initProject } from "../../project/init.ts";
import { defineCommand } from "../command.ts";

export const init = defineCommand({
  name: "init",
  usage: "reel init [dir] [--json]",
  summary: "Scaffold a project, or create what is missing in an existing one.",
  options: {},
  maxPositionals: 1,
  async run({ positionals }) {
    const changes = await initProject(positionals[0] ?? ".");
    return {
      json: { changes },
      text: changes.map((change) => `${change.action.padEnd(9)} ${change.path}`).join("\n"),
      findings: [],
    };
  },
});
