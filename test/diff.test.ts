import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { parseScript } from "../src/checks/lint/script.ts";
import { clipImports } from "../src/diff/content.ts";
import { editsOf } from "../src/diff/edits.ts";
import type { ClipInfo } from "../src/runtime/index.ts";
import { fixture, linkModules, project, reelIn, solidPng, withWorkers } from "./reel.ts";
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
          rect: { x: 0, y: 0, w: 320, h: 180 },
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

  test("a base without the project is all expected_change; --at picks the frames", async () => {
    const { code, json } = await diff(video, "--base", "HEAD~2", "--at", "25,30");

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
  const clip = (id: string, source: string, parentId: string | null = null): ClipInfo => ({
    id,
    parentId,
    name: id,
    start: 0,
    frames: 10,
    overlap: 0,
    source,
  });

  test("a clip shows its own file and what the names in its element import, nothing else", async () => {
    const dir = await project({
      "src/video.tsx": [
        'import { Clip } from "reel";',
        'import { A } from "./a";',
        'import { B } from "./b";',
        'import { palette } from "./palette";',
        "const W = palette.wide;",
        "export default function V() {",
        "  return <>",
        '    <Clip name="a" frames={W}><A /></Clip>',
        '    <Clip name="b" frames={10}><B /></Clip>',
        "  </>;",
        "}",
      ].join("\n"),
      "src/a.tsx": 'import { Title } from "./title"; export const A = () => <Title />;',
      "src/b.tsx": 'import logo from "./logo.png"; export const B = () => <img src={logo} />;',
      "src/title.tsx": "export const Title = () => <h1>hi</h1>;",
      "src/palette.ts": "export const palette = { wide: 10 };",
      "src/logo.png": "",
      "README.md": "",
    });
    const clips = [
      clip("0", "src/video.tsx:8"),
      clip("1", "src/video.tsx:9"),
      clip("1.0", "src/b.tsx:1", "1"),
    ];
    const edited = async (...changed: string[]) =>
      Object.fromEntries((await editsOf({ work: dir }, changed)).byClip("work", clips));

    expect(await edited("src/title.tsx")).toEqual({ "0": ["src/title.tsx"] });
    expect(await edited("src/palette.ts")).toEqual({ "0": ["src/palette.ts"] });
    // A nested clip takes its parent's edits.
    expect(await edited("src/logo.png")).toEqual({
      "1": ["src/logo.png"],
      "1.0": ["src/logo.png"],
    });
    expect(await edited("src/video.tsx")).toEqual({
      "0": ["src/video.tsx"],
      "1": ["src/video.tsx"],
      "1.0": ["src/video.tsx"],
    });
    expect(await edited("README.md")).toEqual({});
  });

  test("stylesheets, the manifest and files no source names touch every clip", async () => {
    const dir = await project({
      "src/video.tsx":
        'import { Clip } from "reel";\nimport "./a.css";\nexport default () => <Clip name="a" frames={1}><p /></Clip>;',
      "src/a.css": '@font-face { font-family: x; src: url("./x.woff2") }',
      "src/x.woff2": "",
      "public/orphan.png": "",
    });
    for (const file of ["src/a.css", "src/x.woff2", "package.json", "public/orphan.png"]) {
      const edits = await editsOf({ work: dir }, [file]);
      expect(edits.everywhere).toEqual([file]);
    }
  });

  test("a clip that uses a parameter of the function around it cannot be told apart: every change is its", () => {
    const parsed = parseScript(
      "src/chapter.tsx",
      [
        'import { Clip } from "reel";',
        'import { Logo } from "./logo";',
        "export function Chapter({ children }) {",
        "  return <>",
        "    <Clip frames={10}>{children}</Clip>",
        "    <Clip frames={10}><Logo /></Clip>",
        "    {[1, 2].map((n) => <Clip key={n} frames={n}><Logo /></Clip>)}",
        "    <Clip frames={10}>{[1, 2].map((n) => <Logo key={n} />)}</Clip>",
        "  </>;",
        "}",
      ].join("\n"),
    );

    expect(clipImports(parsed, 5)).toBeUndefined();
    expect(clipImports(parsed, 6)).toEqual(["./logo", "reel"]);
    // A clip made per item of a list may differ per item.
    expect(clipImports(parsed, 7)).toBeUndefined();
    // A parameter declared inside the element is the element's own.
    expect(clipImports(parsed, 8)).toEqual(["./logo", "reel"]);
    expect(clipImports(parsed, 1)).toBeUndefined();
  });
});
