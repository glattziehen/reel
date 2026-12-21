// Flag values parsed and checked. No Node imports, so the viewer's bundle
// checks a render's options with the same code as `reel render`.
import { rangeLength } from "../runtime/frames.ts";

/** Bad command-line input; exits with code 2. */
export class UsageError extends Error {}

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
      `--${flag} must be ${integer ? "an integer" : "a number"}${min === -Infinity ? "" : ` >= ${min}`}, got "${value}"`,
    );
  }
  return number;
}

/**
 * Parses `--range <a-b>`: `a` to `b` inclusive. Whole frames, where a
 * negative one counts from the end of the scope (`-30--1`: the last 30),
 * resolved once the video is known; or with `seconds`, seconds of a file,
 * decimals allowed and never negative.
 */
export function parseRange(value: string, seconds = false): [number, number] {
  const number = seconds ? String.raw`(\d+(?:\.\d+)?)` : String.raw`(-?\d+)`;
  const match = new RegExp(`^${number}-${number}$`).exec(value);
  if (match === null) {
    throw new UsageError(
      `--range must be <a-b>, ${seconds ? "seconds of the file" : "two whole frame numbers, negative ones counted from the end"}, got "${value}"`,
    );
  }
  const range: [number, number] = [Number(match[1]), Number(match[2])];
  // Digits enough to round to Infinity, or past exact integers, name no frame.
  if (!range.every((end) => (seconds ? Number.isFinite(end) : Number.isSafeInteger(end)))) {
    throw new UsageError(
      `--range ends must be ${seconds ? "finite numbers" : "safe integers"}, got "${value}"`,
    );
  }
  // Ends counted from different ends are ordered only once the length is known.
  if ((rangeLength(range) ?? 1) < 1) {
    throw new UsageError(`--range must not end before it starts, got "${value}"`);
  }
  return range;
}

/**
 * Parses `--at <f,…>`: whole frame numbers, negative ones counted from the
 * end of the scope (-1 the last); or with `seconds`, seconds of a file.
 */
export function parseFrames(value: string, seconds = false): number[] {
  return value
    .split(",")
    .map((part) => (seconds ? parseNumber("at", part, { min: 0 }) : parseFrame(part)));
}

/** Parses one `--at <f>`: a whole frame number, negative counted from the end. */
export function parseFrame(value: string): number {
  return parseNumber("at", value, { integer: true });
}
