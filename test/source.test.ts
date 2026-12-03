import { expect, test } from "vitest";
import { chromium } from "playwright";
import { startServer } from "../src/browser/server.ts";
import { fixtureProject } from "./reel.ts";

test("every host element, and each Clip, carries its JSX file and line", async () => {
  const root = await fixtureProject("two-clips");
  const server = await startServer(root);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`${server.pageUrl}?video=video`);
    await page.waitForFunction(() => window.__reel !== undefined);

    const sources = await page.evaluate(() =>
      [...document.querySelectorAll("#reel-root *")].map(
        (element) => `${element.tagName.toLowerCase()} ${element.getAttribute("data-reel-src")}`,
      ),
    );

    expect(sources).toEqual([
      "div src/video.tsx:8",
      "div src/video.tsx:10",
      "div src/scenes/intro.tsx:7",
      "h1 src/scenes/intro.tsx:8",
      "div src/scenes/intro.tsx:9",
      "div src/video.tsx:13",
      "canvas src/scenes/chart.tsx:20",
    ]);
  } finally {
    await browser.close();
    await server.close();
  }
});
