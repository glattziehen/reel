import { execFile } from "node:child_process";
import { mkdtemp, readdir, realpath, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createBuilder } from "vite";
import type { TestProject } from "vitest/node";

/** A run's temp directory; setup sweeps stale ones by this prefix. */
const PREFIX = "reel-tests-";

/**
 * A run touches its directory this often; one untouched for `STALE_MS` is
 * a run's that is gone. Liveness by pid is no proof: a run in another pid
 * namespace (an agent's sandbox sharing /tmp) sees a live run's pid as dead.
 */
const HEARTBEAT_MS = 10_000;
const STALE_MS = 5 * 60_000;

/**
 * Builds dist/ (tests run the built CLI, serve the built library and
 * type-check against its declarations) and
 * makes the run's temp directory, which every test file's own lives in.
 * Teardown removes it; a run killed before teardown leaves it, so each run
 * first removes those no run has touched for `STALE_MS`. Teardown also fails the
 * run when a test wrote into test/fixtures/, which files running at once share.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  for (const name of await readdir(tmpdir())) {
    if (!name.startsWith(PREFIX)) continue;
    const dir = join(tmpdir(), name);
    const touched = (await stat(dir).catch(() => undefined))?.mtimeMs ?? Date.now();
    if (Date.now() - touched > STALE_MS) await rm(dir, { recursive: true, force: true });
  }
  // By its real path, which is the one reel reports: macOS's temp directory is behind a link.
  const root = await mkdtemp(join(await realpath(tmpdir()), `${PREFIX}${process.pid}-`));
  const heartbeat = setInterval(() => {
    const now = new Date();
    utimes(root, now, now).catch(() => {});
  }, HEARTBEAT_MS);
  heartbeat.unref();
  project.provide("tempRoot", root);
  // Vitest sets NODE_ENV to "test", which would bundle React's development build.
  const mode = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    await (await createBuilder({ logLevel: "warn" })).buildApp();
  } finally {
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
  }
  // The package's declarations, as `npm run build` emits them.
  await promisify(execFile)(fileURLToPath(new URL("../node_modules/.bin/tsc", import.meta.url)), [
    "-p",
    fileURLToPath(new URL("../tsconfig.lib.json", import.meta.url)),
  ]);
  return async () => {
    clearInterval(heartbeat);
    await rm(root, { recursive: true, force: true });
    const fixtures = fileURLToPath(new URL("fixtures/", import.meta.url));
    const { stdout } = await promisify(execFile)("git", ["ls-files", "--others", fixtures]);
    if (stdout !== "") throw new Error(`tests wrote into test/fixtures/:\n${stdout}`);
  };
}
