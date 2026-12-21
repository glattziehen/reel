import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { describe, expect, test } from "vitest";
import { RATE, writeWav } from "./audio.ts";
import { allDraftsReady, choose, startPreview } from "./preview.ts";
import { fixtureProject } from "./reel.ts";

describe("reel preview: background drafts", () => {
  test("an edit makes exactly the chunks that show it stale, and they render again", async () => {
    const root = await fixtureProject("preview-drafts");
    await mkdir(join(root, "public"));
    const tone = (seconds: number) =>
      new Float32Array(Math.round(seconds * RATE)).map(
        (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE),
      );
    await writeWav(join(root, "public", "b.wav"), tone(1));
    await writeWav(join(root, "public", "c.wav"), tone(1));
    const preview = await startPreview(root);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(preview.url);
      await allDraftsReady(page);
      const edit = async (file: string, change: () => Promise<void>, stale: string[]) => {
        // Snapshot the first update before a fast render can turn a chunk ready again.
        const first = await page.evaluateHandle(() => {
          const states: string[] = [];
          const observer = new MutationObserver(() => {
            const chunks = document.querySelectorAll<HTMLElement>(".timeline-chunk");
            const current = Array.from(chunks, (chunk) => chunk.dataset["state"]!);
            if (current.length !== 3 || current.every((state) => state === "ready")) return;
            states.push(...current);
            observer.disconnect();
          });
          observer.observe(document.body, {
            subtree: true,
            attributes: true,
            attributeFilter: ["data-state"],
            childList: true,
          });
          return states;
        });
        await change();
        await page.waitForFunction((states) => states.length > 0, first);
        const now = await first.jsonValue();
        await first.dispose();
        expect(
          ["a", "b", "c"].filter((_, i) => now[i] !== "ready"),
          file,
        ).toEqual(stale);
        await allDraftsReady(page);
      };
      const replace = (file: string, from: string, to: string) => async () => {
        const path = join(root, file);
        await writeFile(path, (await readFile(path, "utf8")).replace(from, to));
      };
      await edit("src/a.tsx", replace("src/a.tsx", "title", "title big"), ["a"]);
      await edit("src/shared.ts", replace("src/shared.ts", "scene", "Scene"), ["a", "c"]);
      // b shows in c's chunk too, under c's fade.
      await edit("public/b.wav", () => writeWav(join(root, "public", "b.wav"), tone(0.5)), [
        "b",
        "c",
      ]);
      // Named by no source, placed by the page in c.
      await edit("public/c.wav", () => writeWav(join(root, "public", "c.wav"), tone(0.5)), ["c"]);
      // Drawn outside every clip, so over all of them.
      await edit("src/bar.tsx", replace("src/bar.tsx", "50%", "60%"), ["a", "b", "c"]);
      await edit("src/styles.css", replace("src/styles.css", "#333", "#444"), ["a", "b", "c"]);

      // Drafts play at the size chosen: half the video's by default, its own on request.
      const shownWidth = async () => {
        await page.locator(".play").click();
        const width = await page.waitForFunction(() => {
          const shown = Array.from(
            document.querySelectorAll<HTMLVideoElement>(".stage-draft"),
          ).find((one) => !one.hidden && one.videoWidth > 0);
          return shown?.videoWidth;
        });
        await page.locator(".play").click();
        return width.jsonValue();
      };
      expect(await shownWidth()).toBe(160);
      await page.keyboard.press("Home");
      await edit("draft size", () => choose(page, "select.draft-size", "1"), ["a", "b", "c"]);
      expect(await shownWidth()).toBe(320);
    } finally {
      await browser.close();
      await preview.stop();
    }
  });
});
