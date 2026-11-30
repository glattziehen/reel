import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect } from "vitest";

/**
 * A new empty directory for one test. It lives in the test file's own temp
 * directory (see `isolateTemp`), so it is removed with the file's other
 * directories when the file ends, pass or fail. Names never start with
 * `reel-`: that prefix is left to the product, whose leftovers fail the file.
 */
export function tempDir(name = "project"): Promise<string> {
  return mkdtemp(join(tmpdir(), `test-${name}-`));
}

/**
 * Gives the calling test file a temp directory of its own inside `root`, the
 * run's (see test/build.ts), and makes it `TMPDIR`, so the CLI, FFmpeg and
 * Chromium the file starts write there too. When the file ends it fails on
 * any `reel-*` entry a product command left behind, then removes the directory.
 */
export function isolateTemp(root: string): void {
  const own = mkdtempSync(join(root, "file-"));
  process.env["TMPDIR"] = own;
  afterAll(() => {
    const leaked = readdirSync(own).filter((name) => name.startsWith("reel-"));
    rmSync(own, { recursive: true, force: true });
    expect(leaked, "temporary directories reel left behind").toEqual([]);
  });
}
