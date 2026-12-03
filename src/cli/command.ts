import { availableParallelism } from "node:os";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import type { Finding } from "../checks/findings.ts";

export type CommandResult = {
  /** The `--json` shape from the plan's CLI table. */
  json: unknown;
  /** Human-readable summary printed without `--json`. */
  text: string;
  /** Printed in text mode; any `error` sets exit code 1. */
  findings: Finding[];
  /** Sets exit code 1 without a finding (`doctor`: a required tool is missing). */
  failed?: boolean;
  /** The command printed its output as it ran (`preview`); nothing is printed at the end. */
  streamed?: boolean;
};

export type Command = {
  usage: string;
  summary: string;
  /** Shuts down on SIGINT, SIGTERM and SIGHUP itself (`preview`) instead of exiting at once. */
  handlesSignals?: boolean;
  /** `json`: whether `--json` was given, for a command that prints as it goes. */
  run(argv: string[], json: boolean): Promise<CommandResult>;
};

/** Bad command-line input; exits with code 2. */
export class UsageError extends Error {}

type Parsed<O extends ParseArgsOptionsConfig> = ReturnType<
  typeof parseArgs<{ options: O; allowPositionals: true; strict: true }>
>;

/**
 * Builds a command whose `run` receives typed, already-parsed arguments.
 * `--json` and `--help` are handled by `main.ts` and stripped before parsing.
 */
export function defineCommand<O extends ParseArgsOptionsConfig>(spec: {
  usage: string;
  summary: string;
  handlesSignals?: boolean;
  options: O;
  maxPositionals: number;
  run(args: Parsed<O>, json: boolean): Promise<CommandResult>;
}): Command {
  return {
    usage: spec.usage,
    summary: spec.summary,
    ...(spec.handlesSignals === undefined ? {} : { handlesSignals: spec.handlesSignals }),
    async run(argv, json) {
      let args: Parsed<O>;
      try {
        args = parseArgs({
          args: argv,
          options: spec.options,
          allowPositionals: true,
          strict: true,
        });
      } catch (error) {
        throw new UsageError(error instanceof Error ? error.message : String(error));
      }
      if (args.positionals.length > spec.maxPositionals) {
        throw new UsageError(`too many arguments: ${args.positionals.join(" ")}`);
      }
      return spec.run(args, json);
    },
  };
}

/** Parses a numeric flag value or throws a `UsageError` naming the flag. */
export function parseNumber(
  flag: string,
  value: string,
  { integer = false, min = -Infinity } = {},
): number {
  const number = Number(value);
  if (
    value.trim() === "" ||
    !Number.isFinite(number) ||
    (integer && !Number.isInteger(number)) ||
    number < min
  ) {
    throw new UsageError(
      `--${flag} must be ${integer ? "an integer" : "a number"} >= ${min}, got "${value}"`,
    );
  }
  return number;
}

/**
 * Parses `--workers <n>`, browsers in parallel. Default: half the logical
 * CPUs, at least 1. Here, not beside the pool, so `main.ts` loads no browser code.
 */
export function parseWorkers(value: string | undefined): number {
  return value === undefined
    ? Math.max(1, Math.floor(availableParallelism() / 2))
    : parseNumber("workers", value, { integer: true, min: 1 });
}

/**
 * Parses `--range <a-b>`: `a` to `b` inclusive, `b` not before `a`; whole
 * frames, or with `seconds` seconds of a file, decimals allowed.
 */
export function parseRange(value: string, seconds = false): [number, number] {
  const number = seconds ? String.raw`(\d+(?:\.\d+)?)` : String.raw`(\d+)`;
  const match = new RegExp(`^${number}-${number}$`).exec(value);
  if (match === null) {
    throw new UsageError(
      `--range must be <a-b>, ${seconds ? "seconds of the file" : "two whole frame numbers"}, got "${value}"`,
    );
  }
  const range: [number, number] = [Number(match[1]), Number(match[2])];
  // Digits enough to round to Infinity, or past exact integers, name no frame.
  if (!range.every((end) => (seconds ? Number.isFinite(end) : Number.isSafeInteger(end)))) {
    throw new UsageError(
      `--range ends must be ${seconds ? "finite numbers" : "safe integers"}, got "${value}"`,
    );
  }
  if (range[1] < range[0])
    throw new UsageError(`--range must not end before it starts, got "${value}"`);
  return range;
}

/** Parses `--at <f,…>`: whole frame numbers, or with `seconds` seconds of a file. */
export function parseFrames(value: string, seconds = false): number[] {
  return value.split(",").map((part) => parseNumber("at", part, { integer: !seconds, min: 0 }));
}
