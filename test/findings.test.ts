import { describe, expect, test } from "vitest";
import { mergeSamples, type Observation } from "../src/checks/findings.ts";

const at = (t: number, extra: Partial<Observation> = {}): Observation => ({
  code: "nondeterministic_frame",
  severity: "error",
  file: "scene.js",
  message: "differs",
  t,
  ...extra,
});

describe("mergeSamples", () => {
  const sampled = [0, 0.25, 0.5, 0.75, 1, 1.25];

  test("merges consecutive samples into one span and splits at a gap", () => {
    const findings = mergeSamples(sampled, [at(0.25), at(0.5), at(0.75), at(1.25)]);

    expect(findings.map((one) => one.time)).toEqual([
      [0.25, 0.75],
      [1.25, 1.25],
    ]);
    expect(findings[0]).not.toHaveProperty("t");
  });

  test("keeps findings at different places apart and orders spans by time", () => {
    const findings = mergeSamples(sampled, [
      at(0.5, { file: "b/scene.js" }),
      at(0, { file: "a/scene.js" }),
      at(0.25, { file: "a/scene.js" }),
      at(0.75, { file: "b/scene.js" }),
    ]);

    expect(findings.map((one) => [one.file, one.time])).toEqual([
      ["a/scene.js", [0, 0.25]],
      ["b/scene.js", [0.5, 0.75]],
    ]);
  });

  test("drops spans shorter than the code's persistence", () => {
    // text_overlap must persist 0.5 s; text_overflow 0.2 s.
    const findings = mergeSamples(sampled, [
      at(0, { code: "text_overlap" }),
      at(0.25, { code: "text_overlap" }),
      at(1, { code: "text_overflow" }),
      at(1.25, { code: "text_overflow" }),
      at(0.5, { code: "text_overflow", selector: ".lone" }),
    ]);

    expect(findings.map((one) => [one.code, one.time])).toEqual([["text_overflow", [1, 1.25]]]);
  });

  test("a code without persistence reports a single sample", () => {
    expect(mergeSamples(sampled, [at(1)]).map((one) => one.time)).toEqual([[1, 1]]);
  });

  test("unites the rects of a span", () => {
    const [merged] = mergeSamples(sampled, [
      at(0, { rect: { x: 10, y: 10, w: 10, h: 10 } }),
      at(0.25, { rect: { x: 0, y: 15, w: 5, h: 20 } }),
    ]);

    expect(merged!.rect).toEqual({ x: 0, y: 10, w: 20, h: 25 });
  });

  test("gives the same output for observations in any order", () => {
    const observations = [
      at(0.5, { selector: ".b", rect: { x: 0, y: 0, w: 1, h: 1 } }),
      at(0.5, { selector: ".a", message: "z" }),
      at(0.5, { selector: ".a", message: "y" }),
      at(0.5, { selector: ".b", rect: { x: 5, y: 5, w: 1, h: 1 } }),
      at(0.75, { selector: ".b" }),
      at(0, { file: "other.js" }),
    ];
    const expected = JSON.stringify(mergeSamples(sampled, observations));

    for (let i = 0; i < 20; i++) {
      const shuffled = [...observations].sort(() => Math.random() - 0.5);
      expect(JSON.stringify(mergeSamples(sampled, shuffled))).toBe(expected);
    }
    expect(mergeSamples(sampled, observations)).toEqual([
      expect.objectContaining({ file: "other.js", time: [0, 0] }),
      expect.objectContaining({ selector: ".a", message: "y", time: [0.5, 0.5] }),
      expect.objectContaining({
        selector: ".b",
        time: [0.5, 0.75],
        rect: { x: 0, y: 0, w: 6, h: 6 },
      }),
    ]);
  });

  test("rejects an observation at a time that was not sampled", () => {
    expect(() => mergeSamples(sampled, [at(0.3)])).toThrow(/not sampled/);
  });
});
