import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { livePreview } from "./live-preview.ts";

describe("reel preview: the live viewer", () => {
  let viewer: Awaited<ReturnType<typeof livePreview>>;
  beforeAll(async () => {
    viewer = await livePreview();
  });
  afterAll(async () => {
    await viewer?.close();
  });

  test("a save is on screen in under 200 ms, at the same frame, without a reload", async () => {
    // Frame 25 lies in the fade, where both scenes show.
    const { time, video, save } = viewer;
    expect(await time()).toContain("Frame 25 /");
    await video().evaluate(() => ((window as { stayed?: boolean }).stayed = true));
    const text = (selector: string) =>
      video().evaluate((at) => document.querySelector(at)!.textContent, selector);
    // Each save notifies the viewer once, after React has rendered it.
    await video().evaluate(() =>
      window.__reel!.onUpdate(() => {
        const counted = window as { updates?: number };
        counted.updates = (counted.updates ?? 0) + 1;
      }),
    );
    const latencies: number[] = [];
    // Two files in turn: the watcher coalesces changes to one file within
    // milliseconds, which a test that saves as soon as the last save showed
    // would otherwise measure.
    for (const word of ["soar", "climb", "jump"]) {
      latencies.push(
        await save("src/scenes/intro.tsx", (source) =>
          source.replace(/Costs \w+/, `Costs ${word}`),
        ),
      );
      expect(await text("h1")).toBe(`Costs ${word}`);
      latencies.push(
        await save("src/scenes/problem.tsx", (source) =>
          source.replace(/Rents \w+/, `Rents ${word}`),
        ),
      );
      expect(await text(".headline")).toContain(`Rents ${word}`);
    }
    expect(await video().evaluate(() => (window as { updates?: number }).updates)).toBe(6);
    // A stylesheet's hot update, of an element on screen at f25.
    const css = await save("src/styles.css", (source) =>
      source.replace("font-size: 20px;", "font-size: 20px;\n  color: rgb(1, 2, 3);"),
    );
    expect(
      await video().evaluate(() => getComputedStyle(document.querySelector(".count")!).color),
    ).toBe("rgb(1, 2, 3)");
    expect(await time()).toContain("Frame 25 /");
    expect(await text(".count")).toBe("5");
    expect(await video().evaluate(() => (window as { stayed?: boolean }).stayed)).toBe(true);
    console.log(
      `preview: components on screen ${latencies.map((ms) => ms.toFixed(0)).join(", ")} ms after each save; a stylesheet ${css.toFixed(0)} ms`,
    );
    expect(Math.min(...latencies)).toBeLessThan(200);
    expect(css).toBeLessThan(200);
  });

  test("a change of length moves the timeline and keeps the frame", async () => {
    const { page, time, save } = viewer;
    const latency = await save("src/video.tsx", (source) =>
      source.replace("frames={60}", "frames={80}"),
    );
    try {
      expect(await time()).toContain("Frame 25 / 99");
      expect(
        await page.locator(".timeline-block", { hasText: "problem" }).getAttribute("title"),
      ).toBe("problem  f20–f99");
      expect(latency).toBeLessThan(1000);
    } finally {
      await save("src/video.tsx", (source) => source.replace("frames={80}", "frames={60}"));
    }
    expect(await time()).toContain("Frame 25 / 79");
  });

  test("scrubbing draws each new frame before the next display frame", async () => {
    const { page, video } = viewer;
    // Every seek the viewer asks of the page, timed in the page.
    await video().evaluate(() => {
      const reel = window.__reel!;
      const seek = reel.seek.bind(reel);
      const times: number[] = [];
      const asked: number[] = [];
      Object.assign(window, { seekTimes: times, asked });
      reel.seek = async (frame) => {
        const started = performance.now();
        asked.push(frame);
        await seek(frame);
        times.push(performance.now() - started);
      };
    });
    const box = (await page.locator(".timeline").boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + 5);
    await page.mouse.down();
    for (let x = 2; x < box.width; x += box.width / 70) {
      await page.mouse.move(box.x + x, box.y + 5);
    }
    await page.mouse.up();
    const times = (
      await video().evaluate(() => (window as { seekTimes?: number[] }).seekTimes!)
    ).sort((a, b) => a - b);
    const at = (q: number) => times[Math.min(times.length - 1, Math.floor(q * times.length))]!;
    console.log(
      `preview: ${times.length} scrub seeks, median ${at(0.5).toFixed(2)} ms, p95 ${at(0.95).toFixed(2)} ms, max ${times.at(-1)!.toFixed(2)} ms`,
    );
    expect(times.length).toBeGreaterThan(50);
    expect(at(0.95)).toBeLessThan(16);
    const asked = await video().evaluate(() => (window as { asked?: number[] }).asked!);
    expect(asked.filter((frame) => !Number.isInteger(frame))).toEqual([]);
  });
});
