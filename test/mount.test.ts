import { mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { readTree } from "../src/project/tree.ts";
import { captureAll, captureSequence, renderJson } from "./capture.ts";
import { fixture, pixel, project, reel } from "./reel.ts";

const root = "export default { build() {} };";
const red = {
  html: "<style>:host { background: #f00; }</style>",
  js: "export default { duration: 1, build() {} };",
};

describe("hiding an inactive module", () => {
  test("leaves the display its parent gave the host", async () => {
    const dir = await project({
      "scene.html": `<reel-sequence><reel-scene src="a"></reel-scene>
        <reel-scene src="grid" style="display: grid; place-items: center"></reel-scene></reel-sequence>`,
      "scene.js": root,
      "a/scene.html": red.html,
      "a/scene.js": red.js,
      "grid/scene.html": "<div style='width: 20px; height: 20px; background: #0f0'></div>",
      "grid/scene.js": "export default { duration: 1, build() {} };",
    });

    const [cold, , back] = await captureSequence(dir, [1.5, 0.5, 1.5]);

    expect(await pixel(cold!, 160, 90)).toEqual([0, 255, 0]);
    expect(back!.equals(cold!)).toBe(true);
  });

  test("hides a module whose own :host sets display with !important", async () => {
    const dir = await project({
      "scene.html": `<reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="b"></reel-scene></reel-sequence>`,
      "scene.js": root,
      "a/scene.html": red.html,
      "a/scene.js": red.js,
      "b/scene.html": "<style>:host { display: block !important; background: #00f; }</style>",
      "b/scene.js": "export default { duration: 1, build() {} };",
    });

    const [first, second] = await captureSequence(dir, [0.5, 1.5]);

    expect(await pixel(first!, 10, 10)).toEqual([255, 0, 0]);
    expect(await pixel(second!, 10, 10)).toEqual([0, 0, 255]);
  });

  test("hides a module whose build drops the runtime's adopted stylesheets", async () => {
    const dir = await project({
      "scene.html": `<reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="b"></reel-scene></reel-sequence>`,
      "scene.js": root,
      "a/scene.html": red.html,
      "a/scene.js": red.js,
      "b/scene.html": "<style>:host { background: #00f; }</style>",
      "b/scene.js":
        "export default { duration: 1, build({ root }) { root.adoptedStyleSheets = []; } };",
    });

    const [first, second, again] = await captureSequence(dir, [0.5, 1.5, 0.5]);

    expect(await pixel(first!, 10, 10)).toEqual([255, 0, 0]);
    expect(await pixel(second!, 10, 10)).toEqual([0, 0, 255]);
    expect(again!.equals(first!)).toBe(true);
  });

  test("refuses a module whose styles keep it visible, naming the module", async () => {
    const dir = await project({
      "scene.html": `<reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="b"></reel-scene></reel-sequence>`,
      "scene.js": root,
      "a/scene.html": red.html,
      "a/scene.js": red.js,
      "b/scene.html":
        "<style>@layer base { :host { display: block !important; } } :host { background: #00f; }</style>",
      "b/scene.js": "export default { duration: 1, build() {} };",
    });

    const { code, json } = await renderJson(dir);
    const alone = await renderJson(join(dir, "b"));

    expect(code).toBe(1);
    const finding = {
      code: "runtime_error",
      file: "b/scene.html",
      message: expect.stringContaining("module b: its styles keep reel from hiding it"),
    };
    expect(json.findings).toEqual([expect.objectContaining(finding)]);
    expect(alone.json.findings).toEqual([expect.objectContaining(finding)]);
  });
});

describe("a module rendered alone", () => {
  test("sits on a scene host in the stage, so its :host rules size it as in a parent", async () => {
    const dir = await project({
      "scene.html": `<reel-sequence><reel-scene src="half"></reel-scene></reel-sequence>`,
      "scene.js": root,
      "half/scene.html": "<style>:host { width: 50%; height: 50%; background: #f00; }</style>",
      "half/scene.js": "export default { duration: 0.1, build() {} };",
    });

    const [mounted] = await captureSequence(dir, [0]);
    const [alone] = await captureSequence(join(dir, "half"), [0]);

    expect(await pixel(alone!, 200, 120)).toEqual([255, 255, 255]);
    expect(alone!.equals(mounted!)).toBe(true);
  });
});

describe("mount ids", () => {
  test("tell two mounts of one module apart and lead from an element to its mount and back", async () => {
    const dir = await project({
      "scene.html": `<reel-sequence><reel-scene src="box"></reel-scene><reel-scene src="box"></reel-scene></reel-sequence>`,
      "scene.js": root,
      "box/scene.html": `<reel-scene src="leaf"></reel-scene><p>text</p>`,
      // Fails the capture unless the page's helpers agree with this mount.
      "box/scene.js": `export default { build({ root }) { return { seek() {
        const reel = window.__reel;
        const id = reel.mountOf(root.querySelector("p"));
        if (reel.host(id)?.shadowRoot !== root) throw new Error("host(" + id + ") is not this mount");
        const leafHost = root.querySelector("reel-scene");
        if (reel.mountOf(leafHost) !== id) throw new Error("a host must belong to its parent's mount");
        const leaf = reel.modules.find((m) => m.parentId === id);
        if (reel.host(leaf.id) !== leafHost) throw new Error("host(" + leaf.id + ") is not the leaf's host");
      } }; } };`,
      "box/leaf/scene.html": "<p>leaf</p>",
      "box/leaf/scene.js": "export default { duration: 1, build() {} };",
    });

    const { pool } = await captureAll(dir, 1);

    expect(pool.modules.map(({ id, parentId, path }) => [id, parentId, path])).toEqual([
      ["", null, ""],
      ["box", "", "box"],
      ["box/leaf", "box", "box/leaf"],
      ["box#2", "", "box"],
      ["box/leaf#2", "box#2", "box/leaf"],
    ]);
  });

  test("stay distinct when a directory's own name looks like a repeat mount", async () => {
    const leaf = "export default { duration: 1, build() {} };";
    const dir = await project({
      "scene.html": `<reel-sequence><reel-scene src="box"></reel-scene><reel-scene src="box"></reel-scene>
        <reel-scene src="box#2"></reel-scene><reel-scene src="box%232"></reel-scene></reel-sequence>`,
      // Fails the capture unless every id leads to its own host and back.
      "scene.js": `export default { build() { return { seek() {
        const reel = window.__reel;
        const hosts = new Set();
        for (const { id } of reel.modules) {
          const host = reel.host(id);
          if (hosts.has(host)) throw new Error("host(" + id + ") is another mount's host");
          hosts.add(host);
          if (reel.mountOf(host.shadowRoot.firstChild) !== id) throw new Error("mountOf does not lead back to " + id);
        }
      } }; } };`,
      "box/scene.html": "<p></p>",
      "box/scene.js": leaf,
      "box#2/scene.html": "<p></p>",
      "box#2/scene.js": leaf,
      "box%232/scene.html": "<p></p>",
      "box%232/scene.js": leaf,
    });

    const { pool } = await captureAll(dir, 2);

    expect(pool.modules.map(({ id, path }) => [id, path])).toEqual([
      ["", ""],
      ["box", "box"],
      ["box#2", "box"],
      ["box%232", "box#2"],
      ["box%25232", "box%232"],
    ]);
  });
});

describe("animations on a module's host", () => {
  test("run on the parent's clock, so a parent can animate a chapter's entrance", async () => {
    const dir = await project({
      "scene.html": `<style>:host { background: #000; }
          .late { animation: enter 2s linear; }
          @keyframes enter { from { transform: translateX(0); } to { transform: translateX(200px); } }</style>
        <reel-sequence><reel-scene src="a"></reel-scene>
        <reel-scene class="late" src="dot"></reel-scene></reel-sequence>`,
      "scene.js": root,
      "a/scene.html": "<p></p>",
      "a/scene.js": red.js,
      "dot/scene.html": "<style>:host { width: 10px; height: 10px; background: #fff; }</style>",
      "dot/scene.js": red.js,
    });

    // Parent time 1.5 s: the host has moved 150 px, not the 50 px of the child's 0.5 s.
    const [frame] = await captureSequence(dir, [1.5]);

    expect(await pixel(frame!, 155, 5)).toEqual([255, 255, 255]);
    expect(await pixel(frame!, 55, 5)).toEqual([0, 0, 0]);
  });

  test("the module template animates a wrapper, not :host", async () => {
    const template = await readFile(
      join(import.meta.dirname, "../templates/module/scene.html"),
      "utf8",
    );

    expect(template).toContain('<div class="scene">');
    expect(template).not.toMatch(/:host[^{]*\{[^}]*animation/);
  });
});

describe("hoisted fonts keep their conditions", () => {
  test("a font inside a matching @media loads; one from a non-matching conditional @import does not", async () => {
    const font = await readFile(fixture("fonts/loma.otf"));
    const make = (styles: string) =>
      project({
        "scene.html": `<style>${styles} :host { background: #000; color: #fff; }
          p { margin: 0; font: 64px "Label", monospace; }</style><p>Wg</p>`,
        "scene.js": "export default { duration: 0.1, build() {} };",
        "label.otf": font,
        "fonts.css": `@font-face { font-family: "Label"; src: url("label.otf"); }`,
      });
    const face = `@font-face { font-family: "Label"; src: url("label.otf"); }`;

    const [matching] = await captureSequence(
      await make(`@media (min-width: 1px) { ${face} }`),
      [0],
    );
    const [excluded] = await captureSequence(
      await make(`@import "fonts.css" (max-width: 1px);`),
      [0],
    );
    const [fallback] = await captureSequence(await make(""), [0]);

    expect(matching!.equals(fallback!)).toBe(false);
    expect(excluded!.equals(fallback!)).toBe(true);
  });

  test("a font from an @import with a supports() condition loads", async () => {
    const font = await readFile(fixture("fonts/loma.otf"));
    const make = (styles: string) =>
      project({
        "scene.html": `<style>${styles} :host { background: #000; color: #fff; }
          p { margin: 0; font: 64px "Label", monospace; }</style><p>Wg</p>`,
        "scene.js": "export default { duration: 0.1, build() {} };",
        "label.otf": font,
        "fonts.css": `@font-face { font-family: "Label"; src: url("label.otf"); }`,
      });

    const [supported] = await captureSequence(
      await make(`@import "fonts.css" supports(display: grid);`),
      [0],
    );
    const [plain] = await captureSequence(await make(`@import "fonts.css";`), [0]);

    expect(supported!.equals(plain!)).toBe(true);
  });

  test("the winning face follows the module tree, not which stylesheet loads first", async () => {
    const font = await readFile(fixture("fonts/loma.otf"));
    const small = `@font-face { font-family: "Label"; src: url("/label.otf"); }`;
    const large = `@font-face { font-family: "Label"; src: url("/label.otf"); size-adjust: 200%; }`;
    // Modules a and c declare the same face, b another; c's arrives last
    // when it sits at the end of a chain of imports.
    const make = (slowC: boolean, faces: { a: string; b: string; c: string }) => {
      const chain = Object.fromEntries(
        Array.from({ length: 8 }, (_, i) => [
          `c/s${i}.css`,
          i === 7 ? faces.c : `@import "s${i + 1}.css";`,
        ]),
      );
      return project({
        "scene.html": `<style>:host { background: #000; color: #fff; }
          p { margin: 0; font: 32px "Label", monospace; }</style><p>Wg</p>
          <reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="b"></reel-scene>
          <reel-scene src="c"></reel-scene></reel-sequence>`,
        "scene.js": root,
        "label.otf": font,
        "a/scene.html": `<style>${faces.a}</style>`,
        "a/scene.js": red.js,
        ...chain,
        "b/scene.html": `<style>${faces.b}</style>`,
        "b/scene.js": red.js,
        "c/scene.html": slowC ? `<style>@import "s0.css";</style>` : `<style>${faces.c}</style>`,
        "c/scene.js": red.js,
      });
    };

    const [slow] = await captureSequence(await make(true, { a: small, b: large, c: small }), [0]);
    const [fast] = await captureSequence(await make(false, { a: small, b: large, c: small }), [0]);
    // As in one document with a's, b's and c's rules in that order: c's copy wins.
    const [expected] = await captureSequence(await make(false, { a: "", b: large, c: small }), [0]);
    const [other] = await captureSequence(await make(false, { a: "", b: large, c: "" }), [0]);

    expect(other!.equals(expected!)).toBe(false);

    expect(slow!.equals(expected!)).toBe(true);
    expect(fast!.equals(expected!)).toBe(true);
  });
});

describe("module failures keep their code and file", () => {
  test("a module that mounts the project root is module_cycle", async () => {
    const dir = await project({
      "scene.html": `<reel-scene src="a"></reel-scene>`,
      "scene.js": root,
      "a/scene.html": `<reel-scene src="/"></reel-scene>`,
      "a/scene.js": root,
    });

    const { json } = await renderJson(dir);

    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "module_cycle",
        file: "a/scene.html",
        message: "modules mount each other: (root) → a → (root)",
      }),
    ]);
  });

  test("a child's seek that throws is runtime_error in the child's scene.js at its time", async () => {
    const dir = await project({
      "scene.html": `<reel-scene src="bad"></reel-scene>`,
      "scene.js": root,
      "bad/scene.html": "<p></p>",
      "bad/scene.js": `export default { duration: 1, build() { return { seek(t) { if (t > 0.5) throw new Error("late"); } }; } };`,
    });

    const { code, json } = await renderJson(dir, "--workers", "1");

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "runtime_error",
        file: "bad/scene.js",
        time: [0.6, 0.6],
        message: "module bad: seek(0.6) threw: late",
      }),
    ]);
  });
});

describe("modules outside the project", () => {
  test("a symlinked module directory is refused alike by the static tree and the runtime", async () => {
    const outside = await project({ "scene.html": "<p></p>", "scene.js": red.js });
    const dir = await project({
      "scene.html": `<reel-scene src="linked"></reel-scene>`,
      "scene.js": root,
    });
    await symlink(outside, join(dir, "linked"));

    const { findings } = await readTree(dir);
    const { json } = await renderJson(dir);

    const expected = {
      code: "module_markup_invalid",
      file: "scene.html",
      message: "module linked lies outside the project through a symlink",
    };
    expect(findings).toEqual([expect.objectContaining({ ...expected, line: 1 })]);
    expect(json.findings).toEqual([expect.objectContaining(expected)]);
  });

  test("reel add refuses a destination behind a symlink", async () => {
    const outside = await mkdtemp(join(tmpdir(), "reel-outside-"));
    const dir = await project({ "scene.html": "<p></p>", "scene.js": root });
    await symlink(outside, join(dir, "linked"));
    await writeFile(join(outside, "marker"), "");

    const result = await reel("add", join(dir, "linked/new"), "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: "linked/new lies outside the project through a symlink",
    });
  });
});
