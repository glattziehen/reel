import { rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const live = new Set<string>();
let hooked = false;

/**
 * Makes a new empty directory, by default in the system temp directory, for
 * `removeTempDir` to remove when its work ends. A signal ends `reel` through
 * `process.exit`, which skips `finally` blocks but not the `exit` event, so a
 * directory not yet removed goes then. Only SIGKILL leaves one behind.
 */
export async function makeTempDir(prefix: string, parent = tmpdir()): Promise<string> {
  if (!hooked) {
    hooked = true;
    process.once("exit", () => {
      // An FFmpeg the same signal is stopping may still add a file, so the
      // directory is not empty when it is removed: try again.
      const retry = { maxRetries: 10, retryDelay: 20 };
      for (const dir of live) rmSync(dir, { recursive: true, force: true, ...retry });
    });
  }
  const dir = await mkdtemp(join(parent, prefix));
  live.add(dir);
  return dir;
}

export async function removeTempDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  live.delete(dir);
}

/** Writes `path` through a temporary file renamed over it, so no reader sees it half written. */
export async function writeAtomically(path: string, data: string | Buffer): Promise<void> {
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, data);
  await rename(temporary, path);
}
