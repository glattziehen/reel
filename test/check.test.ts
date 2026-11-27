import { describe, expect, test } from "vitest";
import { initProject } from "../src/project/init.ts";
import { fixture, project, reel } from "./reel.ts";

const check = async (...args: string[]) => {
  const result = await reel("check", ...args, "--workers", "2", "--json");
  return { code: result.code, ...JSON.parse(result.stdout) };
};

describe("reel check: determinism", () => {
  test("a from() tween overlapping another tween of the same property fails", async () => {
    const result = await check(fixture("from-cold-seek"));

    // The entrance runs from 1 s to 2 s over a drift that runs throughout. At
    // the last frame the page arrives forward from frame 0, but after it has
    // already played forward and back once, which GSAP also draws differently.
    expect(result.code).toBe(1);
    expect(result.findings).toEqual([
      expect.objectContaining({
        code: "nondeterministic_frame",
        severity: "error",
        file: "scene.js",
        time: [1, 1.7],
        fix: expect.any(String),
      }),
      expect.objectContaining({ code: "nondeterministic_frame", time: [2.9, 2.9] }),
    ]);
    // The box is 40 px square at y 70; only its horizontal position differs.
    expect(result.findings[0].rect).toEqual({ x: 40, y: 70, w: 120, h: 40 });
  });

  test("findings do not depend on how samples are spread over workers", async () => {
    const one = await reel("check", fixture("from-cold-seek"), "--workers", "1", "--json");
    const three = await reel("check", fixture("from-cold-seek"), "--workers", "3", "--json");

    expect(JSON.parse(three.stdout)).toEqual(JSON.parse(one.stdout));
  });

  test("the same tweens one after the other pass", async () => {
    const result = await check(fixture("from-sequential"));

    expect(result).toEqual({
      code: 0,
      findings: [],
      sampled: [0, 0.2, 0.5, 0.7, 1, 1.2, 1.5, 1.7, 2, 2.2, 2.5, 2.7, 2.9],
    });
  });

  test("modules in a sequence pass, arriving from each other and across an overlap", async () => {
    const result = await check(fixture("two-chapters"));

    expect(result.code).toBe(0);
    expect(result.findings).toEqual([]);
    // Each chapter's first, middle and last frames are sampled: intro 0-1.9, outro 1.5-3.9.
    expect(result.sampled).toEqual(expect.arrayContaining([0, 1, 1.9, 1.5, 2.7, 3.9]));
  });

  test("the reel init scaffold passes with no findings", async () => {
    const dir = await project({});
    await initProject(dir);

    const result = await check(dir);

    expect(result.code).toBe(0);
    expect(result.findings).toEqual([]);
  });
});

describe("reel check", () => {
  test("--at samples exactly those times, at the frame on screen, and reports lint findings", async () => {
    const result = await check(fixture("lint/layout_property_tween/bad"), "--at", "0.25,0.04");

    expect(result.code).toBe(0);
    expect(result.sampled).toEqual([0, 0.2]);
    expect(new Set(result.findings.map((one: { code: string }) => one.code))).toEqual(
      new Set(["layout_property_tween"]),
    );
  });

  test("reports requests the page made to the network, after lint's finding for the same URL", async () => {
    const result = await check(fixture("network-blocked"), "--samples", "1");

    expect(result.code).toBe(1);
    expect(result.findings).toEqual([
      expect.objectContaining({ code: "external_url", file: "scene.html", line: 1 }),
      expect.objectContaining({ code: "network_request_blocked" }),
    ]);
    expect(result.sampled).toEqual([0, 0.5, 0.9]);
  });

  test("a module that cannot boot reports why, with nothing sampled", async () => {
    const result = await check(fixture("runtime-error"));

    expect(result.code).toBe(1);
    expect(result.findings).toEqual([
      expect.objectContaining({ code: "runtime_error", file: "scene.js" }),
    ]);
    expect(result.sampled).toEqual([]);
  });

  test("bad flags exit 2", async () => {
    const dir = await project({
      "scene.html": "",
      "scene.js": "export default { duration: 1, build() {} };",
    });

    expect((await reel("check", dir, "--range", "2,1", "--json")).code).toBe(2);
    expect((await reel("check", dir, "--samples", "0", "--json")).code).toBe(2);
    expect((await reel("check", dir, "--at", "5", "--workers", "1", "--json")).code).toBe(2);
  });
});
