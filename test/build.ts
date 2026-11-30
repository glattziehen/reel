import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createBuilder } from "vite";
import type { TestProject } from "vitest/node";

const PREFIX = "reel-suite-";

/**
 * Builds dist/ (tests run the built CLI, serve the built library and
 * type-check against its declarations) and
 * makes the run's temp directory, which every test file's own lives in.
 * Teardown removes it; a run killed before teardown leaves it, so each run
 * first removes those of runs whose process is gone. Teardown also fails the
 * run when a test wrote into test/fixtures/, which files running at once share.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  for (const name of await readdir(tmpdir())) {
    const pid = Number(name.slice(PREFIX.length).split("-")[0]);
    if (name.startsWith(PREFIX) && !alive(pid)) {
      await rm(join(tmpdir(), name), { recursive: true, force: true });
    }
  }
  const root = await mkdtemp(join(tmpdir(), `${PREFIX}${process.pid}-`));
  project.provide("tempRoot", root);
  const builder = await createBuilder({ logLevel: "warn" });
  await builder.buildApp();
  // The package's declarations, as `npm run build` emits them.
  await promisify(execFile)(fileURLToPath(new URL("../node_modules/.bin/tsc", import.meta.url)), [
    "-p",
    fileURLToPath(new URL("../tsconfig.lib.json", import.meta.url)),
  ]);
  return async () => {
    await rm(root, { recursive: true, force: true });
    const fixtures = fileURLToPath(new URL("fixtures/", import.meta.url));
    const { stdout } = await promisify(execFile)("git", ["ls-files", "--others", fixtures]);
    if (stdout !== "") throw new Error(`tests wrote into test/fixtures/:\n${stdout}`);
  };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
