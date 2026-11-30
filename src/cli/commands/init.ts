import { installDependencies, initProject } from "../../project/init.ts";
import { defineCommand } from "../command.ts";

export const init = defineCommand({
  name: "init",
  usage: "reel init [dir] [--json]",
  summary:
    "Scaffold a project and install its dependencies, or refresh one after upgrading reel: rewrites what reel owns, keeps your files.",
  options: {},
  maxPositionals: 1,
  async run({ positionals }) {
    const dir = positionals[0] ?? ".";
    const { changes, created } = await initProject(dir);
    if (created) await installDependencies(dir);
    const changed = changes.filter((change) => change.action !== "unchanged");
    return {
      json: { changes },
      text:
        changed.length === 0
          ? `up to date: ${changes.length} files unchanged`
          : changed.map((change) => `${change.action.padEnd(7)} ${change.path}`).join("\n"),
      findings: [],
    };
  },
});
