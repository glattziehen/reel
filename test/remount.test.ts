import { createHash } from "node:crypto";
import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ModuleStyles, startServer, type Server } from "../src/browser/server.ts";
import { rootAt } from "../src/project/paths.ts";
import { locateModule } from "../src/project/config.ts";
import { colourVideo } from "./media.ts";
import { fixture, project } from "./reel.ts";

// The viewer's page (`?live=1`) without `reel watch`: re-mounts are driven
// through `ReelPage.update` directly. Its clock is frozen, so Playwright's
// own polling (rAF or timers in the page) never runs; this polls from Node.
async function booted(page: Page): Promise<void> {
  for (;;) {
    const state = await page.evaluate(() =>
      window.__reel !== undefined ? "ready" : JSON.stringify(window.__reelFindings ?? null),
    );
    if (state === "ready") return;
    if (state !== "null") throw new Error(state);
    await new Promise((done) => setTimeout(done, 20));
  }
}

describe("the viewer's page", () => {
  let server: Server;
  const browser = chromium.launch();

  beforeAll(async () => {
    // `a` lasts 1 s and mounts `b` for 3 s, so `b` outlives its parent; `c` follows.
    const dir = await project({
      "scene.html":
        '<reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="c"></reel-scene></reel-sequence>',
      "scene.js": "export default { build() {} };",
      "a/scene.html": '<reel-scene src="/b"></reel-scene>',
      "a/scene.js": "export default { duration: 1, build() {} };",
      "b/scene.html":
        '<style>@font-face { font-family: Loma; src: url("loma.otf"); } p { font-family: Loma; }</style><p>b</p><video src="clip.mp4"></video>',
      "b/scene.js": `export default {
  duration: 3,
  build({ q, tl, gsap }) {
    tl.to(q("p"), { x: 10, duration: 3 });
    window.timelines = () => gsap.globalTimeline.getChildren(false, false, true).length;
  },
};`,
      "c/scene.html": "<p>c</p>",
      "c/scene.js": "export default { duration: 1, build() {} };",
    });
    await copyFile(join(fixture("fonts"), "loma.otf"), join(dir, "b/loma.otf"));
    await colourVideo(join(dir, "b/clip.mp4"), { frames: 40, size: "64x36", pts: "N/10" });
    server = await startServer(await locateModule(dir));
  });

  afterAll(async () => {
    await (await browser).close();
    await server.close();
  });

  async function open(): Promise<Page> {
    const page = await (await browser).newPage();
    await page.goto(`${server.pageUrl}?live=1`);
    await booted(page);
    return page;
  }

  test("stops a nested video when an ancestor hides, and every video when playback pauses", async () => {
    const page = await open();
    const paused = () =>
      page.evaluate(() => (window.__reel!.resolve("b", "video")[0] as HTMLVideoElement).paused);
    await page.evaluate(async () => {
      window.__reel!.setPlaying(true);
      await window.__reel!.seek(0.5);
    });
    expect(await paused()).toBe(false);
    // `a` hides at 1 s; `b` below it is no longer seeked.
    await page.evaluate(() => window.__reel!.seek(1.5));
    expect(await paused()).toBe(true);
    await page.evaluate(() => window.__reel!.seek(0.5));
    expect(await paused()).toBe(false);
    await page.evaluate(() => window.__reel!.setPlaying(false));
    expect(await paused()).toBe(true);
    await page.close();
  });

  test("re-mounting a module fifty times holds no more than a fresh load", async () => {
    const page = await open();
    const cdp = await page.context().newCDPSession(page);
    const counts = async () => {
      await cdp.send("HeapProfiler.collectGarbage");
      const dom = await cdp.send("Memory.getDOMCounters");
      const heap = await cdp.send("Runtime.getHeapUsage");
      const inPage = await page.evaluate(() => ({
        fontRules: document.adoptedStyleSheets.reduce(
          (sum, sheet) => sum + sheet.cssRules.length,
          0,
        ),
        documentSheets: document.adoptedStyleSheets.length,
        timelines: (window as unknown as { timelines(): number }).timelines(),
        mounts: window.__reel!.modules.length,
        media: window.__reel!.media.length,
      }));
      return { ...inPage, nodes: dom.nodes, listeners: dom.jsEventListeners, heap: heap.usedSize };
    };
    await page.evaluate(() => window.__reel!.seek(0.5));
    const fresh = await counts();
    for (let version = 1; version <= 50; version++) {
      await page.evaluate(async (v) => {
        await window.__reel!.update(["a"], v);
        await window.__reel!.seek(0.5);
      }, version);
    }
    const after = await counts();
    console.log(
      `remount: fresh ${JSON.stringify(fresh)}, after 50 re-mounts ${JSON.stringify(after)}`,
    );
    const { heap: freshHeap, nodes: freshNodes, ...freshRest } = fresh;
    const { heap, nodes, ...rest } = after;
    expect(rest).toEqual(freshRest);
    // Nodes and heap are what the collector has not yet taken back; a leak grows with each re-mount.
    expect(nodes).toBeLessThan(freshNodes + 50);
    expect(heap - freshHeap).toBeLessThan(2_000_000);
    await page.close();
  });
});

describe("the server's module styles", () => {
  test("keep only the styles each scene.html holds now", async () => {
    const dir = await project({ "m/scene.html": "<style>.a{}</style><style>.b{}</style>" });
    const id = (css: string) => createHash("sha1").update(css).digest("hex");
    const styles = new ModuleStyles();
    const root = await rootAt(dir);
    expect(await styles.find(root, "/m", id(".a{}"))).toBe(".a{}");
    for (let i = 0; i < 10; i++) {
      await writeFile(join(dir, "m/scene.html"), `<style>.v${i}{}</style><style>.b{}</style>`);
      expect(await styles.find(root, "/m", id(`.v${i}{}`))).toBe(`.v${i}{}`);
    }
    expect(await styles.size()).toBe(2);
  });
});
