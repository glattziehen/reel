import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { initProject } from "../src/project/init.ts";
import { check, checkFiles, expectedLines } from "./check.ts";
import { gif } from "./media.ts";
import { fixtureProject, linkModules, project, reelIn, solidPng, withWorkers } from "./reel.ts";
import { tempDir } from "./temp.ts";

describe.concurrent("reel check: what the page and the compiler report", () => {
  test("a clean project yields nothing, in one line of text", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "check", ...withWorkers([]));

    expect(run.code).toBe(0);
    expect(run.stdout).toMatch(/^no findings · \d+ frames sampled\n$/);
  });

  // Three checks of a 1920×1080 video at once, beside the file's other
  // checks: on a 4-vCPU CI runner it ran past the suite's 60 s.
  test(
    "the reel init scaffold passes, types included, whole and scene by scene",
    { timeout: 180_000 },
    async () => {
      const root = await tempDir();
      await initProject(root);
      await linkModules(root);

      // Each scene shows the other's text at its edge, during the fade: a
      // line there may show on beyond the scene, so it is not judged.
      const runs = await Promise.all(
        [[], ["--scene", "intro"], ["--scene", "end"]].map((args) =>
          reelIn(root, "check", ...withWorkers(["--json", ...args])),
        ),
      );

      for (const run of runs) {
        expect(JSON.parse(run.stdout).findings).toEqual([]);
        expect(run.code).toBe(0);
      }
    },
  );

  test("type_error names the line TypeScript reports, beside a video that renders", async () => {
    const result = await check("type-error");

    expect(result.findings).toEqual([
      expect.objectContaining({
        code: "type_error",
        severity: "error",
        file: "src/video.tsx",
        line: 7,
        message: "Type 'number' is not assignable to type 'string'. (TS2322)",
      }),
    ]);
    expect(result.sampled.length).toBeGreaterThan(0);
  });

  test("runtime_error over the frames whose render threw, local to --scene", async () => {
    const [video, scene] = await Promise.all([
      check("runtime-error"),
      check("runtime-error", "--scene", "countdown"),
    ]);

    // The clip starts at video frame 10 and throws from its own frame 5.
    expect(video.findings.filter((one) => one.code === "runtime_error")).toEqual([
      expect.objectContaining({ frames: [15, 19], message: "the page threw: no frame 5" }),
    ]);
    expect(scene.findings).toEqual([
      expect.objectContaining({ code: "runtime_error", frames: [5, 9] }),
    ]);
    expect(scene.sampled).toEqual([0, 5, 9]);
  });

  test("timeline_invalid stops the sweep; timeline_cut warns and it goes on", async () => {
    const [invalid, cut] = await Promise.all([check("timeline-invalid"), check("timeline-cut")]);

    expect(invalid.code).toBe(1);
    expect(invalid.sampled).toEqual([]);
    expect(invalid.findings).toEqual([
      expect.objectContaining({ code: "timeline_invalid", file: "src/video.tsx", line: 8 }),
    ]);
    expect(cut.code).toBe(0);
    expect(cut.findings).toContainEqual(
      expect.objectContaining({ code: "timeline_cut", file: "src/video.tsx", line: 6 }),
    );
  });

  test("timeline_invalid when useReel() is called outside <Reel>", async () => {
    const root = await project({
      "src/video.tsx": `import { Reel, useReel } from "reel";
export default function Video() {
  const { fps } = useReel();
  return <Reel width={320} height={180} fps={fps} frames={10} />;
}`,
    });
    await linkModules(root);

    const run = await reelIn(root, "check", ...withWorkers(["--json"]));

    expect(run.code).toBe(1);
    expect(JSON.parse(run.stdout).findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        message: expect.stringMatching(/^useReel\(\) was called outside <Reel>/),
      }),
    ]);
  });

  test("mostly_still: motion in every other interval between samples is found in the pairs looked between", async () => {
    // At 24 fps the samples fall every 6 frames, all on x = 0; the dot moves
    // inside every second interval, so half the video moves.
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, useFrame } from "reel";
function Dot() {
  const frame = useFrame();
  const moving = Math.floor(frame / 6) % 2 === 1;
  return <div style={{ position: "absolute", left: 100 + (moving ? (frame % 6) * 20 : 0), top: 80, width: 20, height: 20, background: "#fff" }} />;
}
export default function Video() {
  return (
    <Reel width={320} height={180} fps={24}>
      <Clip frames={96} style={{ background: "#000" }}>
        <Dot />
      </Clip>
    </Reel>
  );
}`,
    });

    expect(result.findings.filter((one) => one.code === "mostly_still")).toEqual([]);
  });

  test("mostly_still: a flash every fifth frame of an otherwise still picture is 60% still", async () => {
    // At 5 fps and 4 samples a second most samples are adjacent frames: those equal pairs are known still.
    const result = await checkFiles(
      {
        "src/video.tsx": `import { Clip, Reel, useFrame } from "reel";
function Flash() {
  const frame = useFrame();
  return <div style={{ position: "absolute", left: 100, top: 80, width: 40, height: 40, background: frame % 5 === 4 ? "#fff" : "#444" }} />;
}
export default function Video() {
  return (
    <Reel width={320} height={180} fps={5}>
      <Clip frames={51} style={{ background: "#000" }}>
        <Flash />
      </Clip>
    </Reel>
  );
}`,
      },
      "--samples",
      "4",
    );

    expect(result.findings.map((one) => one.code)).toEqual(["mostly_still"]);
    expect(result.findings[0]!.message).toMatch(/does not change for (5\d|6\d)% of the video/);
  });

  test("a transition without a length fits short clips, leaving each a whole frame", async () => {
    // fade() is 18 frames at 30 fps. The 2-frame clip fades in over 1 frame
    // and keeps its second whole, so the next clip cuts; so does the 1-frame one.
    const result = await checkFiles(
      {
        "src/video.tsx": `import { Clip, Reel, Montage, fade } from "reel";
const page = { background: "#000" };
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30}>
      <Montage>
        <Clip frames={10} style={page} />
        <Clip frames={2} style={{ background: "#fff" }} enter={fade()} />
        <Clip frames={10} style={page} enter={fade()} />
        <Clip frames={1} style={{ background: "#fff" }} enter={fade()} />
      </Montage>
    </Reel>
  );
}`,
      },
      "--samples",
      "30",
    );

    expect(result.findings.filter((one) => one.code === "timeline_invalid")).toEqual([]);
    // 10 + 2 − 1 + 10 + 1 frames.
    expect(result.sampled.at(-1)).toBe(21);
  });

  test("timeline_invalid when appear() is called in the component that returns <Reel>", async () => {
    const root = await project({
      "src/video.tsx": `import { appear, Clip, Reel } from "reel";
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={10}><p style={appear(0)}>Too early</p></Clip>
    </Reel>
  );
}`,
    });
    await linkModules(root);

    const run = await reelIn(root, "check", ...withWorkers(["--json"]));

    expect(run.code).toBe(1);
    expect(JSON.parse(run.stdout).findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        message: expect.stringMatching(/^appear\(\) was used before <Reel> rendered/),
      }),
    ]);
  });

  test("animated_image, image_external_resource and media_added_late reach reel check", async () => {
    const images = await fixtureProject("image-checks");
    await writeFile(join(images, "public/ok.png"), await solidPng([0, 0, 255]));
    await gif(join(images, "public/spin.gif"), 3);
    await gif(join(images, "public/still.gif"), 1);
    const late = await fixtureProject("media-late");
    const run = async (root: string) =>
      JSON.parse((await reelIn(root, "check", ...withWorkers(["--json"]))).stdout)
        .findings as Finding[];

    const [imageFindings, lateFindings] = await Promise.all([run(images), run(late)]);

    const codes = new Set([...imageFindings, ...lateFindings].map((one) => one.code));
    for (const code of ["animated_image", "image_external_resource", "media_added_late"]) {
      expect(codes).toContain(code);
    }
  });

  test("media findings from the page, and a missing image once though lint and the page both see it", async () => {
    const result = await check("images-broken");

    expect(result.findings.map((one) => [one.code, one.line])).toEqual(
      expect.arrayContaining([
        ["missing_file", 7],
        ["missing_file", 9],
        ["media_unreadable", 8],
      ]),
    );
    expect(result.findings.filter((one) => one.line === 7)).toHaveLength(1);
  });

  test("a missing image in a stylesheet once, at lint's line; one in a sheet lint does not read, from the page", async () => {
    // The page names the importing stylesheet, without a line, for all three.
    // An unused sheet that breaks on the same URL does not stand in for it.
    const result = await check("missing-css-image");

    const [card, first] = await expectedLines("missing-css-image", "src/styles.css");
    const [unused] = await expectedLines("missing-css-image", "src/unused.css");
    const missing = result.findings.filter((one) => one.code === "missing_file");
    expect(missing.map(({ file, line }) => ({ file, line }))).toEqual([
      { file: "src/styles.css", line: card },
      { file: "src/styles.css", line: first },
      { file: "src/unused.css", line: unused },
      { file: "src/styles.css", line: undefined },
    ]);
    expect(missing[3]!.message).toContain("second/missing.png");
  });

  test("network_request_blocked from the page, also when a seek runs into it", async () => {
    const [boot, late] = await Promise.all([check("blocked-fetch"), check("late-blocked")]);

    expect(boot.findings).toContainEqual(
      expect.objectContaining({
        code: "network_request_blocked",
        message:
          "blocked a request to https://example.com/data.json; renders may only load files from the project",
      }),
    );
    const blocked = late.findings.filter((one) => one.code === "network_request_blocked");
    expect(blocked.map((one) => [one.message.match(/example\.com\/\S+;/)![0], one.frames])).toEqual(
      [
        ["example.com/boot.png;", undefined],
        ["example.com/late.json;", [5, 9]],
      ],
    );
  });
});
