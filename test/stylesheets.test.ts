import { createHash } from "node:crypto";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { startServer } from "../src/browser/server.ts";
import { locateModule } from "../src/project/config.ts";
import { pixel, project, reel, reelWith, solidPng, videoFrame } from "./reel.ts";

const blackHost = ":host { display: block; width: 100%; height: 100%; background: #000; }";

describe("module stylesheets", () => {
  test("an @import that arrives late still applies to the first frame, full size and draft", async () => {
    const dir = await project({
      "scene.html": `<div class="box"></div><style>@import "slow.css"; ${blackHost}
        .box { position: absolute; width: 100px; height: 100px; }</style>`,
      "slow.css": ".box { background: #00ff00; }",
      "scene.js": "export default { duration: 0.2, build() {} };",
    });
    // Delays the server's reads of slow.css by 900 ms.
    const delaySlowCss = `data:text/javascript,${encodeURIComponent(
      `import fs from "node:fs";
       import { syncBuiltinESMExports } from "node:module";
       import { PassThrough } from "node:stream";
       const original = fs.createReadStream;
       fs.createReadStream = (path, ...rest) => {
         if (!String(path).endsWith("slow.css")) return original(path, ...rest);
         const delayed = new PassThrough();
         setTimeout(() => original(path, ...rest).pipe(delayed), 900);
         return delayed;
       };
       syncBuiltinESMExports();`,
    )}`;

    for (const quality of [[], ["--draft"]]) {
      const output = join(dir, `out${quality.join("")}.mp4`);
      const result = await reelWith(
        { nodeArgs: ["--import", delaySlowCss] },
        "render",
        dir,
        "-o",
        output,
        "--workers",
        "1",
        ...quality,
      );
      expect(result.code).toBe(0);
      const [r, g, b] = await pixel(await videoFrame(output, 0), 20, 20);
      expect(g).toBeGreaterThan(200);
      expect(r + b).toBeLessThan(60);
    }
  });

  test("relative URLs in module markup and styles resolve against the module directory, whatever their syntax", async () => {
    const png = await solidPng([0, 0, 255]);
    const dir = await project({
      "scene.html": "<p>the parent</p>",
      "scene.js": "export default { duration: 0.1, build() {} };",
      "shared/root.png": png,
      "assets #1/a b.png": png,
      "assets #1/a,b.png": png,
      "assets #1/pic.png": png,
      "assets #1/scene.html": String.raw`
        <svg width="0" height="0"><clipPath id="clip"><rect width="10" height="10"/></clipPath></svg>
        <div class="quoted"></div><div class="upper"></div><div class="escaped"></div>
        <div class="rooted"></div><div class="data"></div><div class="fragment"></div>
        <p class="text"></p>
        <div class="attribute" style="background-image: URL(a\ b.png); content: 'url(x)'"></div>
        <div class="attribute-fragment" style="clip-path: url(#clip)"></div>
        <a class="anchor" href="#top">top</a>
        <img class="set" srcset="data:image/png;base64,AAAA 1x, a,b.png 2x">
        <style>
          .quoted { background-image: url("a b.png"); }
          .upper { background-image: URL(pic.png); }
          .escaped { background-image: url(a\ b.png); }
          .rooted { background-image: url(/shared/root.png); }
          .data { background-image: url(data:image/png;base64,AAAA); }
          .fragment { clip-path: url(#clip); }
          .text::before { content: "url(x)"; }
        </style>`,
      // Throws, and so fails the render, listing every value that differs.
      "assets #1/scene.js": `export default { duration: 0.1, build({ root }) {
        const here = (path) => new URL(path, import.meta.url).href;
        const style = (selector, property, pseudo) =>
          getComputedStyle(root.querySelector(selector), pseudo).getPropertyValue(property);
        const checks = [
          [style(".quoted", "background-image"), 'url("' + here("a b.png") + '")'],
          [style(".upper", "background-image"), 'url("' + here("pic.png") + '")'],
          [style(".escaped", "background-image"), 'url("' + here("a b.png") + '")'],
          [style(".rooted", "background-image"), 'url("' + new URL("/shared/root.png", location.origin).href + '")'],
          [style(".data", "background-image"), 'url("data:image/png;base64,AAAA")'],
          [style(".fragment", "clip-path"), 'url("#clip")'],
          [style(".text", "content", "::before"), '"url(x)"'],
          [style(".attribute", "background-image"), 'url("' + here("a b.png") + '")'],
          [root.querySelector(".attribute").style.getPropertyValue("content"), '"url(x)"'],
          [style(".attribute-fragment", "clip-path"), 'url("#clip")'],
          [root.querySelector(".anchor").getAttribute("href"), "#top"],
          [root.querySelector(".set").getAttribute("srcset"), "data:image/png;base64,AAAA 1x, " + here("a,b.png") + " 2x"],
        ];
        const wrong = checks.filter(([actual, expected]) => actual !== expected);
        if (wrong.length > 0) throw new Error(JSON.stringify(wrong));
      } };`,
    });

    const result = await reel(
      "render",
      join(dir, "assets #1"),
      "-o",
      join(dir, "out.mp4"),
      "--workers",
      "1",
      "--json",
    );

    expect(JSON.parse(result.stdout).findings).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe("module style URLs", () => {
  test("serve a style only from a directory whose scene.html has it, cold or warm", async () => {
    const css = ":host { background: #f00; }";
    const dir = await project({
      "scene.html": "<p></p>",
      "scene.js": "export default { duration: 1, build() {} };",
      "a/scene.html": `<style>${css}</style>`,
      "b/scene.html": "<p>no styles</p>",
    });
    const id = createHash("sha1").update(css).digest("hex");
    const server = await startServer(await locateModule(dir));
    const status = async (module: string) =>
      (await fetch(`${server.origin}/${module}/.reel-style-${id}.css`)).status;

    try {
      const cold = await status("b");
      const owner = await status("a");
      const warm = await status("b");

      expect([cold, owner, warm]).toEqual([404, 200, 404]);
    } finally {
      await server.close();
    }
  });
});
