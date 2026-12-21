import { execFile } from "node:child_process";
import { readdir, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { RENDER_FLAG_HELP } from "../src/render/options.ts";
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

  /** Sets the dialog's fields, renders, and starts the download of a browser without a save picker. */
  async function exportWith(page: Page, fields: Record<string, string>): Promise<void> {
    await page.locator(".export-button").click();
    for (const [field, value] of Object.entries(fields)) {
      const control = page.locator(`.export .${field}`);
      if ((await control.evaluate((node) => node.tagName)) === "SELECT") {
        await control.selectOption(value);
      } else await control.fill(value);
    }
    await page.locator(".export-start").click();
    await page.locator(".export-save").click({ timeout: 60_000 });
    await page.locator(".export .status", { hasText: "Download started" }).waitFor();
  }

  /**
   * A save picker that stands in for the reviewer: it records what it was
   * asked, cancels its first call, and then picks a real file in the page's
   * private storage under the suggested name.
   */
  function picker(): void {
    const calls: unknown[] = [];
    Object.assign(window, {
      pickerCalls: calls,
      showSaveFilePicker: async (options: { suggestedName: string }) => {
        calls.push(options);
        if (calls.length === 1) throw new DOMException("cancelled", "AbortError");
        const storage = await navigator.storage.getDirectory();
        return storage.getFileHandle(options.suggestedName, { create: true });
      },
    });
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

  test("renders first, then streams the file into the one the reviewer picks, as the container the form chose", async () => {
    const page = await open(picker);

    await page.locator(".export-button").click();
    await page.locator(".export .container").selectOption(".mkv");
    await page.locator(".export .quality").selectOption("draft");
    await page.locator(".export .codec").selectOption("av1");
    await page.locator(".export .fps").fill("15");
    await page.locator(".export .range").fill("0-29");
    await page.locator(".export-start").click();
    await page.locator(".export-save").click({ timeout: 60_000 });
    // The reviewer cancels the picker: the rendered file stays to save again.
    await page.locator(".export-save").click();
    await page.locator(".export .status", { hasText: "Saved" }).waitFor();

    expect(await page.locator(".export .status").textContent()).toBe("Saved video.mkv");
    expect(
      await page.evaluate(() => (window as unknown as { pickerCalls: unknown[] }).pickerCalls),
    ).toEqual([
      {
        suggestedName: "video.mkv",
        types: [{ description: "MKV video", accept: { "video/x-matroska": [".mkv"] } }],
      },
      {
        suggestedName: "video.mkv",
        types: [{ description: "MKV video", accept: { "video/x-matroska": [".mkv"] } }],
      },
    ]);
    expect(await page.locator(".export .command").textContent()).toBe(
      "reel render --video video --output=video.mkv --range=0-29 --fps=15 --draft --codec=av1",
    );
    const bytes = await page.evaluate(async () => {
      const file = await (await navigator.storage.getDirectory()).getFileHandle("video.mkv");
      return [...new Uint8Array(await (await file.getFile()).arrayBuffer())];
    });
    const path = join(root, "saved.mkv");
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

  test("keys pressed in the dialog act on it, not on the video behind it", async () => {
    const page = await open();
    await page.locator(".export-button").click();
    await page.locator(".export .range").fill("0-0");
    await page.locator(".export-start").focus();
    await page.keyboard.press("End");
    await page.keyboard.press("c");
    expect(await page.locator(".time").textContent()).toContain("Frame 0 /");
    expect(await page.locator(".comment-pop").count()).toBe(0);
    await page.keyboard.press("Space");
    await page.locator(".export-save").waitFor({ timeout: 60_000 });
    await page.close();
  });

  test("tells the reviewer when the rendered file is gone, without asking for a file", async () => {
    const page = await open(picker);
    await page.locator(".export-button").click();
    await page.locator(".export .range").fill("0-0");
    await page.locator(".export-start").click();
    await page.locator(".export-save").waitFor({ timeout: 60_000 });
    // The server lost the file meanwhile: a newer export pushed it out, or the preview restarted.
    await page.route(`**${EXPORT_PATH}/*`, (route) => route.fulfill({ status: 404 }));

    await page.locator(".export-save").click();

    await page.locator(".export .status", { hasText: "gone" }).waitFor();
    expect(await page.locator(".export .status").textContent()).toBe(
      "The rendered file is gone; export again",
    );
    expect(
      await page.evaluate(() => (window as unknown as { pickerCalls: unknown[] }).pickerCalls),
    ).toEqual([]);
    await page.close();
  });

  test("never asks for a file when the render fails", async () => {
    const page = await open(picker);

    await page.locator(".export-button").click();
    await page.locator(".export .range").fill("0-500");
    await page.locator(".export-start").click();
    await page.locator(".export .status", { hasText: "range" }).waitFor({ timeout: 60_000 });

    expect(await page.locator(".export-save").count()).toBe(0);
    expect(
      await page.evaluate(() => (window as unknown as { pickerCalls: unknown[] }).pickerCalls),
    ).toEqual([]);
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

  test("explains each option on keyboard focus and on hover, with the words of reel render --help", async () => {
    const page = await open();
    await page.locator(".export-button").click();

    // Tab from the field before Capture's label lands on its info icon.
    await page.locator(".export .scale").focus();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(
      "About Capture",
    );
    await page.locator("[data-slot=tooltip-popup]").waitFor();
    expect(await page.locator("[data-slot=tooltip-popup]").textContent()).toBe(
      RENDER_FLAG_HELP.capture,
    );

    // A screen reader reads the text with the icon, without the tooltip.
    const cdp = await page.context().newCDPSession(page);
    const { root: tree } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: tree.nodeId,
      selector: '[aria-label="About Capture"]',
    });
    const { nodes } = await cdp.send("Accessibility.getPartialAXTree", {
      nodeId,
      fetchRelatives: false,
    });
    expect(nodes[0]?.description?.value).toBe(RENDER_FLAG_HELP.capture);

    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "About Frames" }).hover();
    await page.locator("[data-slot=tooltip-popup]", { hasText: RENDER_FLAG_HELP.range }).waitFor();
    await page.close();
  });

  test("says so when the browser refuses to copy the command", async () => {
    const page = await open(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error("permission denied"));
    });
    await page.locator(".export-button").click();
    await page.getByRole("button", { name: "Copy command" }).click();
    await page.getByRole("alert").getByText("Not copied: permission denied").waitFor();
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

  test("answers 403 to a page of the other loopback name than the request's host", async () => {
    const { port } = new URL(preview.origin);
    const post = (host: string, origin: string) =>
      status(
        `http://127.0.0.1:${port}${EXPORT_PATH}`,
        { host, origin, "content-type": "application/json" },
        "POST",
      );

    expect(await post(`127.0.0.1:${port}`, `http://localhost:${port}`)).toBe(403);
    expect(await post(`localhost:${port}`, `http://127.0.0.1:${port}`)).toBe(403);
    // Its own name gets past the origin check, to the missing body.
    expect(await post(`localhost:${port}`, `http://localhost:${port}`)).toBe(400);
  });

  test.each([
    [{ output: "video.mp4", crf: "52" }, "--crf must be at most 51 for h264, got 52"],
    [{ output: "video.mov" }, '--output must end in .mp4 or .mkv, got "video.mov"'],
    [{}, "--output must name an .mp4 or .mkv file"],
    [{ output: "video.mp4", workers: "64" }, "not an export request"],
    [
      { output: "video.mp4", codec: "constructor", preset: "medium" },
      '--codec must be h264 or av1, got "constructor"',
    ],
    // No command line carries a NUL byte, so no render could start.
    [{ output: "video.mp4", scene: "intro\u0000" }, "not an export request"],
  ])("answers bad options %j with 400 and the CLI's message", async (flags, error) => {
    const response = await post({ project: root, video: "video", flags });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
  });

  test("keeps each finished file until the page deletes it, and only the newest three", async () => {
    const flags = { output: "video.mp4", range: "0-0", draft: true };
    const finish = async () => {
      const response = await post({ project: root, video: "video", flags });
      const { url } = JSON.parse((await response.text()).trimEnd().split("\n").at(-1)!) as {
        url: string;
      };
      return `${preview.origin}${url}`;
    };
    const urls = [await finish(), await finish(), await finish(), await finish()];
    const remove = (url: string, origin = preview.origin) =>
      fetch(url, { method: "DELETE", headers: { origin } });

    // The fourth pushed the first out.
    expect((await fetch(urls[0]!)).status).toBe(404);
    // A file is served as often as asked: a cancelled save may try again.
    expect((await fetch(urls[1]!)).status).toBe(200);
    expect((await fetch(urls[1]!)).status).toBe(200);
    expect((await fetch(urls[1]!, { method: "HEAD" })).status).toBe(200);
    expect((await remove(urls[1]!, "http://evil.example")).status).toBe(403);
    expect((await remove(urls[1]!)).status).toBe(204);
    expect((await fetch(urls[1]!, { method: "HEAD" })).status).toBe(404);
    expect((await fetch(urls[2]!)).status).toBe(200);
  });

  test("refuses a second export while one runs, and stops the render and its files when the request closes", async () => {
    const flags = { output: "video.mp4" };
    const abort = new AbortController();
    const response = await post(
      { project: root, video: "video", flags },
      preview.origin,
      abort.signal,
    );
    const reader = response.body!.getReader();
    await reader.read();
    const renders = await exportRenders(preview.child.pid!);
    expect(renders).toHaveLength(1);
    const working = await renderDirs();
    expect(working).toHaveLength(1);
    expect((await post({ project: root, video: "video", flags })).status).toBe(409);

    abort.abort();

    // The slot frees only once the render has exited and removed its files.
    const next = { output: "video.mp4", range: "0-0", draft: true };
    let answer = await post({ project: root, video: "video", flags: next });
    while (answer.status === 409) {
      await new Promise((done) => setTimeout(done, 20));
      answer = await post({ project: root, video: "video", flags: next });
    }
    expect(answer.status).toBe(200);
    expect(() => process.kill(renders[0]!, 0)).toThrow();
    expect(await renderDirs()).not.toContain(working[0]);
    expect(JSON.parse((await answer.text()).trimEnd().split("\n").at(-1)!)).toMatchObject({
      type: "done",
      frames: 1,
    });
  });
});

/** The temporary directories of the renders running now. */
async function renderDirs(): Promise<string[]> {
  return (await readdir(tmpdir())).filter((name) => name.startsWith("reel-render-"));
}

/** The process ids of the renders the preview at `parent` runs for exports. */
async function exportRenders(parent: number): Promise<number[]> {
  const { stdout } = await promisify(execFile)("ps", ["-eo", "pid=,ppid=,args="]);
  return stdout.split("\n").flatMap((line) => {
    const [pid, ppid, ...args] = line.trim().split(/\s+/);
    return Number(ppid) === parent && args.includes("render") ? [Number(pid)] : [];
  });
}
