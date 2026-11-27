import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { editedModules } from "../src/diff/edits.ts";
import { fixture, project, reel, solidPng, withWorkers } from "./reel.ts";
import { tempDir } from "./temp.ts";

const run = promisify(execFile);

type Diff = { findings: Finding[]; images: { finding: number; t: number; path: string }[] };

async function diff(...args: string[]): Promise<{ code: number; json: Diff }> {
  const result = await reel("diff", ...withWorkers(args), "--json");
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

const codes = (json: Diff) => json.findings.map((finding) => finding.code);

describe("reel diff", () => {
  // A repository holding the project in video/, which is a subdirectory, as
  // in a repository that also holds other things. Chapters of 2 s each at
  // 10 fps: 01-intro [0, 2), 02-middle [2, 4), 03-photo [4, 6). The first
  // commit has an intro that throws; the second fixes it and is HEAD.
  let repo: string;
  let video: string;
  const intro = () => join(video, "chapters/01-intro/scene.js");

  beforeAll(async () => {
    repo = await tempDir("diff");
    video = join(repo, "video");
    await cp(fixture("diff"), video, { recursive: true });
    await writeFile(join(repo, "README.md"), "not part of the video\n");
    await writeFile(join(video, ".gitignore"), ".reel/\nbig/\n");
    await mkdir(join(video, "big"));
    await writeFile(join(video, "big/backdrop.png"), await solidPng([250, 204, 21]));
    const good = await readFile(intro(), "utf8");
    await writeFile(
      intro(),
      good.replace(
        "build({ q, tl }) {",
        'build() { throw new Error("broken"); },\n  _({ q, tl }) {',
      ),
    );
    await git(repo, "init", "-q");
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

    for (const result of [one, two, again])
      expect(result).toEqual({ code: 0, json: { findings: [], images: [] } });
    // The ignored image was borrowed from the working tree, so the base shows it too.
    expect(await git(repo, "status", "--porcelain")).toBe("");
    expect((await git(repo, "worktree", "list")).trim().split("\n")).toHaveLength(1);
  });

  test("editing one chapter yields only expected_change inside it, with a before/after image", async () => {
    try {
      const html = join(video, "chapters/02-middle/scene.html");
      await writeFile(html, (await readFile(html, "utf8")).replace("#14532d", "#7f1d1d"));

      const { code, json } = await diff(video);

      expect(code).toBe(0);
      expect(json.findings).toEqual([
        {
          code: "expected_change",
          severity: "info",
          file: "chapters/02-middle/scene.html",
          selector: ":host",
          time: [2, 3.9],
          rect: { x: 0, y: 0, w: 320, h: 180 },
          message: expect.stringContaining("edited files predict: chapters/02-middle/scene.html"),
        },
      ]);
      expect(json.images).toEqual([
        { finding: 0, t: expect.any(Number), path: join(video, ".reel/snapshots/diff-1.png") },
      ]);
      expect(existsSync(json.images[0]!.path)).toBe(true);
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
      const html = join(video, "chapters/02-middle/scene.html");
      await writeFile(html, (await readFile(html, "utf8")).replace("#14532d", "#7f1d1d"));

      const [one, two] = await Promise.all([diff(video), diff(video)]);

      for (const { json } of [one, two]) {
        expect(json.images.map((image) => image.path)).toEqual([
          join(video, ".reel/snapshots/diff-1.png"),
        ]);
      }
      const snapshots = await readdir(join(video, ".reel/snapshots"));
      expect(
        snapshots.filter((name) => name.startsWith("diff") || name.startsWith(".diff")),
      ).toEqual(["diff-1.png"]);
      // The tree in use and the two most recently used others stay.
      const kept = (await readdir(rev)).filter((name) => stale.includes(name));
      expect(kept.sort()).toEqual(["c", "d"]);
      expect(await readdir(rev)).toHaveLength(3);
    } finally {
      await restore();
    }
  });

  test("a longer chapter changes only its new end: later chapters are compared at their own time", async () => {
    try {
      await writeFile(
        intro(),
        (await readFile(intro(), "utf8")).replace("duration: 2,", "duration: 3,"),
      );

      const { json } = await diff(video);

      expect(json.findings.map(({ code, file, time }) => ({ code, file, time }))).toEqual([
        { code: "expected_change", file: "chapters/01-intro/scene.html", time: [2, 2.9] },
      ]);
    } finally {
      await restore();
    }
  });

  test("an edit that leaks into another chapter is unexpected_change there, naming the element", async () => {
    try {
      await writeFile(intro(), (await readFile(intro(), "utf8")).replace("#f43f5e", "#22d3ee"));

      const { code, json } = await diff(video);

      expect(code).toBe(0);
      expect(json.findings).toEqual([
        {
          code: "unexpected_change",
          severity: "warning",
          file: "chapters/02-middle/scene.html",
          selector: ".dot",
          time: [2, 3.9],
          rect: { x: 16, y: 16, w: 40, h: 40 },
          message: expect.stringContaining("none of its files changed; edited: chapters/01-intro"),
          fix: expect.any(String),
        },
      ]);
    } finally {
      await restore();
    }
  });

  test("a module the base lacks is all expected_change; --at picks the times", async () => {
    try {
      await cp(join(video, "chapters/03-photo"), join(video, "chapters/04-new"), {
        recursive: true,
      });

      const { json } = await diff(join(video, "chapters/04-new"), "--at", "0.5,1");

      expect(json.findings.map(({ code, time, message }) => ({ code, time, message }))).toEqual([
        {
          code: "expected_change",
          time: [0.5, 1],
          message: expect.stringContaining("module chapters/04-new does not exist at"),
        },
      ]);
    } finally {
      await restore();
    }
  });

  test("a base that does not render with this reel stops with exit 2, naming the problem", async () => {
    const result = await reel("diff", video, "--base", "HEAD~1", "--workers", "2", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toMatch(/does not render with this reel: .*broken/);
  });

  test("a revision that names no commit is exit 2", async () => {
    const result = await reel("diff", video, "--base", "nope", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({ error: "--base nope names no commit" });
  });

  test("outside a git repository it is diff_needs_git", async () => {
    const dir = await tempDir("nogit");
    try {
      await cp(fixture("diff"), dir, { recursive: true });

      const { code, json } = await diff(dir);

      expect(code).toBe(1);
      expect(codes(json)).toEqual(["diff_needs_git"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a Git LFS pointer in the base stops with exit 2, naming the file", async () => {
    const dir = await project({
      "scene.html": '<img src="pic.png">',
      "scene.js": "export default { duration: 1, build() {} };",
      "pic.png": "version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 1\n",
    });
    try {
      await git(dir, "init", "-q");
      await git(dir, "add", ".");
      await git(dir, "commit", "-qm", "pointer");

      const result = await reel("diff", dir, "--workers", "2", "--json");

      expect(result.code).toBe(2);
      expect(JSON.parse(result.stdout).error).toMatch(/pic\.png is a Git LFS pointer/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("editedModules", () => {
  test("maps files to the modules that reach them; reel.json and shared files touch every module", async () => {
    const dir = await project({
      "scene.html": '<reel-scene src="a"></reel-scene><reel-scene src="b"></reel-scene>',
      "scene.js": "export default { build() {} };",
      "a/scene.html": '<img src="../assets/logo.png">',
      "a/scene.js":
        'import { ease } from "../lib/motion.js"; export default { duration: 1, build() {} };',
      "b/scene.html": '<div style="background: url(/assets/bg.png)"></div>',
      "b/scene.js": "export default { duration: 1, build() {} };",
      "b/frames/1.png": "",
      "lib/motion.js": 'import "./curves.js"; export const ease = 1;',
      "lib/curves.js": "",
      "shared/tokens.css": '@font-face { src: url("fonts/x.woff2") }',
      "notes.txt": "",
    });
    const modules = ["", "a", "b"];
    const shared = ["shared/tokens.css"];

    const edits = await editedModules(dir, shared, modules, [
      "assets/logo.png",
      "lib/curves.js",
      "assets/bg.png",
      "b/frames/1.png",
      "notes.txt",
    ]);
    const everywhere = await editedModules(dir, shared, modules, ["shared/fonts/x.woff2"]);

    expect(edits).toEqual({
      everywhere: [],
      modules: new Map([
        ["a", ["assets/logo.png", "lib/curves.js"]],
        ["b", ["assets/bg.png", "b/frames/1.png"]],
      ]),
    });
    expect(everywhere.everywhere).toEqual(["shared/fonts/x.woff2"]);
    expect((await editedModules(dir, shared, modules, ["reel.json"])).everywhere).toEqual([
      "reel.json",
    ]);
  });
});
