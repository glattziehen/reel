import { realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { CHUNKS_PATH, EXPORT_PATH } from "../src/viewer/protocol.ts";
import { startPreview, status, type Preview } from "./preview.ts";
import { fixtureProject, probe } from "./reel.ts";

describe("reel preview: export", () => {
  let root: string;
  let preview: Preview;
  let browser: Browser;

  /** POSTs an export as the viewer's own page would; `origin` stands in for another site's. */
  const post = (body: unknown, origin = preview.origin, signal?: AbortSignal) =>
    fetch(`${preview.origin}${EXPORT_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });

  /** A viewer page; without drafts, whose renders would compete with the export's. */
  async function open(init?: () => void): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    if (init !== undefined) await page.addInitScript(init);
    await page.route(`**${CHUNKS_PATH}`, (route) => route.fulfill({ status: 204 }));
    await page.goto(preview.url);
    await page.waitForFunction(() => document.querySelector(".time")?.textContent?.includes("79"));
    return page;
  }

  /** Sets the dialog's fields, then starts the export and waits until it has saved. */
  async function exportWith(page: Page, fields: Record<string, string>): Promise<void> {
    await page.locator(".export-button").click();
    for (const [field, value] of Object.entries(fields)) {
      const control = page.locator(`.export .${field}`);
      if ((await control.evaluate((node) => node.tagName)) === "SELECT") {
        await control.selectOption(value);
      } else await control.fill(value);
    }
    await page.locator(".export-start").click();
    await page.locator(".export .status", { hasText: "Saved" }).waitFor({ timeout: 60_000 });
  }

  beforeAll(async () => {
    root = await realpath(await fixtureProject("preview"));
    preview = await startPreview(root);
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    await preview?.stop();
  });

  test("streams the render into the file the reviewer picks, its container from the picked name", async () => {
    // The picker stands in for the reviewer, who renames the suggestion to .mkv; the file is a real one in the page's private storage.
    const page = await open(() => {
      Object.assign(window, {
        showSaveFilePicker: async () =>
          (await navigator.storage.getDirectory()).getFileHandle("picked.mkv", { create: true }),
      });
    });

    await exportWith(page, {
      quality: "draft",
      codec: "av1",
      fps: "15",
      range: "0-29",
    });

    expect(await page.locator(".export .status").textContent()).toMatch(
      /^Saved picked\.mkv: 15 frames at 15 fps/,
    );
    const bytes = await page.evaluate(async () => {
      const file = await (await navigator.storage.getDirectory()).getFileHandle("picked.mkv");
      return [...new Uint8Array(await (await file.getFile()).arrayBuffer())];
    });
    const path = join(root, "picked.mkv");
    await writeFile(path, Buffer.from(bytes));
    // Matroska's EBML header.
    expect(Buffer.from(bytes.slice(0, 4)).toString("hex")).toBe("1a45dfa3");
    expect(await probe(path)).toEqual({
      codec: "av1",
      fps: "15/1",
      frames: 15,
      width: 160,
      height: 90,
    });
    await page.close();
  });

  test("downloads the file in a browser without a save picker", async () => {
    const page = await open(() => {
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    });

    const download = page.waitForEvent("download");
    await exportWith(page, { scene: "intro" });

    expect((await download).suggestedFilename()).toBe("video.mp4");
    const path = join(root, "downloaded.mp4");
    await (await download).saveAs(path);
    expect(await probe(path)).toEqual({
      codec: "h264",
      fps: "30/1",
      frames: 30,
      width: 320,
      height: 180,
    });
    // The dialog shows the command that writes the same file.
    expect(await page.locator(".export .command").textContent()).toBe(
      "reel render --video video --output=video.mp4 --scene=intro",
    );
    await page.close();
  });

  test("answers another origin with 403", async () => {
    const flags = { output: "video.mp4" };
    expect(
      await status(
        `${preview.origin}${EXPORT_PATH}`,
        { origin: "http://evil.example", "content-type": "application/json" },
        "POST",
      ),
    ).toBe(403);
    expect(
      (await post({ project: root, video: "video", flags }, "http://evil.example")).status,
    ).toBe(403);
  });

  test.each([
    [{ output: "video.mp4", crf: "52" }, "--crf must be at most 51 for h264, got 52"],
    [{ output: "video.mov" }, '--output must end in .mp4 or .mkv, got "video.mov"'],
    [{}, "--output must name an .mp4 or .mkv file"],
    [{ output: "video.mp4", workers: "64" }, "not an export request"],
  ])("answers bad options %j with 400 and the CLI's message", async (flags, error) => {
    const response = await post({ project: root, video: "video", flags });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
  });

  test("stops the render when the request closes, and takes the next export at once", async () => {
    const abort = new AbortController();
    const response = await post(
      { project: root, video: "video", flags: { output: "video.mp4" } },
      preview.origin,
      abort.signal,
    );
    const reader = response.body!.getReader();
    await reader.read();
    abort.abort();

    // The server takes the next only once the cancelled render has exited.
    const flags = { output: "video.mp4", range: "0-0", draft: true };
    let next = await post({ project: root, video: "video", flags });
    while (next.status === 409) {
      await new Promise((done) => setTimeout(done, 50));
      next = await post({ project: root, video: "video", flags });
    }
    expect(next.status).toBe(200);
    const lines = (await next.text()).trimEnd().split("\n");
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ type: "done", frames: 1 });
  });
});
