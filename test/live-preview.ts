import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page, type Frame } from "playwright";
import { expect } from "vitest";
import { CHUNKS_PATH } from "../src/viewer/protocol.ts";
import { startPreview } from "./preview.ts";
import { fixtureProject } from "./reel.ts";

export async function livePreview() {
  const root = await fixtureProject("preview");
  const preview = await startPreview(root);
  try {
    const browser = await chromium.launch();
    try {
      const page: Page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const video = (): Frame => page.frames().find((frame) => frame !== page.mainFrame())!;
      const time = async () => (await page.locator(".time").textContent())!;
      const showsTime = (text: string) =>
        page.waitForFunction(
          (part) => document.querySelector(".time")?.textContent?.includes(part) ?? false,
          text,
        );

      /** Saves `file` with `edit` applied and resolves when the viewer shows the change, with the latency. */
      async function save(file: string, edit: (source: string) => string): Promise<number> {
        const path = join(root, file);
        const source = await readFile(path, "utf8");
        const next = edit(source);
        expect(next).not.toBe(source);
        const before = Date.now();
        await writeFile(path, next);
        await page.waitForFunction(
          (at) => Number(document.body.dataset["updated"] ?? 0) > at,
          before,
        );
        return Number(await page.evaluate(() => document.body.dataset["updated"])) - before;
      }

      // A draft would cover the live page and compete with hot updates for CPU.
      await page.route(`**${CHUNKS_PATH}`, (route) => route.fulfill({ status: 204 }));
      await page.goto(`${preview.url}#f=25`);
      await showsTime("Frame 25 / 79");
      return {
        root,
        page,
        video,
        time,
        showsTime,
        save,
        async close() {
          await browser.close();
          await preview.stop();
        },
      };
    } catch (error) {
      await browser.close();
      throw error;
    }
  } catch (error) {
    await preview.stop();
    throw error;
  }
}
