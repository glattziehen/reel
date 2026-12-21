import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium, type Browser, type Frame, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startServer } from "../src/browser/server.ts";
import { projectPort } from "../src/cli/commands/preview.ts";
import { CHUNKS_PATH } from "../src/viewer/protocol.ts";
import { RATE, writeWav } from "./audio.ts";
import { fileSecond, recordSound, waitForDecoded, watchPlayback, type Scheduled } from "./sound.ts";
import { colourVideo, nearest, solidGif } from "./media.ts";
import { cli, fixtureProject, pixel, reelIn, withWorkers } from "./reel.ts";

/** A running `reel preview --json` in `root`. */
type Preview = {
  url: string;
  origin: string;
  child: ChildProcess;
  /** Resolves once the command has written `text` to stderr. */
  stderr(text: string): Promise<void>;
  stop(): Promise<number | null>;
};

async function startPreview(root: string, ...args: string[]): Promise<Preview> {
  const child = spawn(process.execPath, [cli, "preview", "--json", ...args], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let errors = "";
  child.stderr!.on("data", (chunk: Buffer) => {
    errors += chunk.toString();
    process.stderr.write(chunk);
  });
  const exited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  const line = await new Promise<string>((done, fail) => {
    createInterface({ input: child.stdout! }).once("line", done);
    void exited.then((code) => fail(new Error(`reel preview exited with ${code}`)));
  });
  const url = (JSON.parse(line) as { viewer: string }).viewer;
  return {
    url,
    origin: new URL(url).origin,
    child,
    async stderr(text) {
      while (!errors.includes(text)) {
        await new Promise((done) => child.stderr!.once("data", done));
      }
    },
    async stop() {
      child.kill("SIGTERM");
      return exited;
    },
  };
}

/** Picks `value` in a preview setting's `select`, which shows only while the settings are open. */
async function choose(page: Page, select: string, value: string): Promise<void> {
  await page.locator(".settings-button").click();
  await page.locator(select).selectOption(value);
  await page.keyboard.press("Escape");
  await page.locator(".settings").waitFor({ state: "hidden" });
}

/** Sets the preview's speed on its slider, which shows only while the settings are open. */
async function setSpeed(page: Page, speed: number): Promise<void> {
  await page.locator(".settings-button").click();
  await page.locator("input.speed").fill(String(speed));
  await page.keyboard.press("Escape");
  await page.locator(".settings").waitFor({ state: "hidden" });
}

/** The status of a raw HTTP request, with headers fetch() would not send. */
function status(url: string, headers: Record<string, string>, method = "GET"): Promise<number> {
  return new Promise((done, fail) => {
    const sent = request(url, { method, headers }, (response) => {
      response.resume();
      done(response.statusCode!);
    });
    sent.on("error", fail);
    sent.end();
  });
}

/** Whether the server completes a WebSocket handshake at `path`; it destroys the socket otherwise. */
function upgrades(origin: string, path: string, headers: Record<string, string>): Promise<boolean> {
  return new Promise((done) => {
    const sent = request(`${origin}${path}`, {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        ...headers,
      },
    });
    sent.on("upgrade", (_, socket) => {
      socket.destroy();
      done(true);
    });
    sent.on("response", () => done(false));
    sent.on("error", () => done(false));
    sent.end();
  });
}

describe("reel preview: the server", () => {
  let root: string;
  let preview: Preview;

  beforeAll(async () => {
    // As the server names it, symlinks resolved: a comment change must name it.
    root = await realpath(await fixtureProject("preview"));
    preview = await startPreview(root);
  });

  afterAll(async () => {
    await preview?.stop();
  });

  test("serves the viewer on loopback and answers only requests addressed to it", async () => {
    expect(preview.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/__reel\/viewer\/$/);
    const root = await fetch(`${preview.origin}/`, { redirect: "manual" });
    expect(root.status).toBe(302);
    expect(root.headers.get("location")).toBe("/__reel/viewer/");
    expect((await fetch(preview.url)).status).toBe(200);
    // A page on another site reaching the port through a rebound DNS name.
    expect(await status(preview.url, { host: "evil.example" })).toBe(403);
    // The live page may load nothing from other hosts.
    const page = await fetch(`${preview.origin}/__reel/page?video=video`);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
    // Only the viewer may frame the page, and nothing may frame the viewer.
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    const viewer = await fetch(preview.url);
    expect(viewer.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
  });

  test("lets no other origin read the project, nor open an editor", async () => {
    // Vite answers other origins' reads by default; another port of localhost is another site.
    const read = await fetch(`${preview.origin}/src/video.tsx`, {
      headers: { origin: "http://localhost:1" },
    });
    expect(read.status).toBe(200);
    expect(read.headers.get("access-control-allow-origin")).toBeNull();
    // Vite's editor launcher takes a file from its query and starts a program.
    // Gone from Vite's middleware, in every case of its route, here and in capture.
    const capture = await startServer(await fixtureProject("preview"));
    try {
      for (const origin of [preview.origin, capture.origin]) {
        for (const route of ["/__open-in-editor", "/__OPEN-in-Editor", "/__open-in-editor/"]) {
          const answer = await fetch(`${origin}${route}?file=src/video.tsx`);
          expect(answer.status, `${origin}${route}`).toBe(404);
        }
      }
    } finally {
      await capture.close();
    }
  });

  test("accepts WebSockets and comment changes only from its own origin", async () => {
    const own = { origin: preview.origin };
    const other = { origin: "http://evil.example" };
    expect(await upgrades(preview.origin, "/__reel/socket", own)).toBe(true);
    expect(await upgrades(preview.origin, "/__reel/socket", other)).toBe(false);
    expect(await upgrades(preview.origin, "/__reel/socket", {})).toBe(false);
    // Vite's own socket for hot updates, behind the same check.
    const hmr = { "sec-websocket-protocol": "vite-hmr" };
    expect(await upgrades(preview.origin, "/", { ...hmr, ...other })).toBe(false);
    expect(await upgrades(preview.origin, "/", { ...hmr, ...own, host: "evil.example" })).toBe(
      false,
    );
    const json = { "content-type": "application/json" };
    expect(await status(`${preview.origin}/__reel/comments`, { ...json, ...other }, "POST")).toBe(
      403,
    );
    const malformed = await fetch(`${preview.origin}/__reel/comments`, {
      method: "POST",
      headers: { ...json, ...own },
      body: JSON.stringify({ change: { op: "remove", ids: ["1"] } }),
    });
    expect(malformed.status).toBe(400);
  });

  test("the comments' endpoint reads its body as bytes, up to a megabyte", async () => {
    /** Posts `body` in two chunks split at byte `at`; resolves to the status. */
    const post = (body: Buffer, at: number) =>
      new Promise<number>((done, fail) => {
        const sent = request(
          `${preview.origin}/__reel/comments`,
          {
            method: "POST",
            headers: { "content-type": "application/json", origin: preview.origin },
          },
          (response) => {
            response.resume();
            done(response.statusCode!);
          },
        );
        sent.on("error", fail);
        sent.write(body.subarray(0, at));
        setTimeout(() => sent.end(body.subarray(at)), 20);
      });
    const comment = {
      frame: 0,
      targets: [
        {
          source: "src/video.tsx:1",
          label: "the whole frame",
          text: "",
          box: { x: 0, y: 0, w: 320, h: 180 },
        },
      ],
      note: "café",
    };
    const video = { width: 320, height: 180, fps: 30 };
    const body = Buffer.from(
      JSON.stringify({ change: { op: "add", comment }, name: "video", video, project: root }),
    );
    // Split inside the two bytes of "é".
    expect(await post(body, body.indexOf("é") + 1)).toBe(200);
    expect(await readFile(join(root, ".reel", "comments.md"), "utf8")).toContain("café");
    expect(await post(Buffer.from("null"), 2)).toBe(400);
    // 600,000 two-byte characters: under a million characters, over a megabyte.
    const large = Buffer.from(
      JSON.stringify({ change: { op: "note", id: 1, note: "é".repeat(600_000) }, video }),
    );
    expect(await post(large, 10)).toBe(400);
    // A tab left open on another project, whose preview had this port.
    const other = Buffer.from(
      JSON.stringify({
        change: { op: "add", comment },
        name: "video",
        video,
        project: "/elsewhere",
      }),
    );
    expect(await post(other, 10)).toBe(409);
  });

  test("two previews of one project add comments at once without losing one", async () => {
    const second = await startPreview(root);
    try {
      const target = {
        source: "src/video.tsx:1",
        label: "p",
        text: "",
        box: { x: 0, y: 0, w: 1, h: 1 },
      };
      const add = (origin: string, note: string) =>
        fetch(`${origin}/__reel/comments`, {
          method: "POST",
          headers: { "content-type": "application/json", origin },
          body: JSON.stringify({
            change: { op: "add", comment: { frame: 1, targets: [target], note } },
            name: "video",
            video: { width: 320, height: 180, fps: 30 },
            project: root,
          }),
        });
      const replies = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          add(i % 2 === 0 ? preview.origin : second.origin, `n${i}`),
        ),
      );
      expect(replies.map((reply) => reply.status)).toEqual(Array(6).fill(200));
      const stored = JSON.parse(await readFile(join(root, ".reel", "comments.json"), "utf8")) as {
        comments: { id: number; note: string }[];
      };
      const added = stored.comments.filter((comment) => /^n\d$/.test(comment.note));
      expect(added.map((comment) => comment.note).sort()).toEqual([
        "n0",
        "n1",
        "n2",
        "n3",
        "n4",
        "n5",
      ]);
      expect(new Set(added.map((comment) => comment.id)).size).toBe(6);
    } finally {
      await second.stop();
    }
  });

  test("reel comments refuses a store that is not comments, and a linked .reel", async () => {
    const project = await fixtureProject("preview");
    await mkdir(join(project, ".reel"));
    await writeFile(join(project, ".reel", "comments.json"), "{ not json");
    const refused = await reelIn(project, "comments");
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("is not reel's review comments");
    expect(await readFile(join(project, ".reel", "comments.json"), "utf8")).toBe("{ not json");
    // Well formed, but it would give number 1 twice.
    const comment = { id: 1, frame: 0, targets: [], note: "x" };
    for (const store of [
      "null",
      JSON.stringify({ next: 1, video: { width: 1, height: 1, fps: 1 }, comments: [comment] }),
      JSON.stringify({ next: 0, video: { width: 1, height: 1, fps: 1 }, comments: [] }),
      JSON.stringify({ next: 2, video: { width: 1, height: 1, fps: 1 }, comments: [null] }),
      JSON.stringify({
        next: 3,
        video: { width: 1, height: 1, fps: 1 },
        comments: [comment, comment],
      }),
    ]) {
      await writeFile(join(project, ".reel", "comments.json"), store);
      expect((await reelIn(project, "comments")).code, store).toBe(2);
    }

    const linked = await fixtureProject("preview");
    const elsewhere = await fixtureProject("preview");
    await mkdir(join(elsewhere, ".reel"));
    const theirs = `${JSON.stringify({ next: 2, video: { width: 1, height: 1, fps: 1 }, comments: [] })}\n`;
    await writeFile(join(elsewhere, ".reel", "comments.json"), theirs);
    await symlink(join(elsewhere, ".reel"), join(linked, ".reel"));
    const outside = await reelIn(linked, "comments");
    expect(outside.code).toBe(2);
    expect(outside.stderr).toContain("not a link");
  });

  test("a comment change stands once its JSON is written, though the Markdown cannot be", async () => {
    const project = await realpath(await fixtureProject("preview"));
    await mkdir(join(project, ".reel", "comments.md"), { recursive: true });
    const other = await startPreview(project);
    try {
      const reply = await fetch(`${other.origin}/__reel/comments`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: other.origin },
        body: JSON.stringify({
          change: {
            op: "add",
            comment: { frame: 0, targets: [], note: "kept" },
          },
          name: "video",
          video: { width: 320, height: 180, fps: 30 },
          project,
        }),
      });
      // Not an error: retrying it would add the comment twice.
      expect(reply.status).toBe(200);
      const stored = await readFile(join(project, ".reel", "comments.json"), "utf8");
      expect(stored).toContain('"kept"');
    } finally {
      await other.stop();
    }
  });

  test("--port picks the port, and a signal shuts it down cleanly", async () => {
    const root = await fixtureProject("preview");
    const first = await startPreview(root);
    const port = Number(new URL(first.url).port);
    expect(await first.stop()).toBe(0);
    await expect(fetch(first.url)).rejects.toThrow();
    // The port is free again: a second preview takes it.
    const second = await startPreview(root, "--port", String(port));
    expect(second.url).toBe(first.url);
    // An open viewer holds two WebSockets; they do not keep the process alive.
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(second.url);
      await page.waitForFunction(() =>
        document.querySelector(".time")?.textContent?.includes("/ 79 "),
      );
      expect(await second.stop()).toBe(0);
    } finally {
      await browser.close();
    }
  });
  test("without --port, the port comes from the project's path, below every ephemeral range", () => {
    // The same project, the same port, so an open tab finds a restarted viewer.
    expect(projectPort("/home/a/video")).toBe(projectPort("/home/a/video"));
    const ports = ["/home/a/video", "/home/b/video", "/tmp/x"].map(projectPort);
    expect(new Set(ports).size).toBe(3);
    for (const port of ports) {
      expect(port).toBeGreaterThanOrEqual(24000);
      expect(port).toBeLessThan(32000);
    }
  });

  test("when the project's port is taken, the preview takes another and says so", async () => {
    const root = await realpath(await fixtureProject("preview"));
    const usual = projectPort(root);
    const holder = createNetServer();
    await new Promise<void>((done) => holder.listen(usual, "127.0.0.1", done));
    try {
      const other = await startPreview(root);
      try {
        expect(new URL(other.url).port).not.toBe(String(usual));
        await other.stderr(`port ${usual} is taken`);
      } finally {
        await other.stop();
      }
    } finally {
      await new Promise((done) => holder.close(done));
    }
  });
});

// One preview and one viewer for these tests: each leaves the project as it found it.
describe("reel preview: the live viewer", () => {
  let root: string;
  let preview: Preview;
  let browser: Browser;
  let page: Page;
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
    await page.waitForFunction((at) => Number(document.body.dataset["updated"] ?? 0) > at, before);
    return Number(await page.evaluate(() => document.body.dataset["updated"])) - before;
  }

  /** Writes `file` with `edit` applied, and returns a function that restores it. */
  async function change(
    file: string,
    edit: (source: string) => string,
  ): Promise<() => Promise<void>> {
    const path = join(root, file);
    const source = await readFile(path, "utf8");
    await writeFile(path, edit(source));
    return () => writeFile(path, source);
  }

  beforeAll(async () => {
    root = await fixtureProject("preview");
    preview = await startPreview(root);
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    // No background drafts: every save would start a draft render, whose
    // browsers and encoders slow the next save's update past what these
    // tests time. They test the live page, which drafts would cover.
    await page.route(`**${CHUNKS_PATH}`, (route) => route.fulfill({ status: 204 }));
    await page.goto(preview.url);
    await showsTime("Frame 0 / 79");
  });

  afterAll(async () => {
    await browser?.close();
    await preview?.stop();
  });

  test("the timeline has a block per named clip, a row per depth", async () => {
    const rows = await page
      .locator(".timeline-row")
      .evaluateAll((elements) =>
        elements.map((row) =>
          [...row.querySelectorAll<HTMLElement>(".timeline-block")].map((block) => block.title),
        ),
      );
    expect(rows).toEqual([["intro  f0–f29", "problem  f20–f79"], ["label  f40–f69"]]);
  });

  test("a save is on screen in under 200 ms, at the same frame, without a reload", async () => {
    // Frame 25 lies in the fade, where both scenes show.
    for (let i = 0; i < 25; i++) await page.keyboard.press("ArrowRight");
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

  test("an update that suspends shows its new length once it is revealed", async () => {
    // The video suspends 50 ms each time its module runs, and grows by 20 frames.
    const suspending = (source: string) =>
      source
        .replace("import { Clip", 'import { use } from "react";\nimport { Clip')
        .replace(
          "export default function Video() {",
          "const wait = new Promise((done) => setTimeout(done, 50));\nexport default function Video() {\n  use(wait);",
        )
        .replace("frames={60}", "frames={80}");
    const restore = await change("src/video.tsx", suspending);
    try {
      await showsTime("Frame 25 / 99");
    } finally {
      await restore();
    }
    await showsTime("Frame 25 / 79");
  });

  test("a render error and a compile error show over the stage until a save fixes them", async () => {
    const errorCard = page.locator(".stage-error");
    let restore = await change("src/scenes/problem.tsx", (source) =>
      source.replace(
        "const frame = useFrame();",
        'const frame = useFrame();\n  throw new Error("no data");',
      ),
    );
    await errorCard.waitFor();
    expect(await errorCard.textContent()).toContain("the page threw: no data");
    await restore();
    await errorCard.waitFor({ state: "hidden" });

    restore = await change("src/scenes/problem.tsx", (source) =>
      source.replace("return (", "return ((("),
    );
    await errorCard.waitFor();
    expect(await errorCard.textContent()).toContain("does not compile");
    expect(await errorCard.textContent()).toContain("src/scenes/problem.tsx");
    await restore();
    await errorCard.waitFor({ state: "hidden" });
    expect(await video().evaluate(() => (window as { stayed?: boolean }).stayed)).toBe(true);
    expect(await time()).toContain("Frame 25 /");
  });

  test("a video that fails to boot loads again on the next save", async () => {
    const restore = await change("src/video.tsx", (source) =>
      source.replace("return (", "return ((("),
    );
    try {
      await page.reload();
      await page.locator(".stage-error").waitFor();
      expect(await page.locator(".stage-error").textContent()).toContain(
        "could not load src/video.tsx",
      );
    } finally {
      await restore();
    }
    await page.locator(".stage-error").waitFor({ state: "hidden" });
    await showsTime("/ 79 ");
  });

  test("comments show first; a reel check fills the Findings tab; a finding seeks to its first frame and outlines its element", async () => {
    expect(await page.locator(".side-tab.current").textContent()).toMatch(/^Comments/);
    await page.locator(".findings-tab").click();
    const finding = page.locator('.finding[data-code="out_of_canvas"]');
    expect(await finding.count()).toBe(0);
    const checked = await reelIn(root, "check", ...withWorkers([]));
    expect(checked.code).toBe(0);
    await finding.waitFor();
    expect(await finding.textContent()).toContain("src/scenes/problem.tsx:9");
    const at = /f(\d+)/.exec((await finding.locator(".finding-time").textContent())!)![1]!;
    expect(Number(at)).toBeGreaterThanOrEqual(20);
    await finding.click();
    await showsTime(`Frame ${at} /`);
    // Outlined: the headline's own box, in the stage's canvas pixels.
    const headline = await video().evaluate(() => {
      const box = document.querySelector(".headline")!.getBoundingClientRect();
      return { x: box.x, y: box.y, w: box.width, h: box.height };
    });
    const marks = await page.locator(".stage-mark").evaluateAll((elements) =>
      elements.map((mark) => {
        const style = (mark as HTMLElement).style;
        return {
          x: parseFloat(style.left),
          y: parseFloat(style.top),
          w: parseFloat(style.width),
          h: parseFloat(style.height),
        };
      }),
    );
    expect(marks).toHaveLength(1);
    for (const key of ["x", "y", "w", "h"] as const)
      expect(marks[0]![key]).toBeCloseTo(headline[key], 2);
    // A later check replaces the findings: one scoped to a clip counts from its first frame.
    await reelIn(root, "check", "--scene", "label", ...withWorkers([]));
    const label = page.locator(".finding", { hasText: "Source: survey" });
    await page.locator(".finding", { hasText: "reel check --scene label" }).first().waitFor();
    expect(await label.locator(".finding-time").textContent()).toMatch(/^f40–f69 /);
  });

  test("scrubbing draws each new frame before the next display frame", async () => {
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

  test("a reload comes back to the same frame", async () => {
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    await showsTime("Frame 1 /");
    await page.waitForFunction(() => location.hash === "#f=1");
    await page.reload();
    await showsTime("Frame 1 / 79");
  });

  /** Records every seek the viewer asks of the page from now on; returns a reader. */
  async function recordSeeks(): Promise<() => Promise<number[]>> {
    await video().evaluate(() => {
      const reel = window.__reel!;
      const seek = reel.seek.bind(reel);
      const asked: number[] = [];
      Object.assign(window, { asked });
      reel.seek = (frame) => {
        asked.push(frame);
        return seek(frame);
      };
    });
    return () => video().evaluate(() => (window as { asked?: number[] }).asked!);
  }

  /** Plays from the frame shown until playback stops on its own. */
  async function playToEnd(): Promise<void> {
    await page.locator(".play").click();
    await page.waitForFunction(() => document.querySelector(".play")!.textContent === "Play");
  }

  test("at 60 fps, playback shows the frames between", async () => {
    const settings = page.locator(".settings-button");
    expect(await settings.textContent()).toBe("30 fps · 160×90");
    await choose(page, "select.rate", "60");
    expect(await settings.textContent()).toBe("60 fps · 160×90");
    const asked = await recordSeeks();
    await page.keyboard.press("Home");
    await page.locator(".play").click();
    await page.waitForFunction(() =>
      /Frame (1\d|[2-9]\d) \//.test(document.querySelector(".time")!.textContent!),
    );
    await page.locator(".play").click();
    const seeks = await asked();
    expect(seeks.some((frame) => frame % 1 === 0.5)).toBe(true);
    expect(seeks.every((frame) => (frame * 2) % 1 === 0)).toBe(true);
    // Paused, a whole frame.
    expect(Number.isInteger(seeks.at(-1))).toBe(true);
    await choose(page, "select.rate", "");
  });

  test("frame-exact at 60 fps plays the last frame's second half, then stops on the last frame", async () => {
    await choose(page, "select.rate", "60");
    await page.keyboard.press("End");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
    await showsTime("Frame 76 /");
    const asked = await recordSeeks();
    await page.locator(".toggle input[type=checkbox]").check();
    await playToEnd();
    expect(await asked()).toEqual([76.5, 77, 77.5, 78, 78.5, 79, 79.5, 79]);
    await showsTime("Frame 79 / 79");
    await page.locator(".toggle input[type=checkbox]").uncheck();
    await choose(page, "select.rate", "");
  });

  test("at 2x, the page draws only every second frame; the speed stays chosen after a reload", async () => {
    await setSpeed(page, 2);
    expect(await page.locator(".settings-button").textContent()).toBe("30 fps · 160×90 · 2×");
    await page.keyboard.press("End");
    for (let i = 0; i < 9; i++) await page.keyboard.press("ArrowLeft");
    await showsTime("Frame 70 /");
    const asked = await recordSeeks();
    await page.locator(".toggle input[type=checkbox]").check();
    await playToEnd();
    expect(await asked()).toEqual([72, 74, 76, 78, 79]);
    await page.locator(".toggle input[type=checkbox]").uncheck();
    await page.reload();
    await showsTime("/ 79 ");
    expect(await page.locator(".settings-button").textContent()).toBe("30 fps · 160×90 · 2×");
    await setSpeed(page, 1);
  });

  test("at 0.5x, frame-exact shows each whole frame twice as long", async () => {
    await setSpeed(page, 0.5);
    expect(await page.locator(".settings-button").textContent()).toBe("30 fps · 160×90 · 0.5×");
    await page.keyboard.press("End");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
    await showsTime("Frame 76 /");
    const asked = await recordSeeks();
    await page.locator(".toggle input[type=checkbox]").check();
    const started = Date.now();
    await playToEnd();
    // Three steps of 1/15 s each, not 1/30 s.
    expect(Date.now() - started).toBeGreaterThanOrEqual(190);
    expect(await asked()).toEqual([77, 78, 79, 79]);
    await page.locator(".toggle input[type=checkbox]").uncheck();
    await setSpeed(page, 1);
  });

  test("a one-frame video at 10 fps plays six pictures at 60 and never seeks past its end; 60 stays chosen", async () => {
    await choose(page, "select.rate", "60");
    const source = await readFile(join(root, "src/video.tsx"), "utf8");
    await save("src/video.tsx", () =>
      [
        'import { Clip, Reel } from "reel";',
        "export default function Video() {",
        '  return <Reel width={320} height={180} fps={10}><Clip frames={1} style={{ background: "#123" }}>{null}</Clip></Reel>;',
        "}",
        "",
      ].join("\n"),
    );
    try {
      expect(await page.locator("select.rate").inputValue()).toBe("60");
      expect(await page.locator("select.rate option").first().textContent()).toBe("Video (10 fps)");
      await page.keyboard.press("Home");
      const asked = await recordSeeks();
      await page.locator(".toggle input[type=checkbox]").check();
      await playToEnd();
      const seeks = await asked();
      // Play starts over from frame 0, which is also the last; paused, frame 0 again.
      expect(seeks).toEqual([0, 1, 2, 3, 4, 5, 0].map((i) => i / 6));
    } finally {
      await page.locator(".toggle input[type=checkbox]").uncheck();
      await save("src/video.tsx", () => source);
      await choose(page, "select.rate", "");
    }
  });
});

describe("reel preview: review comments", () => {
  let root: string;
  let preview: Preview;
  let browser: Browser;
  let page: Page;
  const video = (): Frame => page.frames().find((frame) => frame !== page.mainFrame())!;
  const showsTime = (text: string) =>
    page.waitForFunction(
      (part) => document.querySelector(".time")?.textContent?.includes(part) ?? false,
      text,
    );
  const box = async (selector: string) => (await video().locator(selector).boundingBox())!;
  const ids = () =>
    page
      .locator(".comment-card")
      .evaluateAll((items) => items.map((item) => item.dataset["comment"]));
  /** The outlines of one kind over the stage, in canvas pixels. */
  const outlines = (kind: string) =>
    page.locator(`.comment-outline.${kind}`).evaluateAll((elements) =>
      elements.map((element) => {
        const style = (element as HTMLElement).style;
        return [style.left, style.top, style.width, style.height].map(parseFloat);
      }),
    );
  const agentFile = () => readFile(join(root, ".reel", "comments.md"), "utf8").catch(() => "");
  async function write(note: string): Promise<void> {
    await page.locator(".comment-input").fill(note);
    await page.locator(".comment-add").click();
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
  }

  beforeAll(async () => {
    root = await fixtureProject("preview");
    preview = await startPreview(root);
    browser = await chromium.launch();
    page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    await page.goto(`${preview.url}#f=45`);
    await showsTime("Frame 45 / 79");
  });

  afterAll(async () => {
    await browser?.close();
    await preview?.stop();
  });

  test("shortcut help is modal and playback buttons match the keys", async () => {
    await page.keyboard.press("?");
    const dialog = page.getByRole("dialog");
    expect(await dialog.innerText()).toContain("n / j");
    await page.keyboard.press("Home");
    await showsTime("Frame 45 /");
    await page.keyboard.press("Escape");
    // In a short window the help scrolls, so its last shortcut can be read.
    await page.setViewportSize({ width: 900, height: 400 });
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    const last = dialog.getByText("Close or clear selection");
    await last.scrollIntoViewIfNeeded();
    const box = (await last.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(400);
    await page.setViewportSize({ width: 1280, height: 800 });
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Next frame" }).click();
    await showsTime("Frame 46 /");
    await page.keyboard.press("Home");
    await page.keyboard.press("l");
    await showsTime("Frame 60 /");
    await page.keyboard.press("h");
    await showsTime("Frame 0 /");
    // As in Vim: G to the end, gg back to the start.
    await page.keyboard.press("G");
    await showsTime("Frame 79 /");
    await page.keyboard.press("g");
    await page.keyboard.press("g");
    await showsTime("Frame 0 /");
    await page.getByRole("button", { name: "Forward two seconds" }).click();
    await showsTime("Frame 60 /");
    await page.getByRole("button", { name: "Back two seconds" }).click();
    await showsTime("Frame 0 /");
    await page.goto(`${preview.url}#f=45`);
    await page.reload();
    await showsTime("Frame 45 /");
  });

  test("t switches the viewer's theme, not the video's, and a reload keeps it", async () => {
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    const toast = (text: string) => page.locator(".comment-toast", { hasText: text }).waitFor();
    await page.keyboard.press("?");
    expect(await page.getByRole("dialog").innerText()).toContain("Switch theme");
    await page.keyboard.press("Escape");
    expect(await theme()).toBe("light");
    await page.keyboard.press("t");
    await toast("Theme: light");
    await page.keyboard.press("t");
    await toast("Theme: dark");
    expect(await theme()).toBe("dark");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(
      "rgb(255, 255, 255)",
    );
    await page.reload();
    await showsTime("Frame 45 /");
    expect(await theme()).toBe("dark");
    expect(await video().evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(
      false,
    );
    // Typed into a note, t is a letter.
    await page.keyboard.press("c");
    await page.locator(".comment-input").pressSequentially("t");
    expect(await theme()).toBe("dark");
    await page.keyboard.press("Escape");
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
    await page.keyboard.press("t");
    await toast("Theme: system");
    expect(await theme()).toBe("light");
    await page.reload();
    await showsTime("Frame 45 /");
    expect(await theme()).toBe("light");
  });

  test("hover outlines the element; a click comments on it; the breadcrumb retargets an ancestor", async () => {
    const headline = await box(".headline");
    await page.mouse.move(headline.x + 20, headline.y + 10);
    // Under the label clip, which is a later layer: its own box takes no clicks.
    await page.waitForFunction(() => document.querySelector(".comment-outline.hover") !== null);
    expect(await outlines("hover")).toEqual([[200, 40, 344, 32]]);
    await page.mouse.click(headline.x + 20, headline.y + 10);
    const crumbs = page.locator(".comment-crumb");
    expect(await crumbs.allTextContents()).toEqual([
      "video",
      "clip problem",
      "div.scene",
      "h2.headline",
    ]);
    expect(await page.locator(".comment-crumb.current").textContent()).toBe("h2.headline");
    await write("Fit the headline inside the frame");
    // The breadcrumb's ancestor becomes the target.
    await page.mouse.click(headline.x + 20, headline.y + 10);
    await crumbs.filter({ hasText: "div.scene" }).click();
    expect(await outlines("picked")).toEqual([[0, 0, 320, 180]]);
    await write("Darker background");
    await expect.poll(ids).toEqual(["1", "2"]);
    // Outlines are the viewer's; the video's document gained nothing.
    expect(await video().evaluate(() => document.querySelectorAll("[class^=comment]").length)).toBe(
      0,
    );
  });

  test("select multiple targets with the mouse", async () => {
    await page.getByRole("button", { name: "Select multiple targets" }).click();
    for (const selector of [".headline", ".label"]) {
      const area = await box(selector);
      await page.mouse.click(area.x + 20, area.y + 10);
    }
    await page.getByRole("button", { name: "Comment on selection" }).click();
    expect(await outlines("picked")).toHaveLength(2);
    await page.getByRole("button", { name: "Close and keep draft" }).click();
  });

  test("Shift-click through an overlay, then C comments on the selection", async () => {
    await video().evaluate(() => {
      const overlay = document.createElement("img");
      overlay.alt = "";
      overlay.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
      document.querySelector("[data-reel-stage]")!.append(overlay);
    });
    const headline = await box(".headline");
    const label = await box(".label");
    await page.keyboard.down("Shift");
    await page.mouse.click(label.x + 10, label.y + 10);
    await page.mouse.click(headline.x + 20, headline.y + 10);
    await page.keyboard.up("Shift");
    expect(await outlines("picked")).toHaveLength(2);
    await page.keyboard.press("c");
    await page.locator(".comment-input:focus").waitFor();
    expect(await page.locator(".comment-input").inputValue()).toBe("");
    await write("Align these two on the left edge");
    await video()
      .locator('img[alt=""]')
      .evaluate((overlay) => overlay.remove());
  });

  test("a double click or a drag over text comments on the selection, with the quote", async () => {
    const headline = await box(".headline");
    await page.mouse.dblclick(headline.x + 30, headline.y + 16);
    expect(await page.locator(".comment-pop .comment-quote").textContent()).toBe("Rents");
    // The box reopened by the second click has the focus: typed keys are the note's, not shortcuts.
    await page.keyboard.type("Say rose, not doubled");
    await page.locator(".comment-add").click();
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
    // A drag across the label's text.
    const label = await box(".label");
    await page.mouse.move(label.x + 1, label.y + label.height / 2);
    await page.mouse.down();
    await page.mouse.move(label.x + label.width - 1, label.y + label.height / 2, { steps: 5 });
    await page.mouse.up();
    expect(await page.locator(".comment-pop .comment-quote").textContent()).toBe("Up 12%");
    await page.keyboard.press("Escape");
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
  });

  test("comment on frame names the whole frame; .reel/comments.md has every comment", async () => {
    await page.locator(".frame-comment").click();
    expect(await page.locator(".comment-crumb").allTextContents()).toEqual(["video"]);
    await write("Too much empty space on the right");
    await page.locator(".comments-tab").click();
    // The viewer shows a comment once the server has stored it.
    await expect.poll(() => page.locator(".comments-tab").textContent()).toBe("Comments 5");
    // Each says when it was made, so the newest is easy to find.
    expect(await page.locator('.comment-card[data-comment="5"] .comment-age').textContent()).toBe(
      "just now",
    );
    // Only the newest stands out, though all five were made within the minute.
    expect(
      await page
        .locator(".comment-age.newest")
        .evaluateAll((ages) =>
          ages.map((age) => age.closest<HTMLElement>(".comment-card")!.dataset["comment"]),
        ),
    ).toEqual(["5"]);
    // One numbered mark per target at this frame.
    expect(await page.locator(".comment-mark").count()).toBe(6);
    await expect.poll(agentFile).toBe(MARKDOWN);
    // `reel comments` prints the same.
    const printed = await reelIn(root, "comments");
    expect(printed.code).toBe(0);
    expect(printed.stdout).toBe(MARKDOWN);
  });

  test("Copy all copies the comments as a prompt", async () => {
    await page.locator(".comments-copy").click();
    await page.locator(".comment-toast", { hasText: "Copied 5 comments" }).waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PROMPT);
  });

  test("yy copies all comments too", async () => {
    await page.evaluate(() => navigator.clipboard.writeText(""));
    await page.keyboard.press("y");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("");
    await page.keyboard.press("y");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(PROMPT);
  });

  test("a comment's Copy copies only that comment as a prompt", async () => {
    await page.locator('.comment-card[data-comment="1"] .comment-copy').click();
    await page.locator(".comment-toast", { hasText: "Copied the comment" }).waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      PROMPT.slice(0, PROMPT.indexOf("---\n") + 4),
    );
  });

  test("comments persist across a reload; delete keeps the numbers and undo restores", async () => {
    await page.reload();
    await showsTime("Frame 45 / 79");
    await page.locator(".comments-tab").click();
    await expect.poll(ids).toEqual(["1", "2", "3", "4", "5"]);
    const remove = page.locator('.comment-card[data-comment="2"] .comment-delete');
    await remove.click();
    expect(await remove.textContent()).toBe("Delete?");
    await remove.click();
    await expect.poll(ids).toEqual(["1", "3", "4", "5"]);
    await page.locator(".comment-undo").click();
    await expect.poll(ids).toEqual(["1", "2", "3", "4", "5"]);
    // The note edits in place, and the file follows.
    await page
      .locator('.comment-card[data-comment="5"] textarea')
      .pressSequentially("Less empty space on the right", { delay: 5 });
    // Typed after the old note: the comment's text is the two run together.
    const edited = "Too much empty space on the rightLess empty space on the right";
    await expect.poll(agentFile).toContain(edited);
    await page.getByRole("button", { name: "Copy comment 5" }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(`(frame 45, frame 5 of clip label)\nthe whole frame\n\n${edited}\n\n---\n`);
    await page.reload();
    await showsTime("Frame 45 / 79");
    await page.locator(".comments-tab").click();
    expect(await page.locator('.comment-card[data-comment="5"] textarea').inputValue()).toBe(
      edited,
    );
  });

  test("note edits keep focus and sync across tabs", async () => {
    const note = page.locator('.comment-card[data-comment="4"] textarea');
    await note.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" now");
    await expect.poll(agentFile).toContain("Say rose, not doubled now");
    expect(await note.evaluate((element) => element === document.activeElement)).toBe(true);
    await page.keyboard.type("!");
    expect(await note.inputValue()).toBe("Say rose, not doubled now!");

    // Another tab edits a note this one has focused, untouched: leaving it shows the edit.
    const other = page.locator('.comment-card[data-comment="2"] textarea');
    await other.click();
    const reply = await fetch(`${preview.origin}/__reel/comments`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: preview.origin },
      body: JSON.stringify({
        change: { op: "note", id: 2, note: "Edited in another tab" },
        name: "video",
        video: { width: 320, height: 180, fps: 30 },
        project: await realpath(root),
      }),
    });
    expect(reply.status).toBe(200);
    await page.waitForTimeout(200);
    expect(await other.inputValue()).toBe("Darker background");
    await page.locator(".comments-actions").click({ position: { x: 5, y: 5 } });
    await expect.poll(() => other.inputValue()).toBe("Edited in another tab");
  });

  test("a comment jumps to its frame; a click while playing only pauses", async () => {
    await page.keyboard.press("Home");
    await showsTime("Frame 0 /");
    expect(await page.locator(".comment-mark").count()).toBe(0);
    await page.locator('.comment-card[data-comment="1"] .comment-jump').click();
    await showsTime("Frame 45 /");
    await page.waitForFunction(() => document.querySelectorAll(".comment-mark").length === 6);
    await page.keyboard.press("Home");
    await page.locator(".play").click();
    await page.waitForFunction(() => document.querySelector(".play")?.textContent === "Pause");
    const stage = (await page.locator(".stage-frame").boundingBox())!;
    await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height / 2);
    await page.waitForFunction(() => document.querySelector(".play")?.textContent === "Play");
    expect(await page.locator(".comment-pop").isHidden()).toBe(true);
    // Space, pressed with the video's document focused, still plays.
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelector(".play")?.textContent === "Pause");
    await page.keyboard.press("Space");
  });

  test("Esc keeps a draft for its element; Cancel drops it", async () => {
    await page.locator('.comment-card[data-comment="1"] .comment-jump').click();
    await showsTime("Frame 45 /");
    // Away from the numbered marks at its top left corner.
    const headline = (await video().locator(".headline").boundingBox())!;
    await page.mouse.click(headline.x + 60, headline.y + headline.height * 0.75);
    await page.locator(".comment-input").fill("Half a thought");
    await page.keyboard.press("Escape");
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
    await page.mouse.click(headline.x + 60, headline.y + headline.height * 0.75);
    expect(await page.locator(".comment-input").inputValue()).toBe("Half a thought");
    await page.locator(".comment-pop button", { hasText: "Cancel" }).click();
    await page.mouse.click(headline.x + 60, headline.y + headline.height * 0.75);
    expect(await page.locator(".comment-input").inputValue()).toBe("");
    await page.keyboard.press("Escape");
  });

  test("two tabs of one project keep each other's comments and numbers", async () => {
    // Another browser context: they share nothing but the server.
    const other = await browser.newPage();
    try {
      await other.goto(`${preview.url}#f=45`);
      await other.waitForFunction(() =>
        document.querySelector(".time")?.textContent?.includes("Frame 45 / 79"),
      );
      const frame = other.frames().find((one) => one !== other.mainFrame())!;
      const label = (await frame.locator(".label").boundingBox())!;
      await other.mouse.click(label.x + 10, label.y + 10);
      await other.locator(".comment-input").fill("From the second tab");
      await other.locator(".comment-add").click();
      // The first tab sees it, and its next comment takes the next number.
      await page.waitForFunction(
        () => document.querySelector('.comment-card[data-comment="6"]') !== null,
      );
      await page.locator(".frame-comment").click();
      await page.locator(".comment-input").fill("From the first tab");
      await page.locator(".comment-add").click();
      await other.waitForFunction(
        () => document.querySelector(".comments-tab")?.textContent === "Comments 7",
      );
      // In frame order: the first tab's note is on an earlier frame.
      await expect
        .poll(async () => (await ids()).sort())
        .toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    } finally {
      await other.close();
    }
  });

  test("a number is never given twice, so an old one cannot name a new note", async () => {
    await page.locator('.comment-card[data-comment="7"] .comment-delete').click();
    await page.locator('.comment-card[data-comment="7"] .comment-delete').click();
    await expect.poll(ids).not.toContain("7");
    await page.locator(".frame-comment").click();
    await write("After a delete");
    await expect.poll(ids).toContain("8");
  });

  /**
   * Whether the focused element shows in the comment list: its whole card when
   * the card fits, note included; else the element itself, or, taller than
   * the list, part of it.
   */
  const focusShows = () =>
    page.evaluate(() => {
      const list = document.querySelector(".comment-list")!.getBoundingClientRect();
      const focused = document.activeElement!;
      const card = focused.closest(".comment-card")!.getBoundingClientRect();
      const own = focused.getBoundingClientRect();
      // Within a pixel: the list's edge falls between device pixels.
      const inside = (box: DOMRect) => box.top >= list.top - 1 && box.bottom <= list.bottom + 1;
      if (card.height <= list.height) return inside(card);
      if (own.height <= list.height) return inside(own);
      return own.top < list.bottom && own.bottom > list.top;
    });

  test("N and P follow frame order, including ties, and wrap without editing notes", async () => {
    await page.keyboard.press("Home");
    await showsTime("Frame 0 /");
    await page.keyboard.press("c");
    // Taller than the list: reached from below, the top of its card, where focus goes, still shows.
    await write(["np", ...Array.from({ length: 44 }, (_, i) => `line ${i + 1}`)].join("\n"));
    await page.getByRole("button", { name: /^Findings/ }).click();
    for (const [key, id] of [
      ["n", 9],
      ["n", 1],
      ["j", 2],
      ["k", 1],
      ["p", 9],
      ["p", 8],
    ] as const) {
      await page.keyboard.press(key);
      expect(await page.locator(".comment-card:focus-within").getAttribute("data-comment")).toBe(
        String(id),
      );
      await showsTime(id === 9 ? "Frame 0 /" : "Frame 45 /");
      expect(await focusShows(), `comment ${id}`).toBe(true);
    }
    // A click on a mark focuses its note, in view even in a tall card.
    await page.keyboard.press("Home");
    await page.locator('.comment-mark[data-comment="9"]').click();
    expect(
      await page.evaluate(() =>
        document.activeElement?.closest(".comment-card")?.getAttribute("data-comment"),
      ),
    ).toBe("9");
    expect(await focusShows()).toBe(true);
    await page.getByRole("button", { name: "Next comment" }).click();
    await showsTime("Frame 45 /");
    await page.getByRole("button", { name: "Next comment" }).click();
    expect(await page.locator(".comment-card:focus-within").getAttribute("data-comment")).toBe("2");
    await page.locator('.comment-card:focus-within [title="Frame 45"]').waitFor();
    await page.locator('[data-comment="9"] .comment-delete').dblclick();
    await expect.poll(ids).not.toContain("9");
  });

  test("an open tab follows a restarted preview, and a comment that fails to save keeps its text", async () => {
    const port = new URL(preview.origin).port;
    await preview.stop();
    await page.locator(".status").waitFor();
    await page.locator(".frame-comment").click();
    await page.locator(".comment-input").fill("Saved once the preview is back");
    await page.locator(".comment-add").click();
    await page.locator(".comment-toast", { hasText: "Comments not saved" }).waitFor();
    expect(await page.locator(".comment-input").inputValue()).toBe(
      "Saved once the preview is back",
    );

    preview = await startPreview(root, "--port", port);
    await page.locator(".status").waitFor({ state: "detached" });
    // The video's page reloads once the server is back; booted, it closes the box and keeps its text as a draft.
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
    await page.locator(".frame-comment").click();
    expect(await page.locator(".comment-input").inputValue()).toBe(
      "Saved once the preview is back",
    );
    await page.locator(".comment-add").click();
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
    await expect.poll(ids).toContain("10");
  });
});

describe("reel preview: media", () => {
  const SPIN: { rgb: [number, number, number]; delay: number }[] = [
    { rgb: [255, 0, 0], delay: 10 },
    { rgb: [0, 255, 0], delay: 20 },
    { rgb: [0, 0, 255], delay: 30 },
    { rgb: [255, 255, 0], delay: 40 },
  ];
  let root: string;
  let preview: Preview;
  let browser: Browser;

  beforeAll(async () => {
    root = await fixtureProject("preview-media");
    await mkdir(join(root, "public"));
    await colourVideo(join(root, "public", "clip.webm"), {
      frames: 90,
      size: "320x180",
      pts: "N/30",
      codec: "vp9",
    });
    const tone = new Float32Array(RATE * 3).map(
      (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE),
    );
    await writeWav(join(root, "public", "tone.wav"), tone);
    await writeFile(join(root, "public", "spin.gif"), solidGif(8, 8, SPIN));
    preview = await startPreview(root);
    browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  });

  afterAll(async () => {
    await browser?.close();
    await preview?.stop();
  });

  test("an animated <img> shows the frame for each video frame, as the render does", async () => {
    const page = await browser.newPage();
    await page.goto(preview.url);
    await page.waitForFunction(() =>
      document.querySelector(".time")?.textContent?.includes("/ 89 "),
    );
    const video = page.frames().find((frame) => frame !== page.mainFrame())!;
    const colours = SPIN.map(({ rgb }) => rgb);
    const shown: number[] = [];
    // At 30 fps: red frames 0–2, lime 3–8, blue 9–17, yellow 18–29, then again.
    for (let frame = 0; frame <= 33; frame++) {
      if (frame > 0) await page.keyboard.press("ArrowRight");
      await page.waitForFunction(
        (at) => document.querySelector(".time")!.textContent!.startsWith(`Frame ${at} `),
        frame,
      );
      if (![0, 2, 3, 8, 9, 17, 18, 29, 30, 33].includes(frame)) continue;
      const png = await video.locator("img").screenshot();
      shown.push(nearest(await pixel(png, 20, 20), colours).index);
    }

    expect(shown).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 0, 1]);
    await page.close();
  });

  test("<video> plays natively while the viewer plays; sound plays on the viewer's clock", async () => {
    const page = await browser.newPage();
    await recordSound(page);
    // Live playback is under test: drafts left by earlier tests would cover the page that
    // plays the footage, so the viewer never hears of them.
    await page.routeWebSocket(/__reel/, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (!String(message).includes('"type":"chunks"')) socket.send(message);
      });
    });
    await page.goto(preview.url);
    await page.waitForFunction(() =>
      document.querySelector(".time")?.textContent?.includes("/ 89 "),
    );
    const video = page.frames().find((frame) => frame !== page.mainFrame())!;
    const footage = () =>
      video.evaluate(() => {
        const element = document.querySelector("video")!;
        return { paused: element.paused, preload: element.preload, volume: element.volume };
      });
    // Loaded, unlike capture's, and silent: the viewer plays the mix itself.
    expect(await footage()).toEqual({ paused: true, preload: "auto", volume: 0 });
    expect(await video.evaluate(() => document.querySelector("audio")!.preload)).toBe("none");

    await page.locator(".play").click();
    await video.waitForFunction(() => !document.querySelector("video")!.paused);
    const seen = await watchPlayback(page, 1200);
    // Only the tone is in the mix (the footage is muted): from frame 15, half a second
    // into its file, for its clip's 60 frames.
    const scheduled = await page.evaluate(() => window.__scheduled);
    expect(scheduled).toHaveLength(1);
    const [tone] = scheduled as [Scheduled];
    expect(tone.length).toBeCloseTo(3, 3);
    expect(tone.offset).toBeCloseTo(0.5, 6);
    expect(tone.stop! - tone.when).toBeCloseTo(2, 6);
    // The picture shows frame 15 as the tone's first sample is heard.
    const first = seen.find((one) => one.heard !== undefined && one.heard >= tone.when)!;
    expect(Math.abs(first.frame - 15)).toBeLessThanOrEqual(1);

    await page.locator(".play").click();
    await video.waitForFunction(() => document.querySelector("video")!.paused);
    expect(await page.evaluate(() => window.__scheduled[0]!.cut)).toBeDefined();
    // Paused, the footage shows the frame's own picture.
    const frame = Number(/Frame (\d+)/.exec((await page.locator(".time").textContent())!)![1]);
    const current = await video.evaluate(() => document.querySelector("video")!.currentTime);
    expect(current).toBeCloseTo(frame / 30, 2);

    // A footage file the browser cannot load is listed, at its JSX line.
    await writeFile(
      join(root, "src", "video.tsx"),
      (await readFile(join(root, "src", "video.tsx"), "utf8")).replace(
        '"/clip.webm"',
        '"/gone.webm"',
      ),
    );
    await page.locator(".findings-tab").click();
    const finding = page.locator('.finding[data-code="media_unreadable"]');
    await finding.waitFor();
    expect(await finding.textContent()).toContain("src/video.tsx:10");
    await page.close();
  });
});

describe("reel preview: sound over time", () => {
  /** A preview of fixture `name` with each of `files` a 440 Hz tone of that many seconds. */
  async function withTones(
    name: string,
    files: Record<string, number>,
    use: (page: Page, root: string) => Promise<void>,
    route?: (page: Page) => Promise<void>,
  ): Promise<void> {
    const root = await fixtureProject(name);
    await mkdir(join(root, "public"));
    for (const [file, seconds] of Object.entries(files)) {
      const tone = new Float32Array(Math.round(seconds * RATE)).map(
        (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE),
      );
      await writeWav(join(root, "public", file), tone);
    }
    const preview = await startPreview(root);
    const browser = await chromium.launch({
      args: ["--autoplay-policy=no-user-gesture-required"],
    });
    try {
      const page = await browser.newPage();
      await recordSound(page);
      await route?.(page);
      await page.goto(preview.url, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() =>
        document.querySelector(".time")?.textContent?.includes("/ 119 "),
      );
      await use(page, root);
    } finally {
      await browser.close();
      await preview.stop();
    }
  }

  test("through slow frames every track plays whole, in place, and the picture follows it", async () => {
    // The effect's file ends on its clip's last frame, as a voice-over take does.
    await withTones("preview-mix", { "music.wav": 5, "effect.wav": 3 }, async (page) => {
      // Decoded before playing, so both start with the transport.
      await waitForDecoded(page, 2);
      await page.locator(".play").click();
      const seen = await watchPlayback(page, 4300, { from: 300, to: 3000, ms: 150 });
      const scheduled = await page.evaluate(() => window.__scheduled);
      const effect = scheduled.find((one) => Math.abs(one.length - 3) < 0.01)!;
      const music = scheduled.find((one) => Math.abs(one.length - 5) < 0.01)!;
      // Each started once, half a second apart on one clock, and the effect ran to its file's end.
      expect(scheduled).toHaveLength(2);
      expect(music.offset).toBe(0);
      expect(effect.when - music.when).toBeCloseTo(0.5, 6);
      expect(effect.offset).toBe(0);
      expect(effect.stop! - effect.when).toBeCloseTo(3, 6);
      expect(effect.cut).toBeUndefined();
      expect(effect.ended).toBeDefined();
      // The video ends with the music's fourth second: the transport ran on the sound's clock.
      expect((music.cut ?? music.ended)! - music.when).toBeGreaterThan(3.9);
      // Every picture is the frame heard, or one a slow frame has not yet replaced.
      const apart = seen
        .filter((one) => one.heard !== undefined && one.heard >= music.when && one.frame < 119)
        .map((one) => one.frame / 30 - fileSecond(music, one.heard!)!);
      expect(Math.max(...apart.map(Math.abs))).toBeLessThan(0.2);
      expect(apart.reduce((sum, one) => sum + one, 0) / apart.length).toBeLessThan(0.1);
    });
  });

  test("at 2x, each track plays twice as fast from a stretched copy, in place", async () => {
    await withTones("preview-mix", { "music.wav": 5, "effect.wav": 3 }, async (page) => {
      await waitForDecoded(page, 2);
      await setSpeed(page, 2);
      await page.locator(".play").click();
      await page.waitForFunction(() => document.querySelector(".play")!.textContent === "Play");
      const scheduled = await page.evaluate(() => window.__scheduled);
      const music = scheduled.find((one) => Math.abs(one.length - 2.5) < 0.01)!;
      const effect = scheduled.find((one) => Math.abs(one.length - 1.5) < 0.01)!;
      expect(scheduled).toHaveLength(2);
      expect(effect.when - music.when).toBeCloseTo(0.25, 6);
      expect(effect.stop! - effect.when).toBeCloseTo(1.5, 6);
      expect([music.rate, effect.rate]).toEqual([1, 1]);
      // The video's four seconds play in two, on the sound's clock.
      const played = (music.cut ?? music.ended)! - music.when;
      expect(played).toBeGreaterThan(1.9);
      expect(played).toBeLessThan(2.2);
    });
  });

  test("a seek while playing sounds from the new position at once", async () => {
    await withTones("preview-mix", { "music.wav": 5, "effect.wav": 3 }, async (page) => {
      await waitForDecoded(page, 2);
      await page.locator(".play").click();
      await page.waitForTimeout(1000);
      await page.keyboard.press("Home");
      await watchPlayback(page, 300);
      const scheduled = await page.evaluate(() => window.__scheduled);
      // Both are cut and scheduled again from their starts, on the transport's new position.
      const [before, after] = [scheduled.slice(0, 2), scheduled.slice(2)];
      expect(before.map((one) => one.cut !== undefined)).toEqual([true, true]);
      expect(after.map((one) => [one.offset, one.cut])).toEqual([
        [0, undefined],
        [0, undefined],
      ]);
      const music = after.find((one) => Math.abs(one.length - 5) < 0.01)!;
      const effect = after.find((one) => Math.abs(one.length - 3) < 0.01)!;
      expect(effect.when - music.when).toBeCloseTo(0.5, 6);
    });
  });

  test("an effect decoded late joins the music where the transport is", async () => {
    await withTones(
      "preview-mix",
      { "music.wav": 5, "effect.wav": 5 },
      async (page) => {
        await waitForDecoded(page, 1);
        await page.locator(".play").click();
        await page.waitForFunction(() => window.__scheduled.length === 2, null, {
          timeout: 5000,
        });
        const [music, effect] = (await page.evaluate(() => window.__scheduled)) as [
          Scheduled,
          Scheduled,
        ];
        expect(music.cut).toBeUndefined();
        expect(effect.offset).toBeGreaterThan(1);
        // On the music's clock: the effect's second is the music's less its half-second start.
        expect(effect.offset).toBeCloseTo(music.offset + (effect.when - music.when) - 0.5, 6);
      },
      async (page) => {
        await page.route("**/effect.wav", async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          await route.continue();
        });
      },
    );
  });

  test("a sound file replaced while playing plays as it is now", async () => {
    await withTones("preview-mix", { "music.wav": 5, "effect.wav": 3 }, async (page, root) => {
      await waitForDecoded(page, 2);
      await page.locator(".play").click();
      await page.waitForFunction(() => window.__scheduled.length === 2);
      await page.waitForTimeout(1000);
      const tone = new Float32Array(Math.round(4.5 * RATE)).map(
        (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE),
      );
      await writeWav(join(root, "public", "music.wav"), tone);
      await page.waitForFunction(() =>
        window.__scheduled.some((one) => Math.abs(one.length - 4.5) < 0.01),
      );
      const scheduled = await page.evaluate(() => window.__scheduled);
      const old = scheduled.find((one) => Math.abs(one.length - 5) < 0.01)!;
      const now = scheduled.find((one) => Math.abs(one.length - 4.5) < 0.01)!;
      // The old file stops; the new one picks up where the transport is, on the same clock.
      const effects = scheduled.filter((one) => Math.abs(one.length - 3) < 0.01);
      expect(effects).toHaveLength(1);
      expect(effects[0]!.cut).toBeUndefined();
      expect(old.cut).toBeDefined();
      expect(now.offset).toBeCloseTo(old.offset + (now.when - old.when), 1);
    });
  });

  test("a looped fragment restarts from its start, where the mix does, and plays at the mix's gain", async () => {
    const root = await fixtureProject("preview-sound");
    await mkdir(join(root, "public"));
    const tone = new Float32Array(RATE).map(
      (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE),
    );
    await writeWav(join(root, "public", "tone.wav"), tone);
    const preview = await startPreview(root);
    const browser = await chromium.launch({
      args: ["--autoplay-policy=no-user-gesture-required"],
    });
    try {
      const page = await browser.newPage();
      await recordSound(page);
      await page.goto(preview.url);
      await page.waitForFunction(() =>
        document.querySelector(".time")?.textContent?.includes("/ 89 "),
      );
      await waitForDecoded(page, 1);
      await page.locator(".play").click();
      await page.waitForFunction(() => window.__scheduled.length === 1);
      const [source] = (await page.evaluate(() => window.__scheduled)) as [Scheduled];
      // From 0.05 s to the file's end, again and again; never from 0, where the file starts.
      expect(source).toMatchObject({ offset: 0.05, loop: true, loopEnd: 1 });
      expect(source.loopStart).toBeCloseTo(0.05, 6);
      // Its gain falls from 1 to 0.1 over the video's 90 frames.
      expect(source.gain).toEqual([
        { method: "setValueAtTime", value: 1, time: source.when },
        { method: "linearRampToValueAtTime", value: expect.closeTo(0.1, 6), time: source.when + 3 },
      ]);
      await page.close();
    } finally {
      await browser.close();
      await preview.stop();
    }
  });
});

describe("reel preview: background drafts", () => {
  /** Each chunk's state on the viewer's timeline, by the clip it starts with. */
  const states = (page: Page) =>
    page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>(".timeline-chunk"),
        (one) => one.dataset["state"],
      ),
    );
  const allReady = (page: Page) =>
    page.waitForFunction(
      () => {
        const chunks = Array.from(document.querySelectorAll<HTMLElement>(".timeline-chunk"));
        return chunks.length === 3 && chunks.every((one) => one.dataset["state"] === "ready");
      },
      null,
      { timeout: 60_000 },
    );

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
      await allReady(page);
      const edit = async (file: string, change: () => Promise<void>, stale: string[]) => {
        await change();
        // The first plan after the save: what went stale, one of them perhaps rendering already.
        await page.waitForFunction(
          () =>
            Array.from(document.querySelectorAll<HTMLElement>(".timeline-chunk")).some(
              (one) => one.dataset["state"] !== "ready",
            ),
          null,
          { polling: 10 },
        );
        const now = await states(page);
        expect(
          ["a", "b", "c"].filter((_, i) => now[i] !== "ready"),
          file,
        ).toEqual(stale);
        await allReady(page);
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
      await choose(page, "select.draft-size", "1");
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll<HTMLElement>(".timeline-chunk")).some(
          (one) => one.dataset["state"] !== "ready",
        ),
      );
      await allReady(page);
      expect(await shownWidth()).toBe(320);
    } finally {
      await browser.close();
      await preview.stop();
    }
  });

  test("playback shows a ready draft in step with the sound, and the exact live frame when paused", async () => {
    const root = await fixtureProject("preview-drafts");
    await mkdir(join(root, "public"));
    const tone = new Float32Array(RATE).map(
      (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE),
    );
    await writeWav(join(root, "public", "b.wav"), tone);
    await writeWav(join(root, "public", "c.wav"), tone);
    const preview = await startPreview(root);
    const browser = await chromium.launch({
      args: ["--autoplay-policy=no-user-gesture-required"],
    });
    try {
      const page = await browser.newPage();
      await recordSound(page);
      await page.goto(preview.url);
      await allReady(page);
      await page.locator(".play").click();
      await page.waitForFunction(() => window.__scheduled.length === 2);
      // b's tone starts at frame 30: on the sound's clock, the draft's frame and the transport's agree.
      const seen = await page.evaluate(
        () =>
          new Promise<{ draft: number; heard: number }[]>((resolve) => {
            const [tone] = window.__scheduled;
            const seen: { draft: number; heard: number }[] = [];
            const read = () => {
              const shown = Array.from(document.querySelectorAll("video")).find(
                (one) => one.classList.contains("stage-draft") && !one.hidden,
              );
              const heard = window.__heard();
              if (shown !== undefined && heard !== undefined && heard >= tone!.when) {
                const first = Number(shown.dataset["first"]);
                seen.push({
                  draft: first + shown.currentTime * 30,
                  heard: 30 + (heard - tone!.when) * 30,
                });
              }
              if (heard === undefined || heard < tone!.when + 0.6) requestAnimationFrame(read);
              else resolve(seen);
            };
            requestAnimationFrame(read);
          }),
      );
      expect(seen.length).toBeGreaterThan(10);
      for (const { draft, heard } of seen) expect(Math.abs(draft - heard)).toBeLessThan(2);
      // A seek while playing: c's draft takes over at the new position, not where it was.
      const box = (await page.locator(".timeline").boundingBox())!;
      await page.mouse.click(box.x + box.width * (65 / 80), box.y + box.height / 2);
      const apart = await page.waitForFunction(() => {
        const shown = Array.from(document.querySelectorAll<HTMLVideoElement>(".stage-draft")).find(
          (one) => !one.hidden && one.dataset["first"] === "50" && !one.seeking,
        );
        if (shown === undefined) return false;
        const frame = Number(/Frame (\d+)/.exec(document.querySelector(".time")!.textContent!)![1]);
        return { draft: 50 + shown.currentTime * 30, frame };
      });
      const { draft, frame } = (await apart.jsonValue()) as { draft: number; frame: number };
      expect(frame).toBeGreaterThanOrEqual(65);
      expect(Math.abs(draft - frame)).toBeLessThan(3);
      await page.locator(".play").click();
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll<HTMLVideoElement>(".stage-draft")).every(
          (one) => one.hidden && one.paused,
        ),
      );
      // A stopped server hears no saves: the viewer drops every draft.
      await preview.stop();
      await page.waitForFunction(() => document.querySelectorAll(".timeline-chunk").length === 0);
    } finally {
      await browser.close();
      await preview.stop();
    }
  });
});

/** `.reel/comments.md` with the five comments the review tests write, for `test/fixtures/preview` at f45. */
const MARKDOWN = `Review from reel preview: 5 comments. f45 is frame 45 of the video (30 fps, from 0); "label f5" is frame 5 counted from the start of the named clip label. Boxes are x,y width×height in video pixels (320×180, origin top left). Each target is the JSX line that drew it.

## 1 · f45 · label f5

- \`src/scenes/problem.tsx:9\` h2 "Rents doubled since 2015" at 200,40 344×32

Fit the headline inside the frame

## 2 · f45 · label f5

- \`src/scenes/problem.tsx:8\` div "Rents doubled since 2015 / 25" at 0,0 320×180

Darker background

## 3 · f45 · label f5

- \`src/video.tsx:17\` p "Up 12%" at 20,100 79×27
- \`src/scenes/problem.tsx:9\` h2 "Rents doubled since 2015" at 200,40 344×32

Align these two on the left edge

## 4 · f45 · label f5

- \`src/scenes/problem.tsx:9\` h2 "Rents doubled since 2015" at 200,40 344×32

> Rents

Say rose, not doubled

## 5 · f45 · label f5

- the whole frame

Too much empty space on the right
`;

const PROMPT = `(frame 45, frame 5 of clip label)
src/scenes/problem.tsx:9 h2 "Rents doubled since 2015"

Fit the headline inside the frame

---

(frame 45, frame 5 of clip label)
src/scenes/problem.tsx:8 div "Rents doubled since 2015 / 25"

Darker background

---

(frame 45, frame 5 of clip label)
src/video.tsx:17 p "Up 12%"
src/scenes/problem.tsx:9 h2 "Rents doubled since 2015"

Align these two on the left edge

---

(frame 45, frame 5 of clip label)
src/scenes/problem.tsx:9 h2 "Rents doubled since 2015"

> Rents

Say rose, not doubled

---

(frame 45, frame 5 of clip label)
the whole frame

Too much empty space on the right

---
`;
