#!/usr/bin/env node
import { enableCompileCache } from "node:module";
import { constants } from "node:os";
import { FindingsError, formatFindings, hasErrors, type Finding } from "../checks/findings.ts";
import { type Command } from "./command.ts";
import { UsageError } from "./parse.ts";

// Node keeps the compiled code of the modules loaded after this in its
// cache directory, so later starts skip compiling Vite, Playwright and the
// commands: the scaffold's check took about 0.1 s less.
enableCompileCache();

// Each command's module is loaded only when it runs: most import Playwright
// and Vite, which take hundreds of milliseconds to load, and `audio` with --fps and
// `doctor` never serve the project. In the order `--help` lists them.
const commands = {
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
} satisfies Record<string, () => Promise<Command>>;

const EXIT_OK = 0;
/** At least one `error` finding. */
const EXIT_FINDINGS = 1;
/** Bad input or a failure that is not a finding (missing FFmpeg, no project). */
const EXIT_FAILURE = 2;

function help(): string {
  const titles: Record<keyof typeof commands, string> = {
    init: "Create or refresh a project.",
    check: "Check types, timing and layout.",
    frames: "Save contact sheets or individual frames.",
    inspect: "Describe layout or movement as text.",
    preview: "Start the live viewer.",
    comments: "Read or resolve preview comments.",
    render: "Encode an MP4 or MKV.",
    audio: "Analyse files or measure the mix.",
    doctor: "Check installed tools, the GPU and cache size.",
    diff: "Compare frames with a git revision.",
  };
  const lines = Object.entries(titles).map(([name, title]) => "  " + name.padEnd(10) + title);
  return [
    "usage: reel <command> [options] [--json]",
    "",
    "commands:",
    ...lines,
    "",
    "Use reel <command> --help for options.",
  ].join("\n");
}

async function main(argv: string[]): Promise<number> {
  const json = argv.includes("--json");
  const [name, ...rest] = argv.filter((arg) => arg !== "--json");
  if (name === undefined && json) return fail(json, new UsageError(`missing command\n\n${help()}`));
  if (name === undefined || name === "--help" || name === "-h") {
    console.log(help());
    return name === undefined ? EXIT_FAILURE : EXIT_OK;
  }
  const load = Object.hasOwn(commands, name) ? commands[name as keyof typeof commands] : undefined;
  if (load === undefined) {
    return fail(json, new UsageError(`unknown command "${name}"\n\n${help()}`));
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
  return [text, ...formatFindings(findings)].filter((line) => line !== "").join("\n");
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
