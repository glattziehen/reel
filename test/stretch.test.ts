import { describe, expect, test } from "vitest";
import { stretch } from "../src/audio/stretch.ts";

const RATE = 48_000;

/** `seconds` of a `hz` tone at 0.5. */
function tone(hz: number, seconds: number): Float32Array {
  return Float32Array.from(
    { length: seconds * RATE },
    (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE),
  );
}

/** Sign changes per second: twice the frequency of a pure tone. */
function crossingsPerSecond(samples: Float32Array): number {
  let count = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i - 1]! < 0 !== samples[i]! < 0) count++;
  }
  return count / (samples.length / RATE);
}

function rms(samples: Float32Array): number {
  return Math.sqrt(samples.reduce((sum, one) => sum + one * one, 0) / samples.length);
}

describe("stretch", () => {
  test.each([0.5, 0.75, 1.25, 1.5, 1.75, 2])(
    "at %sx, a tone plays at another length at the same pitch and level",
    (speed) => {
      const input = tone(440, 2);
      const [left, right] = stretch([input, input], RATE, speed);
      expect(left!.length).toBe(Math.ceil(input.length / speed));
      expect(right).toEqual(left);
      expect(crossingsPerSecond(left!)).toBeCloseTo(880, -1);
      // No gaps or doubled overlaps: the level holds within 5 %, from the first sample to the last.
      for (const part of [left!.subarray(0, 4800), left!.subarray(-4800), left!]) {
        expect(Math.abs(rms(part) / rms(input) - 1)).toBeLessThan(0.05);
      }
    },
  );
});
