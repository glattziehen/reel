import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright";
import { beforeAll, describe, expect, test } from "vitest";
import { cli, fixtureProject, probe, reelIn, withWorkers } from "./reel.ts";

// `two-videos`: src/videos/wide.tsx (320×180, 30 frames) and
// src/videos/tall.tsx (180×320, 20 frames), both showing src/card.tsx.
describe("a project of several videos", () => {
  let root: string;

  beforeAll(async () => {
    root = await fixtureProject("two-videos");
  });

  test("reel check without --video checks every video, each into its own findings file", async () => {
    const run = await reelIn(root, "check", ...withWorkers(["--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const { videos } = JSON.parse(run.stdout) as {
      videos: { video: string; findings: unknown[]; sampled: number[] }[];
    };
    expect(videos.map((one) => [one.video, one.findings, one.sampled.at(-1)])).toEqual([
      ["tall", [], 19],
      ["wide", [], 29],
    ]);
    for (const name of ["tall", "wide"]) {
      const written = JSON.parse(await readFile(join(root, `.reel/findings-${name}.json`), "utf8"));
      expect(written.sampled.at(-1)).toBe(name === "tall" ? 19 : 29);
    }
    expect(existsSync(join(root, ".reel/findings.json"))).toBe(false);
  });

  test("--video checks one, with the output of a single video", async () => {
    const run = await reelIn(root, "check", "--video", "wide", ...withWorkers(["--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({ findings: [], sampled: expect.any(Array) });
  });

  test("a command that looks at frames needs --video, and names the videos", async () => {
    for (const args of [["frames"], ["inspect", "--at", "0"], ["diff"]]) {
      const run = await reelIn(root, ...args, "--json");
      expect(run.code, args.join(" ")).toBe(2);
      expect(JSON.parse(run.stdout)).toEqual({
        error: "this project has 2 videos; name one with --video <name>: tall, wide",
      });
    }
    const named = await reelIn(root, "check", "--video", "square");
    expect(named.code).toBe(2);
    expect(named.stderr).toContain('no video named "square"; this project has tall, wide');
    // Frames and clips belong to one video.
    const scoped = await reelIn(root, "check", "--at", "0");
    expect(scoped.code).toBe(2);
    expect(scoped.stderr).toContain("add --video <name>");
  });

  test("frames and inspect see the named video at its own size", async () => {
    const frames = await reelIn(root, "frames", "--video", "tall", "--at", "5", "--json");

    expect(frames.code, frames.stdout + frames.stderr).toBe(0);
    expect(JSON.parse(frames.stdout).sheets).toEqual([join(root, ".reel/frames-tall/frame-5.png")]);
    const inspect = await reelIn(root, "inspect", "--video", "tall", "--at", "5", "--json");
    const dump = JSON.parse(inspect.stdout) as {
      elements: { source: string; rect: { w: number; h: number } }[];
    };
    // The shared component draws it, filling the tall canvas.
    expect(dump.elements[0]).toMatchObject({ source: "src/card.tsx:9", rect: { w: 180, h: 320 } });
  });

  test("reel render without --video renders each video to its own file", async () => {
    const run = await reelIn(root, "render", "--draft", ...withWorkers(["--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const { videos } = JSON.parse(run.stdout) as { videos: { video: string; path: string }[] };
    expect(videos.map((one) => [one.video, one.path])).toEqual([
      ["tall", join(root, "render-tall.mp4")],
      ["wide", join(root, "render-wide.mp4")],
    ]);
    expect(await probe(join(root, "render-tall.mp4"))).toMatchObject({ frames: 20, width: 90 });
    expect(await probe(join(root, "render-wide.mp4"))).toMatchObject({ frames: 30, width: 160 });
    // One file name cannot hold two videos.
    const named = await reelIn(root, "render", "-o", "out.mp4");
    expect(named.code).toBe(2);
  });

  test("a video that does not mount is a finding of that video alone", async () => {
    const broken = await fixtureProject("two-videos");
    await writeFile(join(broken, "src/videos/wide.tsx"), "export const notDefault = 1;\n");

    const run = await reelIn(broken, "render", "--draft", ...withWorkers(["--json"]));

    expect(run.code).toBe(1);
    const { videos } = JSON.parse(run.stdout) as {
      videos: { video: string; path?: string; findings: { message: string }[] }[];
    };
    expect(videos[0]!.path).toBe(join(broken, "render-tall.mp4"));
    expect(videos[1]!.findings.map((one) => one.message)).toEqual([
      "src/videos/wide.tsx has no default export",
    ]);
  });

  test("src/video.tsx beside src/videos/ is the video named video", async () => {
    const both = await fixtureProject("two-videos");
    const wide = await readFile(join(both, "src/videos/wide.tsx"), "utf8");
    await writeFile(join(both, "src/video.tsx"), wide.replace("../card", "./card"));

    const run = await reelIn(both, "check", "--video", "video", ...withWorkers([]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    // The video of src/video.tsx keeps the paths of a single-video project.
    expect(existsSync(join(both, ".reel/findings.json"))).toBe(true);
    // The name is src/video.tsx's alone, so one name is always one file.
    await rename(join(both, "src/videos/wide.tsx"), join(both, "src/videos/video.tsx"));
    const clash = await reelIn(both, "check");
    expect(clash.code).toBe(2);
    expect(clash.stderr).toContain('src/videos/video.tsx: "video" names src/video.tsx');
  });

  test("reel audio settles --video before it analyses the file", async () => {
    // The file does not exist: the choice of video fails first.
    const run = await reelIn(root, "audio", "missing.wav");
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("this project has 2 videos");
  });

  test("a file name that cannot be a video's name is refused", async () => {
    const odd = await fixtureProject("two-videos");
    await writeFile(join(odd, "src/videos/my video.tsx"), "");

    const run = await reelIn(odd, "check");

    expect(run.code).toBe(2);
    expect(run.stderr).toContain("src/videos/my video.tsx: a video's name is up to 64 letters");
    // Longer would not fit the findings file's name on every file system.
    await writeFile(join(odd, "src/videos/my video.tsx"), "");
    await rename(
      join(odd, "src/videos/my video.tsx"),
      join(odd, `src/videos/${"a".repeat(65)}.tsx`),
    );
    expect((await reelIn(odd, "check")).code).toBe(2);
  });

  test("the viewer switches between the videos, each with its own findings", async () => {
    const child = spawn(process.execPath, [cli, "preview", "--json", "--video", "tall"], {
      cwd: root,
      stdio: ["ignore", "pipe", "inherit"],
    });
    const browser = await chromium.launch();
    try {
      const line = await new Promise<string>((done) =>
        createInterface({ input: child.stdout! }).once("line", done),
      );
      const url = (JSON.parse(line) as { viewer: string }).viewer;
      expect(url).toMatch(/\/__reel\/viewer\/\?video=tall$/);
      const page = await browser.newPage();
      await page.goto(url);
      const size = async () => {
        await page.waitForFunction(() => document.querySelector(".time")?.textContent !== "");
        const frame = page.frames().find((one) => one !== page.mainFrame())!;
        await frame.waitForFunction(() => window.__reel !== undefined);
        return frame.evaluate(() => [window.__reel!.width, window.__reel!.height]);
      };
      expect(await size()).toEqual([180, 320]);
      const picker = page.locator(".video-picker");
      expect(await picker.locator("option").allTextContents()).toEqual(["tall", "wide"]);
      // The tall video's check has a finding, the wide one's has none.
      await writeFile(
        join(root, ".reel/findings-tall.json"),
        JSON.stringify({ findings: [{ code: "runtime_error", severity: "error", message: "x" }] }),
      );
      await page.locator(".findings-tab").click();
      await page.locator(".finding").first().waitFor();
      // A comment on the tall video is its own: its file, its list, `reel comments --video tall`.
      const posted = await page.evaluate(async () => {
        const response = await fetch("/__reel/comments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            change: { op: "add", comment: { frame: 3, targets: [], note: "Bigger title" } },
            name: "tall",
            video: { width: 180, height: 320, fps: 10, name: "tall" },
            project: document.querySelector<HTMLMetaElement>('meta[name="reel-project"]')!.content,
          }),
        });
        return response.status;
      });
      expect(posted).toBe(200);
      const tab = page.locator(".comments-tab");
      await expect.poll(() => tab.textContent()).toBe("Comments 1");
      expect(existsSync(join(root, ".reel/comments-tall.json"))).toBe(true);
      const listed = await reelIn(root, "comments", "--video", "tall");
      expect(listed.stdout).toContain("1 comment open on the video tall (--video tall)");
      expect(listed.stdout).toContain("Bigger title");
      expect((await reelIn(root, "comments")).code).toBe(2);
      // A compile error in the tall video's own file shows over it.
      const tall = join(root, "src/videos/tall.tsx");
      const source = await readFile(tall, "utf8");
      await writeFile(tall, `${source}\nexport const broken = <div>;\n`);
      const card = page.locator(".stage-error");
      await card.waitFor({ state: "visible" });
      await picker.selectOption("wide");
      await page.waitForURL(/video=wide/);
      expect(await size()).toEqual([320, 180]);
      // Neither the other video's findings, comments nor compile error.
      expect(await page.locator(".finding").count()).toBe(0);
      await expect.poll(() => tab.textContent()).toBe("Comments 0");
      expect(await card.isVisible()).toBe(false);
      await writeFile(tall, source);
      // A video added while the preview runs mounts: its entry is not the "no video" one kept from before.
      const entry = () =>
        fetch(new URL("/__reel/entry/extra.js", url)).then((response) => response.text());
      expect(await entry()).toContain("the project has no video named extra");
      await writeFile(
        join(root, "src/videos/extra.tsx"),
        await readFile(join(root, "src/videos/wide.tsx"), "utf8"),
      );
      await expect.poll(entry, { timeout: 10_000 }).toContain('import("/src/videos/extra.tsx")');
    } finally {
      await browser.close();
      child.kill("SIGTERM");
    }
  });
});
