import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { ModuleInfo } from "../src/runtime/index.ts";
import { planReview } from "../src/snapshot/review.ts";
import { grid, paginate, type Tile } from "../src/snapshot/sheets.ts";
import { fixture, pixel, probe, reel } from "./reel.ts";

const twoChapters = fixture("two-chapters");
const outro = "chapters/02-outro";

type Snapshot = { stills: { t: number; path: string }[]; sheets: string[] };

async function snapshot(...args: string[]): Promise<{ code: number; json: Snapshot }> {
  const result = await reel("snapshot", ...args, "--json");
  return { code: result.code, json: JSON.parse(result.stdout) };
}

const tempDir = () => mkdtemp(join(tmpdir(), "reel-snapshot-"));

describe("reel snapshot", () => {
  // Root: intro (2 s), then outro (2.5 s: title 1 s + logo 1.5 s) overlapping it by 0.5 s; 10 fps.
  test("--review writes a module sheet, a cut strip and a phone sheet, and --at stills beside them", async () => {
    const out = await tempDir();

    const { code, json } = await snapshot(twoChapters, "--review", "--at", "0,1.75", "-o", out);

    expect(code).toBe(0);
    expect(json).toEqual({
      // 1.75 s is moved to the nearest frame.
      stills: [
        { t: 0, path: join(out, "t0.png") },
        { t: 1.8, path: join(out, "t1.8.png") },
      ],
      // Six module frames, four to a sheet.
      sheets: ["modules-1", "modules-2", "cuts-1", "phone-1"].map((name) =>
        join(out, `review-${name}.png`),
      ),
    });
    // Two 320 px tiles; five; four at 360 px; with 16 px padding and 12 px gaps.
    const widths = await Promise.all(json.sheets.map(async (path) => (await probe(path)).width));
    expect(widths).toEqual([684, 684, 1680, 1508]);
    const still = await readFile(join(out, "t0.png"));
    expect((await probe(join(out, "t0.png"))).width).toBe(320);
    expect(await pixel(still, 100, 150)).toEqual([0x1e, 0x3a, 0x8a]);
  });

  test("--in-parent shows a module where it sits, with time still local to it", async () => {
    const out = await tempDir();

    const alone = await snapshot(join(twoChapters, outro), "--at", "0.2", "-o", out);
    const inParent = await snapshot(
      join(twoChapters, outro),
      "--in-parent",
      "--at=-0.2,0.2",
      "-o",
      out,
    );

    expect(alone.json.stills).toEqual([{ t: 0.2, path: join(out, "t0.2.png") }]);
    expect(inParent.json.stills).toEqual([
      { t: -0.2, path: join(out, "t-0.2-in-parent.png") },
      { t: 0.2, path: join(out, "t0.2-in-parent.png") },
    ]);
    const [before, crossfade, own] = await Promise.all(
      ["t-0.2-in-parent.png", "t0.2-in-parent.png", "t0.2.png"].map(async (name) =>
        pixel(await readFile(join(out, name)), 100, 150),
      ),
    );
    expect(before).toEqual([0x1e, 0x3a, 0x8a]); // the intro, before the outro starts
    expect(own).toEqual([0x14, 0x53, 0x2d]); // the outro alone
    expect(crossfade).not.toEqual(own); // the outro fading in over the intro
    expect(crossfade).not.toEqual(before);
  });

  test("--range spreads stills over the range; the default directory is inside .reel/", async () => {
    const dir = await tempDir();
    await cp(twoChapters, dir, { recursive: true });

    const { code, json } = await snapshot(dir, "--range", "0,1", "--frames", "4");

    expect(code).toBe(0);
    const out = join(dir, ".reel/snapshots");
    expect(json.stills).toEqual(
      [0, 0.3, 0.5, 0.8].map((t) => ({ t, path: join(out, `t${t}.png`) })),
    );
    for (const still of json.stills) expect(existsSync(still.path)).toBe(true);
  });

  test("a new --review removes sheets an earlier run left that this one does not write", async () => {
    const out = await tempDir();
    await writeFile(join(out, "review-cuts-7.png"), "");
    await writeFile(join(out, "notes.png"), "");

    await snapshot(join(twoChapters, "chapters/01-intro"), "--review", "-o", out);

    // A module without cuts gets no cut strip.
    expect(existsSync(join(out, "review-cuts-7.png"))).toBe(false);
    expect(existsSync(join(out, "review-cuts-1.png"))).toBe(false);
    expect(existsSync(join(out, "review-modules-1.png"))).toBe(true);
    expect(existsSync(join(out, "notes.png"))).toBe(true);
  });

  test.each([
    [[], "nothing to capture"],
    [["--at", "4"], "outside the frames"],
    [["--at=-0.1"], "--at must be a number >= 0"],
    [["--review", "--frames", "3"], "--frames needs --range"],
    [["--in-parent", "--at", "0"], "the root module has no parent"],
  ])("%j is exit 2", async (args, message) => {
    const result = await reel("snapshot", twoChapters, ...args, "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toContain(message);
  });
});

const mount = (
  id: string,
  parentId: string | null,
  start: number,
  end: number,
  overlap = 0,
): ModuleInfo => ({
  id,
  parentId,
  path: id.replace(/#\d+$/, ""),
  start,
  end,
  duration: end - start,
  overlap,
});

const twoChapterMounts = [
  mount("", null, 0, 4),
  mount("chapters/01-intro", "", 0, 2),
  mount(outro, "", 1.5, 4, 0.5),
  mount(`${outro}/parts/title`, outro, 1.5, 2.5),
  mount(`${outro}/parts/logo`, outro, 2.5, 4),
];

const frames = (...pairs: [number, string][]) =>
  pairs.map(([frame, module]) => ({ frame, module }));

describe("review frames", () => {
  test("each module just after it starts and at its midpoint, and five frames around every cut", () => {
    const plan = planReview(twoChapterMounts, 10, 40, "");

    const title = `${outro}/parts/title`;
    const logo = `${outro}/parts/logo`;
    // Parents get no frames of their own here: their children cover them.
    expect(plan.modules).toEqual(
      frames(
        [5, "chapters/01-intro"],
        [10, "chapters/01-intro"],
        [17, title],
        [20, title],
        [28, logo],
        [32, logo],
      ),
    );
    expect(plan.cuts).toEqual([
      {
        frame: 15,
        ends: [],
        starts: [outro, title],
        frames: frames(
          [13, "chapters/01-intro"],
          [14, "chapters/01-intro"],
          [15, title],
          [16, title],
          [17, title],
        ),
      },
      {
        frame: 20,
        ends: ["chapters/01-intro"],
        starts: [],
        frames: frames([18, title], [19, title], [20, title], [21, title], [22, title]),
      },
      {
        frame: 25,
        ends: [title],
        starts: [logo],
        frames: frames([23, title], [24, title], [25, logo], [26, logo], [27, logo]),
      },
    ]);
  });

  test("--in-parent reviews the module's subtree and counts its own start as a cut", () => {
    const plan = planReview(twoChapterMounts, 10, 40, outro);

    expect(plan.modules.map((entry) => entry.frame)).toEqual([17, 20, 28, 32]);
    expect(plan.cuts.map((cut) => cut.frame)).toEqual([15, 20, 25]);
  });

  test("a module mounted twice is labelled by its path and reviewed at both mounts", () => {
    const plan = planReview(
      [mount("", null, 0, 2), mount("a", "", 0, 1), mount("a#2", "", 1, 2)],
      10,
      20,
      "",
    );

    expect(plan.modules).toEqual(frames([2, "a"], [5, "a"], [12, "a"], [15, "a"]));
    expect(plan.cuts).toEqual([
      { frame: 10, ends: ["a"], starts: ["a"], frames: expect.any(Array) },
    ]);
  });

  test("forty chapters split into several sheets of full-size tiles", () => {
    const chapters = Array.from({ length: 40 }, (_, i) => mount(`c${i}`, "", i * 3, i * 3 + 3));
    const plan = planReview([mount("", null, 0, 120), ...chapters], 30, 3600, "");
    const tile = (entry: { frame: number }): Tile => ({
      image: Buffer.alloc(0),
      label: String(entry.frame),
    });
    const size = { width: 1920, height: 1080 };

    const modules = paginate("modules", "m", size, grid("modules", plan.modules.map(tile)));
    const cuts = paginate(
      "cuts",
      "c",
      size,
      plan.cuts.map((cut) => ({ tiles: cut.frames.map(tile) })),
    );
    const phone = paginate("phone", "p", size, grid("phone", plan.modules.map(tile)));

    expect(plan.modules).toHaveLength(80);
    expect(plan.cuts).toHaveLength(39);
    expect([modules.length, cuts.length, phone.length]).toEqual([20, 10, 5]);
    expect(modules[0]!.tile).toEqual({ width: 800, height: 450 });
    expect(cuts[0]!.tile).toEqual({ width: 320, height: 180 });
    expect(phone[0]!.tile).toEqual({ width: 360, height: 203 });
    expect(modules.at(-1)!.title).toBe("m · sheet 20 of 20");
  });
});
