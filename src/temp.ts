import { rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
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
      for (const dir of live) rmSync(dir, { recursive: true, force: true });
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
