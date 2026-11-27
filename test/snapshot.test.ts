import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { ModuleInfo } from "../src/runtime/index.ts";
import { planReview } from "../src/snapshot/review.ts";
import {
  layout,
  paginate,
  SHEET_BUDGET,
  sheetSize,
  type SheetKind,
  type Tile,
} from "../src/snapshot/sheets.ts";
import { fixture, pixel, probe, project, reel, withWorkers } from "./reel.ts";
import { tempDir } from "./temp.ts";

const twoChapters = fixture("two-chapters");
const outro = "chapters/02-outro";
const intro = "chapters/01-intro";

type Snapshot = {
  stills: { t: number; path: string }[];
  sheets: string[];
  findings: { code: string }[];
};

async function snapshot(...args: string[]): Promise<{ code: number; json: Snapshot }> {
  const result = await reel("snapshot", ...withWorkers(args), "--json");
  return { code: result.code, json: JSON.parse(result.stdout) };
}

/** The size `sheetSize` gives a sheet of `tiles` tiles, or of `rows` cut rows. */
function expectedSize(kind: SheetKind, count: number) {
  const { tile, columns } = layout(kind, 320, 180);
  return kind === "cuts"
    ? sheetSize(kind, tile, columns, count)
    : sheetSize(kind, tile, Math.min(columns, count), Math.ceil(count / columns));
}

describe("reel snapshot", () => {
  // Root: intro (2 s), then outro (2.5 s: title 1 s + logo 1.5 s) overlapping it by 0.5 s; 10 fps.
  test("--review writes a module sheet, a cut strip and a phone sheet, and --at stills beside them", async () => {
    const out = await tempDir();

    const { code, json } = await snapshot(twoChapters, "--review", "--at", "0,1.75", "-o", out);

    expect(code).toBe(0);
    expect(json).toEqual({
      // 1.75 s is moved to the nearest frame; names carry the module and frame.
      stills: [
        { t: 0, path: join(out, "still-.-f0.png") },
        { t: 1.8, path: join(out, "still-.-f18.png") },
      ],
      sheets: ["modules", "cuts", "phone"].map((kind) => join(out, `review-.-${kind}-1.png`)),
      findings: [],
    });
    // Nine module frames and three cuts; each sheet exactly its computed size.
    const sizes = await Promise.all(json.sheets.map((path) => probe(path)));
    expect(sizes.map(({ width, height }) => ({ width, height }))).toEqual([
      expectedSize("modules", 9),
      expectedSize("cuts", 3),
      expectedSize("phone", 9),
    ]);
    const still = await readFile(join(out, "still-.-f0.png"));
    expect((await probe(join(out, "still-.-f0.png"))).width).toBe(320);
    expect(await pixel(still, 100, 150)).toEqual([0x1e, 0x3a, 0x8a]);
    expect((await readdir(out)).filter((name) => name.startsWith("."))).toEqual([]);
  });

  test("concurrent runs into one directory, alone and --in-parent, never share a file", async () => {
    const out = await tempDir();

    const [alone, inParent, other] = await Promise.all([
      snapshot(join(twoChapters, outro), "--at", "0.2", "-o", out),
      snapshot(join(twoChapters, outro), "--in-parent", "--at=-0.2,0.2", "-o", out),
      snapshot(join(twoChapters, intro), "--at", "0.2", "-o", out),
    ]);

    const tag = encodeURIComponent(outro);
    expect(alone.json.stills).toEqual([{ t: 0.2, path: join(out, `still-${tag}-f2.png`) }]);
    expect(inParent.json.stills).toEqual([
      { t: -0.2, path: join(out, `still-${tag}-f-2-in-parent.png`) },
      { t: 0.2, path: join(out, `still-${tag}-f2-in-parent.png`) },
    ]);
    expect(other.json.stills).toEqual([
      { t: 0.2, path: join(out, `still-${encodeURIComponent(intro)}-f2.png`) },
    ]);
    const [before, crossfade, own] = await Promise.all(
      [...inParent.json.stills, ...alone.json.stills].map(async ({ path }) =>
        pixel(await readFile(path), 100, 150),
      ),
    );
    expect(before).toEqual([0x1e, 0x3a, 0x8a]); // the intro, before the outro starts
    expect(own).toEqual([0x14, 0x53, 0x2d]); // the outro alone
    expect(crossfade).not.toEqual(own); // the outro fading in over the intro
    expect(crossfade).not.toEqual(before);
    expect(await readdir(out)).toHaveLength(4);
  });

  test("--range spreads stills over the range, one per frame; the default directory is inside .reel/", async () => {
    const dir = await tempDir();
    await cp(twoChapters, dir, { recursive: true });

    // 0.01 s and 0 s are the same frame at 10 fps: one still.
    const { code, json } = await snapshot(dir, "--at", "0.01", "--range", "0,1", "--frames", "4");

    expect(code).toBe(0);
    const out = join(dir, ".reel/snapshots");
    expect(json.stills).toEqual(
      [0, 3, 5, 8].map((frame) => ({ t: frame / 10, path: join(out, `still-.-f${frame}.png`) })),
    );
    for (const still of json.stills) expect(existsSync(still.path)).toBe(true);
  });

  test("a run that cannot write every file publishes none", async () => {
    const out = await tempDir();
    // A directory where the second still belongs makes its write fail.
    await mkdir(join(out, "still-.-f5.png"));

    const result = await reel(
      "snapshot",
      twoChapters,
      "--at",
      "0,0.5",
      "-o",
      out,
      "--workers",
      "2",
      "--json",
    );

    expect(result.code).toBe(2);
    expect(await readdir(out)).toEqual(["still-.-f5.png"]);
  });

  test("findings from the page are in the JSON next to the stills", async () => {
    const dir = await project({
      "scene.html": '<img src="http://example.com/a.png">',
      "scene.js": "export default { duration: 1, build() {} };",
    });

    const { code, json } = await snapshot(dir, "--at", "0", "-o", join(dir, "out"));

    expect(code).toBe(1);
    expect(json.stills).toHaveLength(1);
    expect(json.findings.map((finding) => finding.code)).toEqual(["network_request_blocked"]);
  });

  test("a new --review removes this module's sheets an earlier run left, and nothing else", async () => {
    const out = await tempDir();
    const tag = encodeURIComponent(intro);
    for (const name of [`review-${tag}-cuts-7.png`, "review-.-cuts-7.png", "notes.png"]) {
      await writeFile(join(out, name), "");
    }

    await snapshot(join(twoChapters, intro), "--review", "-o", out);

    // A module without cuts gets no cut strip.
    expect((await readdir(out)).sort()).toEqual([
      "notes.png",
      "review-.-cuts-7.png",
      `review-${tag}-modules-1.png`,
      `review-${tag}-phone-1.png`,
    ]);
  });

  test.each([
    [[], "nothing to capture"],
    [["--at", "4"], "outside the frames"],
    [["--at=-0.1"], "--at must be a number >= 0"],
    [["--review", "--frames", "3"], "--frames needs --range"],
    [["--in-parent", "--at", "0"], "the root module has no parent"],
  ])("%j is exit 2", async (args, message) => {
    // A directory of its own: the output directory is made before times are checked.
    const out = await tempDir();
    const result = await reel("snapshot", twoChapters, ...withWorkers(args), "-o", out, "--json");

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
  mount(intro, "", 0, 2),
  mount(outro, "", 1.5, 4, 0.5),
  mount(`${outro}/parts/title`, outro, 1.5, 2.5),
  mount(`${outro}/parts/logo`, outro, 2.5, 4),
];

const frames = (...pairs: [number, ...string[]][]) =>
  pairs.map(([frame, ...modules]) => ({ frame, modules }));

describe("review frames", () => {
  test("each module just after it starts, at its midpoint and just before it ends, and five frames around every cut", () => {
    const plan = planReview(twoChapterMounts, 10, 40, "");

    const title = `${outro}/parts/title`;
    const logo = `${outro}/parts/logo`;
    // Parents get no frames of their own here: their children cover them.
    // Inside the overlap both chapters show, the one sampled first.
    expect(plan.modules).toEqual(
      frames(
        [5, intro],
        [10, intro],
        [14, intro],
        [17, title, intro],
        [20, title],
        [22, title],
        [28, logo],
        [32, logo],
        [36, logo],
      ),
    );
    expect(plan.cuts).toEqual([
      {
        frame: 15,
        ends: [],
        starts: [outro, title],
        frames: frames(
          [13, intro],
          [14, intro],
          [15, intro, title],
          [16, intro, title],
          [17, intro, title],
        ),
      },
      {
        frame: 20,
        ends: [intro],
        starts: [],
        frames: frames(
          [18, intro, title],
          [19, intro, title],
          [20, title],
          [21, title],
          [22, title],
        ),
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

    expect(plan.modules.map((entry) => entry.frame)).toEqual([17, 20, 22, 28, 32, 36]);
    expect(plan.cuts.map((cut) => cut.frame)).toEqual([15, 20, 25]);
  });

  test("a module mounted twice is labelled by its path and reviewed at both mounts", () => {
    const plan = planReview(
      [mount("", null, 0, 2), mount("a", "", 0, 1), mount("a#2", "", 1, 2)],
      10,
      20,
      "",
    );

    expect(plan.modules).toEqual(
      frames([2, "a"], [5, "a"], [7, "a"], [12, "a"], [15, "a"], [17, "a"]),
    );
    expect(plan.cuts).toEqual([
      { frame: 10, ends: ["a"], starts: ["a"], frames: expect.any(Array) },
    ]);
  });

  test("a cut near the video's start keeps only the frames that exist", () => {
    const plan = planReview(
      [mount("", null, 0, 1), mount("a", "", 0, 0.1), mount("b", "", 0.1, 1)],
      10,
      10,
      "",
    );

    expect(plan.cuts[0]!.frames).toEqual(frames([0, "a"], [1, "b"], [2, "b"], [3, "b"]));
  });

  test("forty chapters split into several sheets of full-size tiles", () => {
    const chapters = Array.from({ length: 40 }, (_, i) => mount(`c${i}`, "", i * 3, i * 3 + 3));
    const plan = planReview([mount("", null, 0, 120), ...chapters], 30, 3600, "");
    const tile = (entry: { frame: number }): Tile => ({
      image: Buffer.alloc(0),
      label: String(entry.frame),
    });
    const size = { width: 1920, height: 1080 };
    const tiles = [{ tiles: plan.modules.map(tile) }];

    const modules = paginate("modules", "m", size, tiles);
    const cuts = paginate(
      "cuts",
      "c",
      size,
      plan.cuts.map((cut) => ({ tiles: cut.frames.map(tile) })),
    );
    const phone = paginate("phone", "p", size, tiles);

    expect(plan.modules).toHaveLength(120);
    expect(plan.cuts).toHaveLength(39);
    expect([modules.length, cuts.length, phone.length]).toEqual([30, 13, 8]);
    expect(modules[0]!.tile).toEqual({ width: 800, height: 450 });
    expect(cuts[0]!.tile).toEqual({ width: 320, height: 180 });
    expect(phone[0]!.tile).toEqual({ width: 360, height: 203 });
    expect(modules.at(-1)!.title).toBe("m · sheet 30 of 30");
  });

  test.each([
    [1920, 1080],
    [1080, 1920],
    [1080, 1080],
    [3840, 2160],
    [320, 180],
    [2560, 1080],
  ])("every sheet of a %ix%i video fits the pixel budget", (width, height) => {
    for (const kind of ["modules", "cuts", "phone"] as const) {
      const { tile, columns, rows } = layout(kind, width, height);
      const size = sheetSize(kind, tile, columns, rows);
      expect(size.width * size.height).toBeLessThanOrEqual(SHEET_BUDGET);
    }
  });
});
