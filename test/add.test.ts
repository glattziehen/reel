import { execFile } from "node:child_process";
import { chmod, readdir, readFile, utimes, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { insertScene } from "../src/project/add.ts";
import { probe, project, reel } from "./reel.ts";
import { readTree } from "../src/project/tree.ts";
import { tempDir } from "./temp.ts";

const root = "export default { build() {} };";

describe("reel add", () => {
  test("scaffolds a module and appends it to the parent's sequence, leaving the rest byte for byte", async () => {
    const markup = `<style>
\t:host { background: #000; }
</style>
<reel-sequence>
\t<reel-scene src="chapters/01" start='0'  ></reel-scene>
</reel-sequence>
<p>after</p>
`;
    const dir = await project({
      "scene.html": markup,
      "scene.js": root,
      "chapters/01/scene.html": "<p></p>",
      "chapters/01/scene.js": "export default { duration: 1, build() {} };",
    });

    const result = await reel("add", join(dir, "chapters/02 #b"), "--duration", "1.5", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      created: ["chapters/02 #b/scene.html", "chapters/02 #b/scene.js"],
      parent: ".",
    });
    expect(await readFile(join(dir, "scene.html"), "utf8")).toBe(
      markup.replace(
        `></reel-scene>\n`,
        `></reel-scene>\n\t<reel-scene src="chapters/02 #b"></reel-scene>\n`,
      ),
    );
    expect(await readFile(join(dir, "chapters/02 #b/scene.js"), "utf8")).toContain(
      "duration: 1.5,",
    );
    const render = await reel(
      "render",
      dir,
      "-o",
      join(dir, "out.mp4"),
      "--workers",
      "2",
      "--json",
    );
    expect(JSON.parse(render.stdout)).toMatchObject({ frames: 25, findings: [] });
  });

  test("--after inserts after that sibling, and the parent is the nearest module above", async () => {
    const dir = await project({
      "scene.html": `<reel-scene src="ch"></reel-scene>`,
      "scene.js": root,
      "ch/scene.html": `<reel-sequence>\n    <reel-scene src="parts/a"></reel-scene>\n    <reel-scene src="parts/c"></reel-scene>\n</reel-sequence>\n`,
      "ch/scene.js": root,
    });

    const result = await reel(
      "add",
      join(dir, "ch/parts/b"),
      "--after",
      join(dir, "ch/parts/a"),
      "--json",
    );

    expect(JSON.parse(result.stdout)).toEqual({
      created: ["ch/parts/b/scene.html", "ch/parts/b/scene.js"],
      parent: "ch",
    });
    expect(await readFile(join(dir, "ch/scene.html"), "utf8")).toBe(
      `<reel-sequence>\n    <reel-scene src="parts/a"></reel-scene>\n    <reel-scene src="parts/b"></reel-scene>\n    <reel-scene src="parts/c"></reel-scene>\n</reel-sequence>\n`,
    );
  });

  test("refuses, writing nothing, when the module exists or the sibling is not in the parent", async () => {
    const markup = `<reel-sequence>\n  <reel-scene src="a"></reel-scene>\n</reel-sequence>\n`;
    const dir = await project({
      "scene.html": markup,
      "scene.js": root,
      "a/scene.html": "<p></p>",
      "a/scene.js": "export default { duration: 1, build() {} };",
    });

    const exists = await reel("add", join(dir, "a"), "--json");
    const unknown = await reel("add", join(dir, "b"), "--after", join(dir, "zzz"), "--json");
    const duration = await reel("add", join(dir, "c"), "--duration", "0", "--json");

    expect(exists.code).toBe(2);
    expect(JSON.parse(exists.stdout)).toEqual({ error: "a/scene.html already exists" });
    expect(unknown.code).toBe(2);
    expect(JSON.parse(unknown.stdout)).toEqual({
      error: "scene.html has no <reel-scene> for zzz inside a <reel-sequence>",
    });
    expect(duration.code).toBe(2);
    expect(await readFile(join(dir, "scene.html"), "utf8")).toBe(markup);
    expect((await reel("render", join(dir, "b"))).code).toBe(2);
  });
});

describe("insertScene", () => {
  const element = `<reel-scene src="new"></reel-scene>`;

  test("fills an empty sequence one level deeper than the sequence", () => {
    expect(
      insertScene(`<div>\n  <reel-sequence></reel-sequence>\n</div>\n`, "", "new", undefined),
    ).toBe(`<div>\n  <reel-sequence>\n    ${element}\n  </reel-sequence>\n</div>\n`);
  });

  test("gives a module without a sequence one at its end", () => {
    expect(insertScene(`<h1>title</h1>`, "", "new", undefined)).toBe(
      `<h1>title</h1>\n<reel-sequence>\n  ${element}\n</reel-sequence>\n`,
    );
  });

  test("asks for --after when the parent has several sequences", () => {
    expect(() =>
      insertScene(
        `<reel-sequence></reel-sequence><reel-sequence></reel-sequence>`,
        "ch",
        "new",
        undefined,
      ),
    ).toThrow("ch/scene.html has 2 <reel-sequence> elements; pass --after <sibling> to choose one");
  });

  test("refuses a parent with an unclosed <reel-scene>", () => {
    expect(() =>
      insertScene(
        `<reel-sequence>\n<reel-scene src="a" />\n<reel-scene src="b"></reel-scene></reel-sequence>`,
        "",
        "new",
        undefined,
      ),
    ).toThrow('scene.html line 2: <reel-scene src="a"> is not closed; add </reel-scene>');
  });
});

describe("reel add confirms the new scene mounts", () => {
  test("refuses, writing nothing, when the parent's markup would make the scene inert", async () => {
    const markup = "<p>intro</p>\n<template>\n<p>kept for later</p>\n";
    const dir = await project({ "scene.html": markup, "scene.js": root });

    const result = await reel("add", join(dir, "chapters/one"), "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: expect.stringContaining("scene.html: the new <reel-scene> would not mount"),
    });
    expect(await readFile(join(dir, "scene.html"), "utf8")).toBe(markup);
    expect(await readdir(dir)).not.toContain("chapters");
  });
});

describe("insertScene keeps the file's own formatting", () => {
  const element = `<reel-scene src="new"></reel-scene>`;

  test("CRLF: an empty sequence and one with scenes gain CRLF lines only", () => {
    expect(insertScene(`<reel-sequence>\r\n</reel-sequence>\r\n`, "", "new", undefined)).toBe(
      `<reel-sequence>\r\n  ${element}\r\n</reel-sequence>\r\n`,
    );
    expect(
      insertScene(
        `<reel-sequence>\r\n\t<reel-scene src="a"></reel-scene>\r\n</reel-sequence>\r\n`,
        "",
        "new",
        undefined,
      ),
    ).toBe(
      `<reel-sequence>\r\n\t<reel-scene src="a"></reel-scene>\r\n\t${element}\r\n</reel-sequence>\r\n`,
    );
  });

  test("--after must name a child of a sequence, which chooses among several sequences", () => {
    const markup = `<reel-scene src="solo"></reel-scene>\n<reel-sequence>\n  <reel-scene src="a"></reel-scene>\n</reel-sequence>\n<reel-sequence>\n  <reel-scene src="b"></reel-scene>\n</reel-sequence>\n`;

    expect(() => insertScene(markup, "", "new", "solo")).toThrow(
      "scene.html has no <reel-scene> for solo inside a <reel-sequence>",
    );
    expect(insertScene(markup, "", "new", "a")).toBe(
      markup.replace(`"a"></reel-scene>\n`, `"a"></reel-scene>\n  ${element}\n`),
    );
  });
});

describe("reel add under contention and failure", () => {
  test("parallel adds to one parent all land, each once", async () => {
    const dir = await project({
      "scene.html": "<reel-sequence>\n</reel-sequence>\n",
      "scene.js": root,
    });
    const names = Array.from({ length: 8 }, (_, i) => `chapters/${i}`);

    const results = await Promise.all(names.map((name) => reel("add", join(dir, name), "--json")));

    expect(results.map((result) => result.code)).toEqual(names.map(() => 0));
    const { root: tree, findings } = await readTree(dir);
    expect(findings).toEqual([]);
    expect(tree!.children.map((child) => child.path).sort()).toEqual(names);
    expect((await readdir(dir)).filter((name) => name.includes("reel-"))).toEqual([]);
  });

  test("a stale lock is broken once, so many adds racing to break it all land", async () => {
    // A process that has exited: its lock is stale whatever its age.
    const dead = promisify(execFile)(process.execPath, ["-e", ""]);
    await dead;
    const pid = dead.child.pid!;
    const names = Array.from({ length: 16 }, (_, i) => `chapters/${i}`);

    // The race needs separate processes; one lost edit showed in 1 to 3 of 5 runs.
    for (let run = 0; run < 10; run++) {
      const dir = await project({
        "scene.html": "<reel-sequence>\n</reel-sequence>\n",
        "scene.js": root,
      });
      const lock = join(dir, "scene.html.reel-lock");
      await writeFile(lock, JSON.stringify({ host: hostname(), pid, token: "stale" }));
      const old = new Date(Date.now() - 60_000);
      await utimes(lock, old, old);

      const results = await Promise.all(names.map((name) => reel("add", join(dir, name))));

      expect(results.map((result) => result.code)).toEqual(names.map(() => 0));
      const { root: tree } = await readTree(dir);
      expect(tree!.children.map((child) => child.path).sort()).toEqual(names.sort());
      expect((await readdir(dir)).filter((name) => name.includes("reel-"))).toEqual([]);
    }
  });

  test("a parent that cannot be written leaves no scaffold, so a retry succeeds", async () => {
    const markup = "<reel-sequence>\n</reel-sequence>\n";
    const dir = await project({ "scene.html": markup, "scene.js": root });
    await chmod(join(dir, "scene.html"), 0o444);

    const failed = await reel("add", join(dir, "chapters/one"), "--json");
    await chmod(join(dir, "scene.html"), 0o644);
    const retried = await reel("add", join(dir, "chapters/one"), "--json");

    expect(failed.code).toBe(2);
    expect(JSON.parse(failed.stdout)).toEqual({ error: "cannot write scene.html" });
    expect(retried.code).toBe(0);
  });
});

describe("the scaffold", () => {
  test("reel init, then reel add, renders both chapters", async () => {
    const dir = join(await tempDir(), "video");
    await reel("init", dir);

    const added = await reel("add", join(dir, "chapters/02-next"), "--json");
    const output = join(dir, "out.mp4");
    const render = await reel("render", dir, "-o", output, "--draft", "--workers", "2", "--json");

    expect(added.code).toBe(0);
    expect(JSON.parse(render.stdout)).toMatchObject({ frames: 180, seconds: 6, findings: [] });
    expect((await probe(output)).frames).toBe(180);
  });
});
