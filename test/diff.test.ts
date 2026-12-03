import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { parseScript } from "../src/checks/lint/script.ts";
import { clipRefs } from "../src/diff/content.ts";
import { editsOf } from "../src/diff/edits.ts";
import { VIDEO_FILE } from "../src/project/config.ts";
import type { ClipInfo } from "../src/runtime/index.ts";
import { fixture, linkModules, reelIn, solidPng, withWorkers } from "./reel.ts";
import { tempDir } from "./temp.ts";

const run = promisify(execFile);

type Diff = { findings: Finding[]; images: { finding: number; frame: number; path: string }[] };

async function diff(cwd: string, ...args: string[]): Promise<{ code: number; json: Diff }> {
  const result = await reelIn(cwd, "diff", ...withWorkers(args), "--json");
  return { code: result.code, json: JSON.parse(result.stdout) as Diff };
}

/** Runs git in `cwd` with a fixed identity, so commits need no user config. */
async function git(cwd: string, ...args: string[]): Promise<string> {
  const identity = {
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@t",
  };
  const { stdout } = await run("git", args, { cwd, env: { ...process.env, ...identity } });
  return stdout;
}

async function edit(path: string, from: string, to: string): Promise<void> {
  const text = await readFile(path, "utf8");
  expect(text).toContain(from);
  await writeFile(path, text.replace(from, to));
}

describe("reel diff", () => {
  // A repository holding the project in video/, a subdirectory, as in a
  // repository that also holds other things. Clips of 20 frames at 10 fps:
  // intro [0, 20), middle [20, 40), photo [40, 60). The first commit has
  // only the README; the second an intro that throws; the third fixes it
  // and is HEAD.
  let repo: string;
  let video: string;
  const intro = () => join(video, "src/scenes/intro.tsx");
  const middle = () => join(video, "src/scenes/middle.tsx");

  beforeAll(async () => {
    repo = await tempDir("diff");
    video = join(repo, "video");
    await writeFile(join(repo, "README.md"), "not part of the video\n");
    await git(repo, "init", "-q");
    await git(repo, "add", ".");
    await git(repo, "commit", "-qm", "readme");
    await cp(fixture("diff"), video, { recursive: true });
    await linkModules(video);
    await writeFile(join(video, ".gitignore"), "node_modules/\n.reel/\nbig/\n");
    await mkdir(join(video, "public/big"), { recursive: true });
    await writeFile(join(video, "public/big/backdrop.png"), await solidPng([250, 204, 21]));
    const good = await readFile(intro(), "utf8");
    await edit(
      intro(),
      "export function Intro() {",
      'export function Intro() {\n  throw new Error("broken");',
    );
    await git(repo, "add", ".");
    await git(repo, "commit", "-qm", "broken intro");
    await writeFile(intro(), good);
    await git(repo, "commit", "-qam", "working intro");
  });

  const restore = async () => {
    await git(repo, "checkout", "-q", "--", ".");
    await git(repo, "clean", "-fdq");
  };

  test("reports nothing right after a commit, in concurrent cold runs, and leaves git alone", async () => {
    const [one, two] = await Promise.all([diff(video), diff(video)]);
    const again = await diff(video);

    for (const result of [one, two, again]) {
      expect(result).toEqual({ code: 0, json: { findings: [], images: [] } });
    }
    // The ignored image was borrowed from the working tree, so the base shows it too.
    expect(await git(repo, "status", "--porcelain")).toBe("");
    expect((await git(repo, "worktree", "list")).trim().split("\n")).toHaveLength(1);
  });

  test("editing one scene yields only expected_change in its clip, with a before/after image", async () => {
    try {
      await edit(middle(), "#14532d", "#7f1d1d");

      const { code, json } = await diff(video);

      expect(code).toBe(0);
      expect(json.findings).toEqual([
        {
          code: "expected_change",
          severity: "info",
          clip: "middle",
          file: "src/scenes/middle.tsx",
          line: 5,
          frames: [20, 39],
          // The bar outside every clip covers the bottom row of cells.
          rect: { x: 0, y: 0, w: 320, h: 176 },
          message: expect.stringContaining("edited files predict: src/scenes/middle.tsx"),
        },
      ]);
      expect(json.images).toEqual([
        { finding: 0, frame: 20, path: join(video, ".reel/diff/diff-1.png") },
      ]);
      expect(existsSync(json.images[0]!.path)).toBe(true);
    } finally {
      await restore();
    }
  });

  test("an edit that leaks into another clip is unexpected_change there, at the element", async () => {
    try {
      // The intro changes a colour every scene shares, at import time.
      await edit(
        intro(),
        'import { theme } from "../theme";',
        'import { theme } from "../theme";\ntheme.accent = "#22d3ee";',
      );

      const { code, json } = await diff(video);

      expect(code).toBe(0);
      expect(json.findings).toEqual([
        {
          code: "unexpected_change",
          severity: "warning",
          clip: "middle",
          file: "src/scenes/middle.tsx",
          line: 6,
          frames: [20, 39],
          rect: { x: 16, y: 16, w: 40, h: 40 },
          message: expect.stringContaining('nothing it shows changed; edited: "intro"'),
          fix: expect.any(String),
        },
      ]);
    } finally {
      await restore();
    }
  });

  test("a file a clip's element names, and an element outside every clip, are expected changes", async () => {
    try {
      await edit(join(video, "public/logo.svg"), "#38bdf8", "#f97316");
      const logo = await diff(video);
      await restore();
      // Paint the edit removed is the edit's, though the background shows there now.
      await edit(
        join(video, "src/bar.tsx"),
        "  return (\n    <div",
        "  return null;\n  return (\n    <div",
      );
      const bar = await diff(video);

      expect(logo.json.findings.map(({ code, clip }) => ({ code, clip }))).toEqual([
        { code: "expected_change", clip: "photo" },
      ]);
      expect(bar.json.findings.map(({ code, clip, rect }) => ({ code, clip, rect }))).toEqual([
        { code: "expected_change", clip: undefined, rect: { x: 0, y: 176, w: 320, h: 4 } },
      ]);
    } finally {
      await restore();
    }
  });

  test("a shorter video reports the frames that are gone", async () => {
    try {
      await edit(
        join(video, "src/video.tsx"),
        'name="photo" frames={20}',
        'name="photo" frames={10}',
      );

      const { json } = await diff(video);

      expect(json.findings.map(({ code, frames }) => ({ code, frames }))).toEqual([
        { code: "expected_change", frames: [50, 59] },
      ]);
    } finally {
      await restore();
    }
  });

  test("a longer clip changes only its new end: later clips are compared at their own frames", async () => {
    try {
      await edit(
        join(video, "src/video.tsx"),
        'name="intro" frames={20}',
        'name="intro" frames={30}',
      );

      const { json } = await diff(video);

      expect(json.findings.map(({ code, clip, frames }) => ({ code, clip, frames }))).toEqual([
        { code: "expected_change", clip: "intro", frames: [20, 29] },
      ]);
    } finally {
      await restore();
    }
  });

  test("two diffs at once leave one whole set of images, and old base exports are pruned", async () => {
    // Exports of other trees, used one to four hours ago: d most recently.
    const rev = join(video, ".reel/cache/rev");
    const stale = ["a", "b", "c", "d"];
    for (const [i, name] of stale.entries()) {
      await mkdir(join(rev, name, "tree"), { recursive: true });
      await writeFile(join(rev, name, "used"), "");
      const used = new Date(Date.now() - (4 - i) * 3_600_000);
      await utimes(join(rev, name, "used"), used, used);
    }
    try {
      await edit(middle(), "#14532d", "#7f1d1d");

      const [one, two] = await Promise.all([diff(video), diff(video)]);

      for (const { json } of [one, two]) {
        expect(json.images.map((image) => image.path)).toEqual([
          join(video, ".reel/diff/diff-1.png"),
        ]);
      }
      expect(await readdir(join(video, ".reel/diff"))).toEqual(["diff-1.png"]);
      // The tree in use and the two most recently used others stay.
      const kept = (await readdir(rev)).filter((name) => stale.includes(name));
      expect(kept.sort()).toEqual(["c", "d"]);
      expect(await readdir(rev)).toHaveLength(3);
    } finally {
      await restore();
    }
  });

  test("a base without the project is all expected_change; --at picks the frames, negative ones from the end", async () => {
    const { code, json } = await diff(video, "--base", "HEAD~2", "--at", "25,-30");

    expect(code).toBe(0);
    expect(
      json.findings.map(({ code, clip, frames, message }) => ({ code, clip, frames, message })),
    ).toEqual([
      {
        code: "expected_change",
        clip: "middle",
        frames: [25, 30],
        message: expect.stringContaining("(the project does not exist at"),
      },
      {
        code: "expected_change",
        clip: undefined,
        frames: [25, 30],
        message: expect.stringContaining("the video differs"),
      },
    ]);
  });

  test("a base that does not render with this reel stops with exit 2, naming the problem", async () => {
    const result = await reelIn(video, "diff", "--base", "HEAD~1", "--workers", "2", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toMatch(/does not render with this reel: .*broken/);
  });

  test("a revision that names no commit is exit 2", async () => {
    const result = await reelIn(video, "diff", "--base", "nope", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({ error: "--base nope names no commit" });
  });

  test("outside a git repository it is diff_needs_git", async () => {
    const dir = await tempDir("nogit");
    await cp(fixture("diff"), dir, { recursive: true });
    await linkModules(dir);

    const { code, json } = await diff(dir);

    expect(code).toBe(1);
    expect(json.findings.map((one) => one.code)).toEqual(["diff_needs_git"]);
  });

  test("a base that shows an error stops with exit 2 and caches nothing", async () => {
    const dir = await tempDir("broken");
    await cp(fixture("diff"), dir, { recursive: true });
    await linkModules(dir);
    await writeFile(join(dir, ".gitignore"), "node_modules/\n.reel/\n");
    // The committed photo names an image that is not there; the working tree fixes it.
    await git(dir, "init", "-q");
    await git(dir, "add", ".");
    await git(dir, "commit", "-qm", "missing image");
    await mkdir(join(dir, "public/big"), { recursive: true });
    await writeFile(join(dir, "public/big/backdrop.png"), await solidPng([250, 204, 21]));

    const result = await reelIn(dir, "diff", "--workers", "2", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toMatch(/does not render with this reel: .*backdrop/);
    await rm(dir, { recursive: true, force: true });
  });

  test("a Git LFS pointer in the base stops with exit 2, naming the file", async () => {
    const dir = await tempDir("lfs");
    await cp(fixture("diff"), dir, { recursive: true });
    await linkModules(dir);
    await writeFile(join(dir, ".gitignore"), "node_modules/\n.reel/\n");
    await mkdir(join(dir, "public/big"), { recursive: true });
    await writeFile(
      join(dir, "public/big/backdrop.png"),
      "version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 1\n",
    );
    await git(dir, "init", "-q");
    await git(dir, "add", ".");
    await git(dir, "commit", "-qm", "pointer");

    const result = await reelIn(dir, "diff", "--workers", "2", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toMatch(/backdrop\.png is a Git LFS pointer/);
    await rm(dir, { recursive: true, force: true });
  });
});

describe("editsOf", () => {
  // Clips of the diff-edits fixture, as the page reports them.
  const clip = (id: string, name: string, source: string, parentId: string | null = null) =>
    ({ id, parentId, name, start: 0, frames: 10, overlap: 0, source }) satisfies ClipInfo;
  const clips = [
    clip("0", "a", "src/video.tsx:16"),
    clip("1", "b", "src/video.tsx:19"),
    clip("1.0", "inner", "src/b.tsx:4", "1"),
    clip("2", "c", "src/video.tsx:22"),
    clip("3", "scene", "src/scene.tsx:4"),
    clip("4", "badge", "src/video.tsx:27"),
    clip("5", "d", "src/video.tsx:31"),
  ];
  const edited = async (...changed: string[]) =>
    Object.fromEntries(
      [
        ...(await editsOf({ work: fixture("diff-edits") }, changed, VIDEO_FILE)).byClip(
          "work",
          clips,
        ),
      ].map(([id, files]) => [clips.find((one) => one.id === id)!.name, files]),
    );

  test("a clip shows its own file and what the names and strings in its element reach", async () => {
    // "scene" is rendered by a component, which its caller may wrap: every change is its.
    // "d" names it as `<scenes.Title />`.
    expect(await edited("src/title.tsx")).toEqual({
      a: ["src/title.tsx"],
      scene: ["src/title.tsx"],
      d: ["src/title.tsx"],
    });
    // The condition that shows "badge" is part of what it shows.
    expect(await edited("src/flags.ts")).toEqual({
      scene: ["src/flags.ts"],
      badge: ["src/flags.ts"],
    });
    expect(await edited("src/palette.ts")).toEqual({
      a: ["src/palette.ts"],
      scene: ["src/palette.ts"],
    });
    // A nested clip takes its parent's edits.
    expect(await edited("src/logo.png")).toEqual({
      b: ["src/logo.png"],
      inner: ["src/logo.png"],
      scene: ["src/logo.png"],
    });
    expect(await edited("public/logo.svg")).toEqual({
      c: ["public/logo.svg"],
      scene: ["public/logo.svg"],
    });
    expect(Object.keys(await edited("src/video.tsx"))).toEqual([
      "a",
      "b",
      "inner",
      "c",
      "scene",
      "badge",
      "d",
    ]);
  });

  test("stylesheets, the manifest and files no source names touch every clip", async () => {
    for (const file of ["src/styles.css", "src/x.woff2", "package.json", "public/orphan.png"]) {
      const edits = await editsOf({ work: fixture("diff-edits") }, [file], VIDEO_FILE);
      expect(edits.everywhere).toEqual([file]);
    }
    // Another video's file, even one deleted since the base, never shows in this video,
    // not even in a clip whose source cannot tell what it shows.
    const sibling = await editsOf(
      { work: fixture("diff-edits") },
      ["src/videos/tall.tsx"],
      VIDEO_FILE,
    );
    expect(sibling.everywhere).toEqual([]);
    expect([...sibling.byClip("work", clips)]).toEqual([]);
    expect(
      (await editsOf({ work: fixture("diff-edits") }, ["README.md"], VIDEO_FILE)).everywhere,
    ).toEqual([]);
  });

  test("a clip that uses a parameter of a function around it cannot be told apart", async () => {
    const file = "src/chapter.tsx";
    const text = await readFile(join(fixture("diff-edits"), file), "utf8");
    const refs = (line: number) => clipRefs(parseScript(file, text), line)?.imports;

    expect(refs(6)).toBeUndefined();
    expect(refs(7)).toEqual(["./title", "reel"]);
    // A clip made per item of a list may differ per item.
    expect(refs(11)).toBeUndefined();
    // A parameter declared inside the element is the element's own.
    expect(refs(15)).toEqual(["./title", "reel"]);
    expect(refs(1)).toBeUndefined();
    // A clip kept in a variable is rendered elsewhere.
    expect(refs(27)).toBeUndefined();
  });
});
