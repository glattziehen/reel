import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { installDependencies, initProject } from "../../project/init.ts";
import { defineCommand } from "../command.ts";

export const init = defineCommand({
  usage: "reel init [dir] [--bare] [--json]",
  summary:
    "Create a project and install dependencies. Use --bare to skip example scenes. After upgrading reel, rerun init to replace generated guides and refresh the marked blocks in AGENTS.md and .gitignore. Your video stays untouched.",
  options: { bare: { type: "boolean" } },
  maxPositionals: 1,
  async run({ positionals, values }) {
    const dir = positionals[0] ?? ".";
    const { changes, created } = await initProject(dir, { bare: values.bare ?? false });
    // Also when an earlier install failed: a retry of init finishes the project.
    if (created || !installed(dir)) await installDependencies(dir);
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

/**
 * Whether reel and React are installed where Node looks for them from the
 * project: its own `node_modules/` or an ancestor's, as in an npm workspace.
 * An install that failed before linking them does not count.
 */
function installed(dir: string): boolean {
  return ["reel", "react", "react-dom"].every((name) => {
    for (let at = resolve(dir); ; at = dirname(at)) {
      if (existsSync(join(at, "node_modules", name, "package.json"))) return true;
      if (dirname(at) === at) return false;
    }
  });
}
