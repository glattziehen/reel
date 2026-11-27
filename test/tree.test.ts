import { describe, expect, test } from "vitest";
import { withPool } from "../src/browser/pool.ts";
import { FindingsError } from "../src/checks/findings.ts";
import { locateModule } from "../src/project/config.ts";
import { parseMarkup, readTree, type ModuleNode } from "../src/project/tree.ts";
import { fixture, project } from "./reel.ts";

const paths = (node: ModuleNode): string[] => [node.path, ...node.children.flatMap(paths)];

describe("parseMarkup", () => {
  test("finds scenes in their sequences with source offsets, skipping comments, scripts, styles and templates", () => {
    const html = `<style>.x::before { content: "<reel-scene src='no'>"; }</style>
<!-- <reel-scene src="commented"></reel-scene> -->
<reel-sequence class=main>
  <reel-scene src="a" ></reel-scene>
  <REEL-SCENE SRC='b&amp;c' overlap="0.5"></REEL-SCENE>
</reel-sequence>
<template><reel-scene src="inert"></reel-scene></template>
<script>const s = "<reel-scene src='script'>";</script>
<reel-scene src=/solo start=2></reel-scene>`;

    const markup = parseMarkup(html);

    expect(markup.sequences).toEqual([
      {
        line: 3,
        from: html.indexOf("<reel-sequence"),
        to: html.indexOf("\n  <reel-scene"),
        close: html.indexOf("</reel-sequence>"),
      },
    ]);
    expect(
      markup.scenes.map(({ src, sequence, line, start, overlap }) => [
        src,
        sequence,
        line,
        start,
        overlap,
      ]),
    ).toEqual([
      ["a", 0, 4, null, null],
      ["b&c", 0, 5, null, "0.5"],
      ["/solo", null, 9, "2", null],
    ]);
    const first = markup.scenes[0]!;
    expect(html.slice(first.from, first.to)).toBe(`<reel-scene src="a" ></reel-scene>`);
  });

  test("a self-closed <reel-scene /> has no end tag and swallows the next scene, as in HTML", () => {
    const markup = parseMarkup(`<reel-scene src="a" /><reel-scene src="b"></reel-scene>`);

    expect(markup.scenes.map(({ closed, nested }) => [closed, nested])).toEqual([
      [false, false],
      [true, true],
    ]);
  });
});

describe("readTree", () => {
  test("reads the two-chapter fixture's tree without findings", async () => {
    const { root, findings } = await readTree(fixture("two-chapters"));

    expect(findings).toEqual([]);
    expect(paths(root!)).toEqual([
      "",
      "chapters/01-intro",
      "chapters/02-outro",
      "chapters/02-outro/parts/title",
      "chapters/02-outro/parts/logo",
    ]);
  });

  test("reads a subtree from its own module", async () => {
    const { root } = await readTree(fixture("two-chapters"), "chapters/02-outro");

    expect(paths(root!)).toEqual([
      "chapters/02-outro",
      "chapters/02-outro/parts/title",
      "chapters/02-outro/parts/logo",
    ]);
  });

  test("reports each problem at the <reel-scene> that causes it, in document order", async () => {
    const dir = await project({
      "scene.html": `<reel-sequence>
  <reel-scene src="gone"></reel-scene>
  <reel-scene src="loop" overlap="x"></reel-scene>
</reel-sequence>
<reel-scene src="nojs" overlap="1"></reel-scene>
<reel-scene src="loop"></reel-scene>
<reel-scene src="open" />
<reel-scene src="../out"></reel-scene>
<reel-scene src="ok"></reel-scene>`,
      "scene.js": "export default { build() {} };",
      "loop/scene.html": `<reel-scene src="/loop"></reel-scene>`,
      "loop/scene.js": "export default { build() {} };",
      "ok/scene.html": "<p></p>",
      "nojs/scene.html": "<p></p>",
      "open/scene.html": "<p></p>",
      "open/scene.js": "export default { duration: 1, build() {} };",
    });

    const { findings } = await readTree(dir);

    expect(
      findings.map(({ code, file, line, message }) => ({ code, file, line, message })),
    ).toEqual([
      {
        code: "missing_file",
        file: "scene.html",
        line: 2,
        message: "module gone has no scene.html",
      },
      {
        code: "module_markup_invalid",
        file: "scene.html",
        line: 3,
        message: `<reel-scene src="loop"> has overlap="x", which is not a number of seconds >= 0`,
      },
      {
        code: "module_markup_invalid",
        file: "scene.html",
        line: 5,
        message: `<reel-scene src="nojs"> has an overlap but no scene before it`,
      },
      {
        code: "module_cycle",
        file: "loop/scene.html",
        line: 1,
        message: "modules mount each other: (root) → loop → loop",
      },
      {
        code: "module_markup_invalid",
        file: "scene.html",
        line: 8,
        message: `<reel-scene src="../out"> is inside another <reel-scene>`,
      },
      {
        code: "module_markup_invalid",
        file: "scene.html",
        line: 9,
        message: `<reel-scene src="ok"> is inside another <reel-scene>`,
      },
    ]);
  });

  test("a module without scene.html has no tree", async () => {
    const dir = await project({ "scene.js": "export default { duration: 1, build() {} };" });

    const { root, findings } = await readTree(dir);

    expect(root).toBeUndefined();
    expect(findings).toEqual([
      expect.objectContaining({ code: "missing_file", file: "scene.html" }),
    ]);
  });
});

/** What Chromium mounts for a project: its module paths, or the code of the finding that stopped it. */
async function runtimeTree(dir: string): Promise<string[] | string> {
  try {
    return await withPool(await locateModule(dir), { workers: 1, scale: 1 }, async (pool) =>
      pool.modules.map((module) => module.path),
    );
  } catch (error) {
    if (error instanceof FindingsError) return error.findings[0]!.code;
    throw error;
  }
}

/** What the static tree reads: its module paths, or the code of its first finding. */
async function staticTree(dir: string): Promise<string[] | string> {
  const { root, findings } = await readTree(dir);
  return findings.length > 0 ? findings[0]!.code : paths(root!);
}

describe("the static tree and Chromium agree", () => {
  test.each([
    `<template><template></template><reel-scene src="a"></reel-scene></template><reel-scene src="b"></reel-scene>`,
    `<reel-scene src="a&nbsp;"></reel-scene>`,
    `<reel-scene src="a&#99999999;"></reel-scene>`,
    `<reel-scene src="&#x61;"></reel-scene>`,
    `<reel-sequence><reel-scene src="a"/></reel-sequence>`,
    `<reel-scene src="a" /><reel-scene src="b" />`,
    `<table><reel-scene src="a"></reel-scene><tr><td><reel-scene src="b"></reel-scene></td></tr></table>`,
    `<svg><reel-scene src="a"></reel-scene></svg>`,
    `<script>"<reel-scene src='x'>"</script><reel-scene src="b"></reel-scene>`,
    `<!-- <reel-scene src="x"> --><reel-scene src="a" start="1"></reel-scene>`,
    `<p><reel-sequence><reel-scene src="a"></reel-scene></p><reel-scene src="b" overlap="0.5"></reel-scene></reel-sequence>`,
    `<noscript><reel-scene src="a"></reel-scene></noscript><reel-scene src="b"></reel-scene>`,
    `<textarea><reel-scene src="a"></reel-scene></textarea><reel-scene src="b"></reel-scene>`,
    `<reel-scene SRC="B"></reel-scene>`,
    `<reel-scene src="/"></reel-scene>`,
    `<reel-scene src=" "></reel-scene>`,
    `<reel-scene src="a" overlap="1"></reel-scene>`,
  ])("%s", async (markup) => {
    const dir = await parityProject(markup);

    expect(await staticTree(dir)).toEqual(await runtimeTree(dir));
  });

  test.each([
    [`<select><reel-scene src="a"></reel-scene></select>`, "module_markup_invalid"],
    [
      `<select><option><reel-scene src="a"></reel-scene></option></select>`,
      "module_markup_invalid",
    ],
    [
      `<svg><foreignObject><reel-scene src="a"></reel-scene></foreignObject></svg>`,
      "module_markup_invalid",
    ],
    [`<math><mi><reel-scene src="a"></reel-scene></mi></math>`, "module_markup_invalid"],
    [`<reel-scene src="dir"></reel-scene>`, "missing_file"],
  ])("%s is %s on both sides", async (markup, code) => {
    const dir = await parityProject(markup);

    expect(await staticTree(dir)).toBe(code);
    expect(await runtimeTree(dir)).toBe(code);
  });
});

/** A project whose root has `markup`, leaf modules `a` and `b`, and `dir`, whose scene.html is a directory. */
function parityProject(markup: string): Promise<string> {
  const leaf = "export default { duration: 1, build() {} };";
  return project({
    "scene.html": markup,
    "scene.js": "export default { build() {} };",
    "a/scene.html": "<p></p>",
    "a/scene.js": leaf,
    "b/scene.html": "<p></p>",
    "b/scene.js": leaf,
    "dir/scene.html/index.html": "<p></p>",
    "dir/scene.js": leaf,
  });
}
