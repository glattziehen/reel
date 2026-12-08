#!/usr/bin/env node
import { enableCompileCache } from "node:module";
import { constants } from "node:os";
import { FindingsError, formatFinding, hasErrors, type Finding } from "../checks/findings.ts";
import { UsageError, type Command } from "./command.ts";

// Node keeps the compiled code of the modules loaded after this in its
// cache directory, so later starts skip compiling Vite, Playwright and the
// commands: the scaffold's check started 0.1–0.2 s sooner (see plan: Budgets).
enableCompileCache();

// Each command's module is loaded only when it runs: most import Playwright
// and Vite, which take hundreds of milliseconds to load, and `audio` and
// `doctor` never serve the project. In the order `--help` lists them.
const commands: Record<string, () => Promise<Command>> = {
  init: async () => (await import("./commands/init.ts")).init,
  check: async () => (await import("./commands/check.ts")).check,
  frames: async () => (await import("./commands/frames.ts")).frames,
  inspect: async () => (await import("./commands/inspect.ts")).inspect,
  preview: async () => (await import("./commands/preview.ts")).preview,
  comments: async () => (await import("./commands/comments.ts")).comments,
  render: async () => (await import("./commands/render.ts")).render,
  audio: async () => (await import("./commands/audio.ts")).audio,
  doctor: async () => (await import("./commands/doctor.ts")).doctor,
  diff: async () => (await import("./commands/diff.ts")).diff,
};

const EXIT_OK = 0;
/** At least one `error` finding. */
const EXIT_FINDINGS = 1;
/** Bad input or a failure that is not a finding (missing FFmpeg, no project). */
const EXIT_FAILURE = 2;

async function help(): Promise<string> {
  const width = Math.max(...Object.keys(commands).map((name) => name.length));
  const lines = await Promise.all(
    Object.entries(commands).map(
      async ([name, load]) => `  ${name.padEnd(width)}  ${(await load()).summary}`,
    ),
  );
  return ["usage: reel <command> [options] [--json]", "", "commands:", ...lines].join("\n");
}

async function main(argv: string[]): Promise<number> {
  const json = argv.includes("--json");
  const [name, ...rest] = argv.filter((arg) => arg !== "--json");
  if (name === undefined && json)
    return fail(json, new UsageError(`missing command\n\n${await help()}`));
  if (name === undefined || name === "--help" || name === "-h") {
    console.log(await help());
    return name === undefined ? EXIT_FAILURE : EXIT_OK;
  }
  const load = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (load === undefined) {
    return fail(json, new UsageError(`unknown command "${name}"\n\n${await help()}`));
  }
  const command = await load();
  if (rest.includes("--help") || rest.includes("-h")) {
    console.log(`usage: ${command.usage}\n\n${command.summary}`);
    return EXIT_OK;
  }
  if (!command.handlesSignals) {
    // Node's default action on SIGTERM and SIGHUP skips the `exit` handlers,
    // and while browsers run Playwright turns SIGTERM into a failed capture.
    // Exiting here at once runs them: Playwright's kills the browsers,
    // src/temp.ts's removes temporary directories.
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
      process.once(signal, () => process.exit(128 + constants.signals[signal]));
    }
  }
  try {
    const result = await command.run(rest, json);
    if (!result.streamed) {
      console.log(
        json ? JSON.stringify(result.json, null, 2) : withFindings(result.text, result.findings),
      );
    }
    return result.failed || hasErrors(result.findings) ? EXIT_FINDINGS : EXIT_OK;
  } catch (error) {
    if (error instanceof FindingsError) {
      console.log(
        json
          ? JSON.stringify({ findings: error.findings }, null, 2)
          : withFindings("", error.findings),
      );
      return EXIT_FINDINGS;
    }
    return fail(json, error);
  }
}

function withFindings(text: string, findings: Finding[]): string {
  return [text, ...findings.map(formatFinding)].filter((line) => line !== "").join("\n");
}

function fail(json: boolean, error: unknown): number {
  const message = error instanceof Error ? error.message : String(error);
  if (json) {
    console.log(JSON.stringify({ error: message }, null, 2));
  } else {
    console.error(`reel: ${message}`);
  }
  return EXIT_FAILURE;
}

process.exitCode = await main(process.argv.slice(2));
