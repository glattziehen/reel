import { randomUUID } from "node:crypto";
import { chmod, link, rename, rm, stat, writeFile } from "node:fs/promises";

// Temporary names match the `*.reel-*.tmp` line of the generated .gitignore
// block, so a run killed between write and rename leaves nothing to commit.
const temporaryOf = (file: string): string => `${file}.reel-${process.pid}-${randomUUID()}.tmp`;

/** Writes `file` through a temporary file and a rename, keeping its mode, so no reader sees half of it. */
export async function replaceFile(file: string, content: string): Promise<void> {
  const temporary = temporaryOf(file);
  try {
    await writeFile(temporary, content);
    // writeFile's mode passes through the umask, which could drop group write.
    await chmod(temporary, (await stat(file)).mode);
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Creates `file` whole or not at all: an interrupted run leaves no partial
 * file that a later run would take for the user's. Fails with `EEXIST` when
 * `file` appeared meanwhile, which a rename would silently overwrite.
 */
export async function createFile(file: string, content: string): Promise<void> {
  const temporary = temporaryOf(file);
  try {
    await writeFile(temporary, content);
    await link(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}
