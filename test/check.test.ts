import { fileURLToPath } from "node:url";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { initProject } from "../src/project/init.ts";
import { fixture, project, reel, reelWith } from "./reel.ts";

const check = async (...args: string[]) => {
  const result = await reel("check", ...args, "--workers", "2", "--json");
  return { code: result.code, ...JSON.parse(result.stdout) };
};

describe("reel check: determinism", () => {
  test("a from() tween overlapping another tween of the same property fails", async () => {
    const result = await check(fixture("from-cold-seek"));

    // The entrance runs from 1 s to 2 s over a drift that runs throughout.
    // GSAP draws overlapping tweens of one property in the order the playhead
    // crosses them, so frames in and after the entrance differ by direction.
    expect(result.code).toBe(1);
    expect(result.findings).toEqual([
      expect.objectContaining({
        code: "nondeterministic_frame",
        severity: "error",
        file: "scene.js",
        time: [1, 1.2],
        fix: expect.any(String),
      }),
      expect.objectContaining({ code: "nondeterministic_frame", time: [1.7, 2] }),
      expect.objectContaining({ code: "nondeterministic_frame", time: [2.9, 2.9] }),
    ]);
    // The box is 40 px square at y 70; only its horizontal position differs.
    expect(result.findings[0].rect).toMatchObject({ y: 70, h: 40 });
    expect(result.findings[0].message).toContain("elements there: .box");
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

  test("a set() at time 0 shows on a fresh page's first frame", async () => {
    const result = await check(fixture("set-at-start"));

    expect(result.code).toBe(0);
    expect(result.findings).toEqual([]);
  });

  test("text whose raster depends on earlier frames, but not visibly, passes", async () => {
    const result = await check(fixture("raster-paths"));

    expect(result.code).toBe(0);
    expect(result.findings).toEqual([]);
  });

  test("modules in a sequence pass, arriving from each other and across an overlap", async () => {
    const result = await check(fixture("two-chapters"));

    expect(result.code).toBe(0);
    expect(result.findings).toEqual([]);
    // Each chapter's first, middle and last frames are sampled: intro 0-1.9, outro 1.5-3.9.
    expect(result.sampled).toEqual(expect.arrayContaining([0, 1, 1.9, 1.5, 2.7, 3.9]));
  });

  test("the reel init scaffold passes with no findings", async () => {
    // An empty directory: in one with a reel.json, init only refreshes and writes no example scaffold.
    const dir = await mkdtemp(join(tmpdir(), "reel-test-"));
    await initProject(dir);

    const result = await check(dir);

    expect(result.code).toBe(0);
    expect(result.findings).toEqual([]);
  });
});

/** Findings other than `first_frame_empty`, which a test page that starts blank also gets. */
const withoutBlankStart = (findings: { code: string }[]) =>
  findings.filter((one) => one.code !== "first_frame_empty");

const box = `<style>
  :host { background: #000; }
  .box { position: absolute; left: 0; top: 0; width: 40px; height: 40px; background: #fff; }
</style>
<div class="box"></div>
`;

describe("reel check: what the arrival path catches", () => {
  test("a module that moves on every seek fails, even when each sample is sought once", async () => {
    const chapter = (moves: boolean) => ({
      "scene.html": box,
      "scene.js": `let x = 0;
export default {
  duration: 0.1,
  build({ root }) {
    const el = root.querySelector(".box");
    return { seek() { ${moves ? "x += 10;" : ""} el.style.transform = \`translateX(\${x}px)\`; } };
  },
};`,
    });
    const dir = await project({
      "scene.html": `<reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="b"></reel-scene></reel-sequence>`,
      "scene.js": "export default { build() {} };",
      ...Object.fromEntries(Object.entries(chapter(true)).map(([k, v]) => [`a/${k}`, v])),
      ...Object.fromEntries(Object.entries(chapter(false)).map(([k, v]) => [`b/${k}`, v])),
    });

    const result = await check(dir);

    expect(result.sampled).toEqual([0, 0.1]);
    expect(result.findings).toEqual([
      expect.objectContaining({ code: "nondeterministic_frame", time: [0, 0], file: "a/scene.js" }),
    ]);
  });

  test("state latched on an unsampled frame fails at the sample after it", async () => {
    // Frame 0.1 is not sampled; seeking it once shows the box from then on.
    const dir = await project({
      "scene.html": box,
      "scene.js": `export default {
  duration: 1,
  build({ root }) {
    const el = root.querySelector(".box");
    let latched = false;
    return { seek(t) { if (Math.round(t * 10) === 1) latched = true; el.style.opacity = latched ? 1 : 0; } };
  },
};`,
    });

    const result = await check(dir, "--at", "0,0.2");

    // Frame 0 is blank, which the timing check also reports; this test is about the latch.
    expect(withoutBlankStart(result.findings)).toEqual([
      expect.objectContaining({ code: "nondeterministic_frame", time: [0.2, 0.2] }),
    ]);
  });

  test("a build that differs between page loads fails with a single sample", async () => {
    // The server sees a different `alternating.js` on each page load (test/alternate.mjs):
    // only the two independent builds can tell.
    const dir = await project({
      "vendor/alternating.js": "export const left = 100;\n",
      "scene.html": box,
      "scene.js": `import { left } from "./vendor/alternating.js";
export default {
  duration: 1,
  build({ root }) { root.querySelector(".box").style.left = \`\${left}px\`; },
};`,
    });

    const result = await reelWith(
      { nodeArgs: ["--import", fileURLToPath(new URL("alternate.mjs", import.meta.url))] },
      "check",
      dir,
      "--at",
      "0.2",
      "--workers",
      "2",
      "--json",
    ).then((run) => JSON.parse(run.stdout) as { findings: { code: string }[] });

    expect(result.findings).toEqual([
      expect.objectContaining({ code: "nondeterministic_frame", time: [0.2, 0.2] }),
    ]);
  });

  test("storage starts empty on every page, so a counter in it gives the same result on any worker count", async () => {
    const dir = await project({
      "scene.html": box,
      "scene.js": `export default {
  duration: 2,
  build({ root }) {
    const n = Number(localStorage.getItem("n") ?? 0) + 1;
    localStorage.setItem("n", String(n));
    root.querySelector(".box").style.left = \`\${n * 20}px\`;
  },
};`,
    });

    const one = await reel("check", dir, "--workers", "1", "--json");
    const three = await reel("check", dir, "--workers", "3", "--json");

    expect(JSON.parse(one.stdout)).toEqual(JSON.parse(three.stdout));
    expect(JSON.parse(one.stdout).findings).toEqual([]);
  });

  test("names a module only when its elements alone paint where pixels differ", async () => {
    // The root moves its box on every seek; the child is mounted but paints nothing.
    const dir = await project({
      "scene.html": `${box}<reel-scene src="child"></reel-scene>`,
      "scene.js": `let x = 0;
export default {
  duration: 1,
  build({ root }) {
    const el = root.querySelector(".box");
    return { seek() { x += 10; el.style.transform = \`translateX(\${x}px)\`; } };
  },
};`,
      "child/scene.html": "<div></div>",
      "child/scene.js": "export default { duration: 1, build() {} };",
    });

    const result = await check(dir, "--at", "0.5");

    expect(result.findings).toEqual([
      expect.objectContaining({ code: "nondeterministic_frame", file: "scene.js" }),
    ]);
  });
});

describe("reel check", () => {
  test("a seek that throws is a finding at its sample; the other samples are still checked", async () => {
    const dir = await project({
      "scene.html": box,
      "scene.js": `export default {
  duration: 1,
  build() {
    return { seek(t) { if (Math.abs(t - 0.5) < 1e-9 || Math.abs(t - 0.9) < 1e-9) throw new Error(\`bad \${t}\`); } };
  },
};`,
    });

    const one = await reel("check", dir, "--samples", "1", "--workers", "1", "--json");
    const three = await reel("check", dir, "--samples", "1", "--workers", "3", "--json");

    expect(one.code).toBe(1);
    expect(three.stdout).toBe(one.stdout);
    const result = JSON.parse(one.stdout);
    expect(result.sampled).toEqual([0, 0.5, 0.9]);
    expect(result.findings).toEqual([
      expect.objectContaining({ code: "runtime_error", file: "scene.js", time: [0.5, 0.9] }),
    ]);
  });

  test("--at samples exactly those times, at the frame on screen, and reports lint findings", async () => {
    const result = await check(fixture("lint/layout_property_tween/bad"), "--at", "0.25,0.04");

    expect(result.code).toBe(0);
    expect(result.sampled).toEqual([0, 0.2]);
    expect(new Set(withoutBlankStart(result.findings).map((one) => one.code))).toEqual(
      new Set(["layout_property_tween"]),
    );
  });

  test("reports requests the page made to the network, after lint's finding for the same URL", async () => {
    const result = await check(fixture("network-blocked"), "--samples", "1");

    expect(result.code).toBe(1);
    expect(withoutBlankStart(result.findings)).toEqual([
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
