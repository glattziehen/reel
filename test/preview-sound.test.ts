import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { CHUNKS_PATH } from "../src/viewer/protocol.ts";
import { RATE, writeWav } from "./audio.ts";
import { fileSecond, recordSound, waitForDecoded, watchPlayback, type Scheduled } from "./sound.ts";
import { setSpeed, startPreview } from "./preview.ts";
import { fixtureProject } from "./reel.ts";

describe("reel preview: sound over time", () => {
  let browser: Browser;
  let shared: Awaited<ReturnType<typeof mixPreview>>;
  beforeAll(async () => {
    browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
    shared = await mixPreview(3);
  });
  afterAll(async () => {
    await browser?.close();
    await shared?.stop();
  });

  async function mixPreview(seconds: number) {
    const root = await fixtureProject("preview-mix");
    await mkdir(join(root, "public"));
    for (const [file, length] of Object.entries({ "music.wav": 5, "effect.wav": seconds })) {
      const tone = new Float32Array(Math.round(length * RATE)).map(
        (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE),
      );
      await writeWav(join(root, "public", file), tone);
    }

    return { ...(await startPreview(root)), root };
  }

  async function soundPage() {
    const page = await browser.newPage();
    // Only the live picture is under test here. Draft playback has its own sync test.
    await page.route(`**${CHUNKS_PATH}`, (route) => route.fulfill({ status: 204 }));
    await recordSound(page);
    return page;
  }

  // Only read-only cases share Vite. Each page has its own context and audio clock.
  async function withMix(
    use: (page: Page, root: string) => Promise<void>,
    options: { effect?: number; edit?: boolean; route?: (page: Page) => Promise<void> } = {},
  ) {
    const preview =
      options.edit || options.effect !== undefined ? await mixPreview(options.effect ?? 3) : shared;
    try {
      const page = await soundPage();
      try {
        await options.route?.(page);
        await page.goto(preview.url, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() =>
          document.querySelector(".time")?.textContent?.includes("/ 119 "),
        );
        await use(page, preview.root);
      } finally {
        await page.close();
      }
    } finally {
      if (preview !== shared) await preview.stop();
    }
  }

  test("through slow frames every track plays whole, in place, and the picture follows it", async () => {
    // The effect's file ends on its clip's last frame, as a voice-over take does.
    await withMix(async (page) => {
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
    await withMix(async (page) => {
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

  test("a long file's first play at a new speed starts every track on time", async () => {
    await withMix(
      async (page) => {
        await waitForDecoded(page, 2);
        await setSpeed(page, 0.5);
        await page.locator(".play").click();
        await page.waitForFunction(() => window.__scheduled.length === 2);
        const scheduled = await page.evaluate(() => window.__scheduled);
        // Stretching two minutes takes far longer than the lead tracks are scheduled with.
        expect(scheduled.filter((one) => one.called > one.when)).toEqual([]);
      },
      { effect: 120 },
    );
  });

  test("a seek while playing sounds from the new position at once", async () => {
    await withMix(async (page) => {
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
    await withMix(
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
      {
        effect: 5,
        route: async (page) => {
          await page.route("**/effect.wav", async (route) => {
            await new Promise((resolve) => setTimeout(resolve, 2000));
            await route.continue();
          });
        },
      },
    );
  });

  test("a sound file replaced while playing plays as it is now", async () => {
    await withMix(
      async (page, root) => {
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
      },
      { edit: true },
    );
  });

  test("a looped fragment restarts from its start, where the mix does, and plays at the mix's gain", async () => {
    const root = await fixtureProject("preview-sound");
    await mkdir(join(root, "public"));
    const tone = new Float32Array(RATE).map(
      (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE),
    );
    await writeWav(join(root, "public", "tone.wav"), tone);

    const page = await soundPage();
    const preview = await startPreview(root);
    try {
      await page.goto(preview.url, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() =>
        document.querySelector(".time")?.textContent?.includes("/ 89 "),
      );
      await waitForDecoded(page, 1);
      await page.locator(".play").click();
      await page.waitForFunction(() => window.__scheduled.length > 0);
      const scheduled = await page.evaluate(() => window.__scheduled);
      expect(scheduled).toHaveLength(1);
      const source = scheduled[0]!;
      // From 0.05 s to the file's end, again and again; never from 0, where the file starts.
      expect(source).toMatchObject({ offset: 0.05, loop: true, loopEnd: 1 });
      expect(source.loopStart).toBeCloseTo(0.05, 6);
      // Its gain falls from 1 to 0.1 over the video's 90 frames.
      expect(source.gain).toEqual([
        { method: "setValueAtTime", value: 1, time: source.when },
        { method: "linearRampToValueAtTime", value: expect.closeTo(0.1, 6), time: source.when + 3 },
      ]);
    } finally {
      await page.close();
      await preview.stop();
    }
  });
});
