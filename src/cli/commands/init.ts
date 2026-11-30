import { createRequire } from "node:module";
import { join } from "node:path";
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
 * Whether Node resolves reel and React from the project, as Vite will. Hoisted
 * dependencies of an npm workspace count; an install that failed before
 * linking them does not.
 */
function installed(dir: string): boolean {
  const require = createRequire(join(dir, "package.json"));
  try {
    for (const name of ["reel", "react", "react-dom"]) require.resolve(`${name}/package.json`);
    return true;
  } catch {
    return false;
  }
}
