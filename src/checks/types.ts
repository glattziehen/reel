import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { finding, type Finding } from "./findings.ts";

/** `src/video.tsx(19,7): error TS2322: Type 'string' is not assignable to type 'number'.` */
const DIAGNOSTIC = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/;
/** A diagnostic without a file, such as a tsconfig.json TypeScript cannot read. */
const GLOBAL = /^error (TS\d+): (.*)$/;

/**
 * Type-checks the project at `root` with its own TypeScript and
 * `tsconfig.json` (reel's TypeScript when the project has none), as
 * `type_error` findings with file and line. A project without a
 * `tsconfig.json` is not type-checked.
 */
export async function typeCheck(root: string): Promise<Finding[]> {
  if (!existsSync(join(root, "tsconfig.json"))) return [];
  const tsc = compiler(root);
  const output = await new Promise<string>((done, fail) => {
    execFile(
      process.execPath,
      [tsc, "--noEmit", "--pretty", "false", "-p", root],
      { cwd: root, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        // Exit code 1 or 2 means diagnostics were printed; anything without output failed to run.
        if (error !== null && stdout === "") fail(incomplete(tsc, stderr) ?? error);
        else done(stdout);
      },
    );
  });
  return parseDiagnostics(output, root);
}

/** The `tsc` script of the project's TypeScript, else of reel's own. */
function compiler(root: string): string {
  for (const from of [join(root, "package.json"), import.meta.filename]) {
    try {
      const manifest = createRequire(from).resolve("typescript/package.json");
      return join(dirname(manifest), "bin", "tsc");
    } catch {
      // Not installed there; try the next.
    }
  }
  throw new Error("TypeScript is not installed: run npm install in the project");
}

/**
 * The error for a `tsc` script that cannot find its executable, which npm
 * installs as an optional package and so can leave out without failing.
 */
function incomplete(tsc: string, stderr: string): Error | undefined {
  const reason = /^Error: ((?:Unable to resolve @typescript\/|Executable not found: ).*)$/m.exec(
    stderr,
  );
  if (reason === null) return undefined;
  const installedIn = resolve(tsc, "../../../..");
  return new Error(
    `TypeScript is not fully installed: run \`npm install\` in ${installedIn} (${reason[1]})`,
  );
}

/** Each diagnostic of `tsc --pretty false` output, its indented continuation lines joined to its message. */
function parseDiagnostics(output: string, root: string): Finding[] {
  const findings: Finding[] = [];
  for (const line of output.split(/\r?\n/)) {
    const located = DIAGNOSTIC.exec(line);
    const global = located === null ? GLOBAL.exec(line) : null;
    if (located !== null) {
      findings.push(
        finding("type_error", {
          file: relative(root, resolve(root, located[1]!)).split("\\").join("/"),
          line: Number(located[2]),
          message: `${located[5]} (${located[4]})`,
          fix: "change the code at this line so its types match what the message says TypeScript expected",
        }),
      );
    } else if (global !== null) {
      findings.push(
        finding("type_error", {
          message: `${global[2]} (${global[1]})`,
          fix: "fix tsconfig.json so TypeScript can check the project",
        }),
      );
    } else if (/^\s+\S/.test(line) && findings.length > 0) {
      const last = findings.at(-1)!;
      last.message = last.message.replace(/ \((TS\d+)\)$/, ` ${line.trim()} ($1)`);
    }
  }
  return findings;
}
