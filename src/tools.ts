import { execFile } from "node:child_process";

/**
 * The first line `command args` prints, or undefined when `command` is not
 * on `PATH`. A command that runs but fails still counts as found, with an
 * empty line: it exists, it just reports no version.
 */
export function firstLine(command: string, args: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 10_000 }, (error, stdout) => {
      if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") resolve(undefined);
      else resolve(stdout.split("\n")[0]!.trim());
    });
  });
}
