import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Frame, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { copyFixture, startWatch, type Watching } from "./watch.ts";

// One `reel watch` and one viewer for every test: each test leaves the
// project as it found it.
describe("the live viewer", () => {
  let dir: string;
  let watching: Watching;
  let browser: Browser;
  let page: Page;
  const composition = (): Frame => page.frames().find((frame) => frame !== page.mainFrame())!;
  const time = () => page.locator(".time").textContent();
  // Waits on the viewer's state, bounded only by the test's timeout: how
  // fast an update lands is measured where it matters, not assumed here.
  const showsTime = (text: string) =>
    page.waitForFunction(
      (part) => document.querySelector(".time")?.textContent?.includes(part) ?? false,
      text,
    );

  /** Saves `file` with `edit` applied and resolves when the open viewer shows the change, with the latency. */
  async function save(file: string, edit: (source: string) => string): Promise<number> {
    const path = join(dir, file);
    const before = Date.now();
    await writeFile(path, edit(await readFile(path, "utf8")));
    await page.waitForFunction((at) => Number(document.body.dataset["updated"] ?? 0) > at, before);
    return Number(await page.evaluate(() => document.body.dataset["updated"])) - before;
  }

  beforeAll(async () => {
    dir = await copyFixture("viewer");
    watching = await startWatch(dir, "--workers", "2");
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(watching.url);
    await page.waitForFunction(() =>
      document.querySelector(".time")?.textContent?.includes("0:06.70"),
    );
  });

  afterAll(async () => {
    await browser?.close();
    await watching?.stop();
  });

  test("editing one module updates the open viewer in place, at the same time", async () => {
    // Frame 15 lies in the first chapter.
    for (let i = 0; i < 15; i++) await page.keyboard.press("ArrowRight");
    expect(await time()).toContain("f15");
    await page.evaluate(() => ((window as { stayed?: boolean }).stayed = true));
    const title = () =>
      composition().evaluate(
        () => window.__reel!.resolve("chapters/01-title", ".title")[0]!.textContent,
      );

    const latencies: number[] = [];
    for (const word of ["Annual", "Monthly", "Quarterly"]) {
      latencies.push(
        await save("chapters/01-title/scene.html", (source) =>
          source.replace(/>\w+ report</, `>${word} report<`),
        ),
      );
      expect(await title()).toBe(`${word} report`);
    }
    // A longer chapter moves every later one, and the root with them.
    latencies.push(
      await save("chapters/01-title/scene.js", (source) =>
        source.replace("duration: 2", "duration: 3"),
      ),
    );
    expect(await composition().evaluate(() => window.__reel!.duration)).toBeCloseTo(7.7, 5);
    expect(await time()).toBe("0:00.50 / 0:07.70 · f15");
    latencies.push(
      await save("chapters/01-title/scene.js", (source) =>
        source.replace("duration: 3", "duration: 2"),
      ),
    );
    expect(await page.evaluate(() => (window as { stayed?: boolean }).stayed)).toBe(true);
    console.log(
      `viewer: update on screen ${latencies.map((ms) => ms.toFixed(0)).join(", ")} ms after each save`,
    );
    expect(Math.min(...latencies)).toBeLessThan(200);
  });

  test("a module that fails to mount shows its error, and the next save recovers it", async () => {
    const file = "chapters/02-chart/scene.js";
    const source = await readFile(join(dir, file), "utf8");
    await save(file, () =>
      source.replace(
        "build({ q, tl }) {",
        'build() { throw new Error("no data"); },\n  x({ q, tl }) {',
      ),
    );
    await page.locator(".stage-error").waitFor();
    expect(await page.locator(".stage-error").textContent()).toContain("build threw: no data");
    await save(file, () => source);
    await page.locator(".stage-error").waitFor({ state: "hidden" });
    expect(await page.evaluate(() => (window as { stayed?: boolean }).stayed)).toBe(true);
  });

  test("removing a module that does not mount drops its error", async () => {
    const chapter = join(dir, "chapters/03-outro/scene.html");
    const root = join(dir, "scene.html");
    const markup = await readFile(root, "utf8");
    await rename(chapter, `${chapter}.away`);
    try {
      await page.locator(".stage-error").waitFor();
      await save("scene.html", (source) =>
        source.replace('  <reel-scene src="chapters/03-outro"></reel-scene>\n', ""),
      );
      // `save` returns on any update after the write, which can be the
      // rename's own; the root's update and its batches follow.
      await page.locator(".stage-error").waitFor({ state: "hidden" });
      await page.waitForFunction(() =>
        [...document.querySelectorAll(".finding")].every(
          (finding) => !finding.textContent!.includes("03-outro"),
        ),
      );
    } finally {
      // Restored even when the test fails, so the next tests see the fixture.
      await rename(`${chapter}.away`, chapter);
      await save("scene.html", () => markup);
    }
  });

  test("clicking a finding seeks to its time and outlines its module", async () => {
    // The chart's determinism finding from the chart's own check: its times
    // move by the chart's start in the root, and its file names the chart.
    const finding = page
      .locator('.finding[data-code="nondeterministic_frame"]', {
        hasText: "chapters/02-chart/scene.js",
      })
      .first();
    await finding.waitFor({ timeout: 60_000 });
    const at = (await finding.locator(".finding-time").textContent())!.split("–")[0]!;
    expect(Number(at)).toBeGreaterThan(2);
    await finding.click();
    await showsTime(`0:${Number(at).toFixed(2).padStart(5, "0")} /`);
    // The chart's host, measured in the composition's document: the whole canvas.
    const widths = await page
      .locator(".stage-mark")
      .evaluateAll((marks) => marks.map((mark) => (mark as HTMLElement).offsetWidth));
    expect(Math.max(...widths)).toBeGreaterThanOrEqual(640);
  });

  test("scrubbing draws each new frame before the next display frame", async () => {
    // Every seek the viewer asks of the page, timed in the page.
    await composition().evaluate(() => {
      const reel = window.__reel!;
      const seek = reel.seek.bind(reel);
      const times: number[] = [];
      const asked: number[] = [];
      Object.assign(window, { seekTimes: times, asked });
      // The page's own clock stands still, as in capture; the viewer's runs.
      const clock = window.parent.performance;
      reel.seek = async (t) => {
        const started = clock.now();
        asked.push(t);
        await seek(t);
        times.push(clock.now() - started);
      };
    });
    const box = (await page.locator(".timeline").boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + 30);
    await page.mouse.down();
    for (let x = 2; x < box.width; x += box.width / 70)
      await page.mouse.move(box.x + x, box.y + 30);
    await page.mouse.up();
    const times = (
      await composition().evaluate(() => (window as { seekTimes?: number[] }).seekTimes!)
    ).sort((a, b) => a - b);
    const at = (q: number) => times[Math.min(times.length - 1, Math.floor(q * times.length))]!;
    console.log(
      `viewer: ${times.length} scrub seeks, median ${at(0.5).toFixed(2)} ms, p95 ${at(0.95).toFixed(2)} ms, max ${times.at(-1)!.toFixed(2)} ms`,
    );
    expect(times.length).toBeGreaterThan(50);
    expect(at(0.95)).toBeLessThan(16);
    // Paused, every seek is a frame the render encodes.
    const asked = await composition().evaluate(() => (window as { asked?: number[] }).asked!);
    expect(asked.filter((t) => Math.round(t * 30) / 30 !== t)).toEqual([]);
  });

  test("a draft render of the selected module plays in the viewer", async () => {
    await page.locator(".picker").selectOption("chapters/03-outro");
    await showsTime("/ 0:02.00");
    const started = Date.now();
    await page.locator("button", { hasText: "Draft render" }).click();
    const video = page.locator(".draft-video");
    await video.waitFor({ state: "visible", timeout: 60_000 });
    await page.waitForFunction(() => {
      const element = document.querySelector<HTMLVideoElement>(".draft-video")!;
      return element.readyState >= 2 && element.currentTime > 0;
    });
    console.log(`viewer: draft render playing ${Date.now() - started} ms after the click`);
    expect(await video.evaluate((element: HTMLVideoElement) => element.duration)).toBeCloseTo(2, 1);
    expect(
      await video.evaluate((element: HTMLVideoElement) => [
        element.videoWidth,
        element.videoHeight,
      ]),
    ).toEqual([320, 180]);
  });

  test("a reload comes back to the same frame", async () => {
    await page.locator(".picker").selectOption("");
    await showsTime("/ 0:06.70");
    await page.keyboard.press("ArrowRight");
    await showsTime("f1");
    await page.waitForFunction(() => location.hash.includes("f=1"));
    await page.reload();
    await showsTime("0:00.03 / 0:06.70 · f1");
  });
});
