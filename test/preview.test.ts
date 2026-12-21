import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Frame, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { CHUNKS_PATH } from "../src/viewer/protocol.ts";
import { RATE, writeWav } from "./audio.ts";
import { fileSecond, recordSound, waitForDecoded, watchPlayback, type Scheduled } from "./sound.ts";
import { colourVideo, nearest, solidGif } from "./media.ts";
import { startPreview, type Preview } from "./preview.ts";
import { fixtureProject, pixel, reelIn, withWorkers } from "./reel.ts";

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
