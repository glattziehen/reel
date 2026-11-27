import { execFile, spawn, type ChildProcess } from "node:child_process";
import { cp, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { WatchLine } from "../src/watch/watch.ts";
import { fixture } from "./reel.ts";

const cli = fileURLToPath(new URL("../dist/cli/reel.js", import.meta.url));

/** A running `reel watch --json`, with its output lines as they arrive. */
export type Watching = {
  child: ChildProcess;
  url: string;
  /** Every line so far. */
  lines: WatchLine[];
  /** The first line after the `from`-th that matches, waiting up to `timeoutMs`. */
  next(match: (line: WatchLine) => boolean, from?: number, timeoutMs?: number): Promise<WatchLine>;
  /** Sends SIGTERM and resolves with the exit code once the process has exited. */
  stop(): Promise<number | null>;
};

/** A copy of fixture `name` in a new temporary directory, to edit freely. */
export async function copyFixture(name: string): Promise<string> {
  const dir = join(await mkdtemp(join(tmpdir(), "reel-watch-")), name);
  await cp(fixture(name), dir, { recursive: true });
  return dir;
}

export async function startWatch(dir: string, ...args: string[]): Promise<Watching> {
  const child = spawn(process.execPath, [cli, "watch", dir, "--json", ...args], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const lines: WatchLine[] = [];
  const waiters = new Set<() => void>();
  createInterface({ input: child.stdout! }).on("line", (line) => {
    lines.push(JSON.parse(line) as WatchLine);
    for (const wake of waiters) wake();
  });
  const exited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  const next: Watching["next"] = (match, from = 0, timeoutMs = 30_000) =>
    new Promise((done, fail) => {
      const look = () => {
        const found = lines.slice(from).find(match);
        if (found === undefined) return false;
        waiters.delete(wake);
        clearTimeout(timer);
        done(found);
        return true;
      };
      const wake = () => void look();
      const timer = setTimeout(() => {
        waiters.delete(wake);
        fail(new Error(`no matching line within ${timeoutMs} ms; got ${JSON.stringify(lines)}`));
      }, timeoutMs);
      if (!look()) waiters.add(wake);
    });
  const first = await next((line) => "viewer" in line);
  return {
    child,
    url: (first as { viewer: string }).viewer,
    lines,
    next,
    async stop() {
      child.kill("SIGTERM");
      return exited;
    },
  };
}

/** The pids of a process's direct children: the Chromium processes `reel watch` launched. */
export async function childPids(pid: number): Promise<number[]> {
  const { stdout } = await promisify(execFile)("ps", ["-o", "pid=", "--ppid", String(pid)]).catch(
    () => ({ stdout: "" }),
  );
  return stdout
    .split("\n")
    .map((line) => Number(line.trim()))
    .filter((value) => value > 0);
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
