import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { catalog } from "../src/checks/findings.ts";
import { lintProject } from "../src/checks/lint/index.ts";
import { fixture, project } from "./reel.ts";

/** Every `file:line` whose line carries an `expect` comment: where the bad fixture must be flagged. */
async function expectedLines(dir: string): Promise<string[]> {
  const files = (await readdir(join(dir, "src"), { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(tsx?|css)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1));
  const lines: string[] = [];
  for (const file of files) {
    const text = await readFile(join(dir, file), "utf8");
    text.split("\n").forEach((line, index) => {
      if (/\/[/*] expect\b/.test(line)) lines.push(`${file}:${index + 1}`);
    });
  }
  return lines.sort();
}

const codes = (await readdir(fixture("lint"))).sort();

describe("lint fixtures", () => {
  test("cover every code lint reports", () => {
    expect(codes).toEqual([
      "css_transition",
      "external_url",
      "font_not_declared",
      "media_playback_call",
      "missing_file",
      "nondeterministic_api",
      "timer_or_raf",
    ]);
    for (const code of codes) expect(Object.keys(catalog)).toContain(code);
  });

  test.each(codes)(
    "%s: the bad fixture yields only that code, on every marked line",
    async (code) => {
      const dir = fixture(`lint/${code}/bad`);

      const findings = await lintProject(dir);

      expect(findings.map((one) => one.code)).toEqual(findings.map(() => code));
      const lines = [...new Set(findings.map((one) => `${one.file}:${one.line}`))].sort();
      expect(lines).toEqual(await expectedLines(dir));
      for (const one of findings) {
        expect(one.message).not.toBe("");
        expect(one.fix).toBeTruthy();
        expect(one.frames).toBeUndefined();
      }
    },
  );

  test.each(codes)("%s: the clean counterpart yields nothing", async (code) => {
    expect(await lintProject(fixture(`lint/${code}/clean`))).toEqual([]);
  });
});

describe("lint", () => {
  test("a font declared by a package's CSS the video imports is declared", async () => {
    const dir = await project({
      "src/video.tsx": `import "@fontsource/inter";
export const title = <h1 style={{ fontFamily: "Inter, sans-serif" }}>Title</h1>;`,
      "node_modules/@fontsource/inter/package.json": JSON.stringify({
        name: "@fontsource/inter",
        main: "index.css",
      }),
      "node_modules/@fontsource/inter/index.css": `@font-face { font-family: "Inter"; src: url(./inter.woff2); }`,
    });

    expect(await lintProject(dir)).toEqual([]);
  });

  test("a bare @import names a package's CSS, as Vite resolves it", async () => {
    const dir = await project({
      "src/styles.css": `@import "theme";`,
      "node_modules/theme/package.json": JSON.stringify({ name: "theme", main: "theme.css" }),
      "node_modules/theme/theme.css": `:root { --ink: #111; }`,
    });

    expect(await lintProject(dir)).toEqual([]);
  });

  test("package CSS is found under Vite's conditions: an @import url() through the style condition, fonts through exports and a subpath pattern", async () => {
    const dir = await project({
      "src/styles.css": `@import url("theme");\n.title { font-family: "Brand", sans-serif; }`,
      "src/video.tsx": `import "brand-font";`,
      "node_modules/theme/package.json": JSON.stringify({
        name: "theme",
        exports: { ".": { style: "./theme.css" }, "./*.css": "./dist/*.css" },
      }),
      "node_modules/theme/theme.css": `:root { --ink: #111; }`,
      "node_modules/brand-font/package.json": JSON.stringify({
        name: "brand-font",
        exports: { ".": { import: "./brand.css", require: "./missing.js" } },
      }),
      "node_modules/brand-font/brand.css": `@font-face { font-family: "Brand"; src: url(./brand.woff2); }`,
      "src/captions.css": `.caption { font-family: "Captions", sans-serif; }`,
      "src/captions.tsx": `import "theme/captions.css";`,
      "node_modules/theme/dist/captions.css": `@font-face { font-family: "Captions"; src: url(./c.woff2); }`,
    });

    expect(await lintProject(dir)).toEqual([]);
  });

  test("the most specific subpath pattern wins, as in Node: Fontsource's `./*.css` over `./*`", async () => {
    const dir = await project({
      "src/video.tsx": `import "@fontsource-variable/fraunces/full.css";
export const title = <h1 style={{ fontFamily: "'Fraunces Variable', serif" }}>Title</h1>;`,
      "node_modules/@fontsource-variable/fraunces/package.json": JSON.stringify({
        name: "@fontsource-variable/fraunces",
        exports: { ".": "./index.css", "./*": "./*.css", "./*.css": "./*.css" },
      }),
      "node_modules/@fontsource-variable/fraunces/full.css": `@font-face { font-family: "Fraunces Variable"; src: url(./f.woff2); }`,
    });

    expect(await lintProject(dir)).toEqual([]);
  });

  test("a file that does not parse is left to the type check", async () => {
    const dir = await project({ "src/video.tsx": "export const broken = <div>;" });

    expect(await lintProject(dir)).toEqual([]);
  });

  test("lints a scaffold-sized project in milliseconds", async () => {
    const dir = await project(
      Object.fromEntries(
        Array.from({ length: 200 }, (_, i) => [
          `src/scenes/scene-${i}.tsx`,
          `import { progress, useFrame } from "reel";
export function Scene${i}() {
  const p = progress(useFrame(), 0, 20);
  return <h1 style={{ opacity: p, fontFamily: "sans-serif", translate: \`0 \${40 * (1 - p)}px\` }}>Scene ${i}</h1>;
}`,
        ]),
      ),
    );

    const started = performance.now();
    expect(await lintProject(dir)).toEqual([]);
    // 200 scene files; measured at about 60 ms on the 16-core machine.
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
