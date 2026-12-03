import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Finding } from "../src/checks/findings.ts";
import { fixture, linkModules, project, reelIn, withWorkers, fixtureProject } from "./reel.ts";

export type Checked = { code: number; findings: Finding[]; sampled: number[]; root: string };

/** `reel check --json` in a copy of fixture `name`. */
export async function check(name: string, ...args: string[]): Promise<Checked> {
  const root = await fixtureProject(name);
  const run = await reelIn(root, "check", ...withWorkers(["--json", ...args]));
  return { code: run.code, ...JSON.parse(run.stdout), root };
}

/** `reel check --json` on a project written from `files`, with its node_modules linked. */
export async function checkFiles(
  files: Record<string, string>,
  ...args: string[]
): Promise<Checked> {
  const root = await project(files);
  await linkModules(root);
  const run = await reelIn(root, "check", ...withWorkers(["--json", ...args]));
  return { code: run.code, ...JSON.parse(run.stdout), root };
}

/** The lines of `src/video.tsx` marked `/* expect *\/` or `// expect`: the elements a finding must name. */
export async function expectedLines(name: string, file = "src/video.tsx"): Promise<number[]> {
  const text = await readFile(join(fixture(name), file), "utf8");
  return text
    .split("\n")
    .flatMap((line, index) => (/\/[/*] expect\b/.test(line) ? [index + 1] : []));
}

// The layout and contrast fixtures stand still on purpose, so most are
// mostly_still too; that code has fixtures of its own.
export const moving = (findings: Finding[]) =>
  findings.filter((one) => one.code !== "mostly_still");

export const located = (finding: Finding) => ({
  code: finding.code,
  file: finding.file,
  line: finding.line,
  clip: finding.clip,
  frames: finding.frames,
});
