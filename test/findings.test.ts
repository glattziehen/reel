import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { catalog, mergeSamples, type Observation } from "../src/checks/findings.ts";
import { decodePng, decodeRegion } from "../src/checks/png.ts";
import { project, reel } from "./reel.ts";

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

describe("the catalog table", () => {
  test("holds exactly the plan's finding catalog", async () => {
    const plan = await readFile(new URL("../plans/reel.md", import.meta.url), "utf8");
    const section = plan.slice(
      plan.indexOf("### Finding catalog"),
      plan.indexOf("## Agent surface"),
    );
    const codes = [...section.matchAll(/^\| `([a-z_]+)`(?: \/ `([a-z_]+)`)? \|/gm)].flatMap((m) =>
      m.slice(1).filter(Boolean),
    );

    expect(Object.keys(catalog).sort()).toEqual([...new Set(codes)].sort());
  });

  test("holds every code the source can emit", async () => {
    const src = new URL("../src/", import.meta.url).pathname;
    const files = (await readdir(src, { recursive: true })).filter((file) => file.endsWith(".ts"));
    const emitted = new Set<string>();
    for (const file of files) {
      const text = await readFile(join(src, file), "utf8");
      // Object literals with a code, and the helpers that take one first.
      for (const match of text.matchAll(
        /\bcode: "([a-z]+_[a-z_]+)"|\b(?:finding|add)\("([a-z]+_[a-z_]+)"/g,
      )) {
        emitted.add(match[1] ?? match[2]!);
      }
    }

    expect(emitted.size).toBeGreaterThan(30);
    expect([...emitted].filter((code) => !(code in catalog))).toEqual([]);
  });
});

describe("decodeRegion", () => {
  test("gives the same pixels as cutting the rect from a full decode", async () => {
    const dir = await project({
      "scene.html": `<style>:host { background: linear-gradient(90deg, #123, #fa0); }</style><p style="position: absolute; left: 50px; top: 60px; margin: 0; color: #fff">Region</p>`,
      "scene.js": "export default { duration: 0.1, build() {} };",
    });
    const out = await reel("snapshot", dir, "--at", "0", "--workers", "2", "--json");
    const png = await readFile(JSON.parse(out.stdout).stills[0].path);
    const full = decodePng(png);
    const rect = { x: 40, y: 50, w: 120, h: 40 };

    const region = decodeRegion(png, rect);

    const expected: number[] = [];
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      const from = (y * full.width + rect.x) * full.channels;
      expected.push(...full.data.subarray(from, from + rect.w * full.channels));
    }
    expect([...region.data]).toEqual(expected);
    expect(region).toMatchObject({ width: 120, height: 40, channels: full.channels });
  });
});
