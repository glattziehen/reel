import { execFile, spawn } from "node:child_process";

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

/**
 * Runs an FFmpeg tool for its stdout and stderr. A failed run rejects with
 * `failure` of its last stderr line, the one that says why.
 */
export function run(
  tool: string,
  args: string[],
  failure = (message: string): Error => new Error(message),
): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(tool, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.once("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "ENOENT" ? new Error(`${tool} is not on PATH; install FFmpeg`) : error),
    );
    child.once("close", (code, signal) => {
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr });
      else {
        const last = stderr.trim().split("\n").at(-1);
        reject(failure(last || `${tool} exited with ${signal ?? `code ${code}`}`));
      }
    });
  });
}
