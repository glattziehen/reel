import { describe, expect, test } from "vitest";
import { parseMarkup, readTree, type ModuleNode } from "../src/project/tree.ts";
import { fixture, project } from "./reel.ts";

const paths = (node: ModuleNode): string[] => [node.path, ...node.children.flatMap(paths)];

describe("parseMarkup", () => {
  test("finds scenes in their sequences, skipping comments, scripts, styles and templates", () => {
    const html = `<style>.x::before { content: "<reel-scene src='no'>"; }</style>
<!-- <reel-scene src="commented"></reel-scene> -->
<reel-sequence class=main>
  <reel-scene src="a" ></reel-scene>
  <REEL-SCENE SRC='b&amp;c' overlap="0.5"></REEL-SCENE>
</reel-sequence>
<template><reel-scene src="inert"></reel-scene></template>
<script>const s = "<reel-scene src='script'>";</script>
<reel-scene src=/solo start=2></reel-scene>`;

    const markup = parseMarkup(html, "chapters/one");

    expect(markup.sequences).toEqual([
      {
        line: 3,
        from: html.indexOf("<reel-sequence"),
        to: html.indexOf("\n  <reel-scene"),
        close: html.indexOf("</reel-sequence>"),
      },
    ]);
    expect(
      markup.scenes.map(({ src, path, sequence, line, start, overlap }) => ({
        src,
        path,
        sequence,
        line,
        start,
        overlap,
      })),
    ).toEqual([
      {
        src: "a",
        path: "chapters/one/a",
        sequence: 0,
        line: 4,
        start: undefined,
        overlap: undefined,
      },
      {
        src: "b&c",
        path: "chapters/one/b&c",
        sequence: 0,
        line: 5,
        start: undefined,
        overlap: "0.5",
      },
      { src: "/solo", path: "solo", sequence: undefined, line: 9, start: "2", overlap: undefined },
    ]);
    const first = markup.scenes[0]!;
    expect(html.slice(first.from, first.to)).toBe(`<reel-scene src="a" ></reel-scene>`);
  });

  test("a self-closed <reel-scene /> is not closed, as in HTML", () => {
    const markup = parseMarkup(`<reel-scene src="a" /><reel-scene src="b"></reel-scene>`, "");

    expect(markup.scenes.map((scene) => scene.closed)).toEqual([false, true]);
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
<reel-scene src="open" />
<reel-scene src="../out"></reel-scene>`,
      "scene.js": "export default { build() {} };",
      "loop/scene.html": `<reel-scene src="/loop"></reel-scene>`,
      "loop/scene.js": "export default { build() {} };",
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
        code: "module_cycle",
        file: "loop/scene.html",
        line: 1,
        message: "modules mount each other: (root) → loop → loop",
      },
      {
        code: "module_markup_invalid",
        file: "scene.html",
        line: 5,
        message: `<reel-scene src="nojs"> has an overlap but no scene before it`,
      },
      {
        code: "missing_file",
        file: "nojs/scene.js",
        line: undefined,
        message: "module nojs has no scene.js",
      },
      {
        code: "module_markup_invalid",
        file: "scene.html",
        line: 6,
        message: `<reel-scene src="open"> is not closed before the next <reel-scene>`,
      },
      {
        code: "module_markup_invalid",
        file: "scene.html",
        line: 7,
        message: `<reel-scene src="../out"> does not name a module directory inside the project`,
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
