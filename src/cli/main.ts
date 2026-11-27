#!/usr/bin/env node
import { FindingsError, formatFinding, hasErrors, type Finding } from "../checks/findings.ts";
import { UsageError, type Command } from "./command.ts";
import { add } from "./commands/add.ts";
import { audio } from "./commands/audio.ts";
import { check } from "./commands/check.ts";
import { diff } from "./commands/diff.ts";
import { doctor } from "./commands/doctor.ts";
import { guide } from "./commands/guide.ts";
import { init } from "./commands/init.ts";
import { inspect } from "./commands/inspect.ts";
import { lint } from "./commands/lint.ts";
import { render } from "./commands/render.ts";
import { snapshot } from "./commands/snapshot.ts";
import { watch } from "./commands/watch.ts";

const commands: Command[] = [
  init,
  add,
  lint,
  check,
  inspect,
  snapshot,
  diff,
  render,
  watch,
  audio,
  guide,
  doctor,
];

const EXIT_OK = 0;
/** At least one `error` finding. */
const EXIT_FINDINGS = 1;
/** Bad input or a failure that is not a finding (missing FFmpeg, invalid reel.json). */
const EXIT_FAILURE = 2;

function help(): string {
  const width = Math.max(...commands.map((command) => command.name.length));
  const lines = commands.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`);
  return ["usage: reel <command> [options] [--json]", "", "commands:", ...lines].join("\n");
}

async function main(argv: string[]): Promise<number> {
  const json = argv.includes("--json");
  const [name, ...rest] = argv.filter((arg) => arg !== "--json");
  if (name === undefined || name === "--help" || name === "-h") {
    console.log(help());
    return name === undefined ? EXIT_FAILURE : EXIT_OK;
  }
  const command = commands.find((candidate) => candidate.name === name);
  if (command === undefined) {
    return fail(json, new UsageError(`unknown command "${name}"\n\n${help()}`));
  }
  if (rest.includes("--help") || rest.includes("-h")) {
    console.log(`usage: ${command.usage}\n\n${command.summary}`);
    return EXIT_OK;
  }
  if (json && command.noJson) {
    return fail(json, new UsageError(`reel ${command.name} prints Markdown and has no --json`));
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
