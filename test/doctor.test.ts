import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { describe, expect, test } from "vitest";
import { pathWith } from "./audio.ts";
import { cli, CPU_ONLY, project, reelWith } from "./reel.ts";
import { tempDir } from "./temp.ts";

/**
 * Where Playwright installed its browsers, which it otherwise looks for in
 * the cache the tests replace: an `ms-playwright` ancestor of Chromium.
 */
const BROWSERS = ((): NodeJS.ProcessEnv => {
  const named = process.env["PLAYWRIGHT_BROWSERS_PATH"];
  if (named !== undefined) return { PLAYWRIGHT_BROWSERS_PATH: named };
  let dir = chromium.executablePath();
  while (basename(dir) !== "ms-playwright" && dirname(dir) !== dir) dir = dirname(dir);
  return basename(dir) === "ms-playwright" ? { PLAYWRIGHT_BROWSERS_PATH: dir } : {};
})();

type Tool = { name: string; found: boolean; version?: string; required: boolean };

/**
 * Runs `reel doctor` in `cwd` with only the given PATH and environment, and
 * an empty cache unless `env` names one: not the user's whisper.cpp.
 */
async function doctor(cwd: string, env: NodeJS.ProcessEnv, ...args: string[]) {
  const cache = await tempDir("cache");
  // Playwright finds its browsers in the cache, which is replaced: name them.
  const browsers = { ...BROWSERS, HOME: process.env.HOME };
  return reelWith({ cwd, env: { ...browsers, XDG_CACHE_HOME: cache, ...env } }, "doctor", ...args);
}

// Each run launches Chromium, so each asserts as much as it can.
describe("reel doctor", () => {
  test("with every tool present in a project, exits 0 and reports versions and the size of .reel/", async () => {
    const dir = await project({});
    await mkdir(join(dir, ".reel/cache/video/abc"), { recursive: true });
    await writeFile(join(dir, ".reel/cache/video/abc/0.jpg"), Buffer.alloc(1500));
    await writeFile(join(dir, ".reel/findings.json"), Buffer.alloc(500));
    const path = await pathWith(["ffmpeg"], {
      "whisper-cli": `echo "whisper.cpp version: 1.9.6"`,
    });
    const model = join(path, "ggml-base.en.bin");
    await writeFile(model, "fake model");

    const result = await doctor(dir, { PATH: path, REEL_WHISPER_MODEL: model }, "--json");

    const { tools, cache } = JSON.parse(result.stdout) as { tools: Tool[]; cache: unknown };
    expect(result.code).toBe(0);
    expect(tools.map(({ name, found, required }) => ({ name, found, required }))).toEqual([
      { name: "ffmpeg", found: true, required: true },
      { name: "chromium", found: true, required: true },
      { name: "whisper-cli", found: true, required: false },
      { name: "whisper-model", found: true, required: false },
    ]);
    expect(tools[0]!.version).toMatch(/^\S+$/);
    expect(tools[1]!.version).toMatch(/^\d+\.\d+/);
    expect(tools[2]!.version).toBe("1.9.6");
    expect(tools[3]).not.toHaveProperty("version");
    expect(cache).toEqual({ path: join(dir, ".reel"), bytes: 2000 });
  });

  test("without FFmpeg, exits 1 and says how to install it; outside a project, reports no cache", async () => {
    const path = await tempDir("path");

    const result = await doctor(path, { PATH: path }, "--json");

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual({
      tools: [
        { name: "ffmpeg", found: false, required: true },
        expect.objectContaining({ name: "chromium", found: true, required: true }),
        { name: "whisper-cli", found: false, required: false },
        { name: "whisper-model", found: false, required: false },
      ],
      webgl: expect.objectContaining({
        device: expect.stringMatching(/^(gpu|cpu)$/),
        renderer: expect.any(String),
      }),
    });
  });

  test.runIf(process.platform === "linux")(
    "without a usable GPU driver, says WebGL draws on the CPU and still exits 0",
    async () => {
      const path = await pathWith(["ffmpeg"]);

      const result = await doctor(path, { PATH: path, ...CPU_ONLY });

      expect(result.code).toBe(0);
      expect(result.stdout).toMatch(/^webgl +cpu: .*SwiftShader/m);
    },
  );

  test.runIf(process.platform === "linux")(
    "when Chromium has no WebGL, says it is unavailable and still exits 0",
    async () => {
      const path = await pathWith(["ffmpeg"]);
      const env = { PATH: path, VK_DRIVER_FILES: "/nonexistent" };

      const [text, json] = await Promise.all([doctor(path, env), doctor(path, env, "--json")]);

      expect([text.code, json.code]).toEqual([0, 0]);
      expect(text.stdout).toMatch(/^webgl +unavailable/m);
      const { webgl } = JSON.parse(json.stdout);
      expect(webgl).toMatchObject({ device: "unavailable" });
      expect(webgl).not.toHaveProperty("renderer");
    },
  );

  test.runIf(process.platform === "darwin")(
    "in a sandbox that blocks the Mac's GPU, says WebGL draws on the CPU and why",
    async () => {
      const path = await pathWith(["ffmpeg"]);

      const { stdout } = await promisify(execFile)(
        "/usr/bin/sandbox-exec",
        ["-p", "(version 1)(allow default)(deny iokit-open)", process.execPath, cli, "doctor"],
        { cwd: path },
      );

      expect(stdout).toMatch(/^webgl +cpu: .*SwiftShader.*; .*a sandbox can block it/m);
    },
  );

  test("finds whisper-cli and model.bin in the cache's whisper.cpp/", async () => {
    const path = await pathWith(["ffmpeg"]);
    const cache = await tempDir("cache");
    await mkdir(join(cache, "whisper.cpp"));
    await writeFile(
      join(cache, "whisper.cpp/whisper-cli"),
      `#!/bin/sh\necho "whisper.cpp version: 1.9.6"\n`,
      {
        mode: 0o755,
      },
    );
    await writeFile(join(cache, "whisper.cpp/model.bin"), "fake model");

    const result = await doctor(path, { PATH: path, XDG_CACHE_HOME: cache }, "--json");

    expect(JSON.parse(result.stdout).tools.slice(2)).toEqual([
      { name: "whisper-cli", found: true, version: "1.9.6", required: false },
      { name: "whisper-model", found: true, required: false },
    ]);
  });

  test("as text, names what is missing and the size of .reel/", async () => {
    const dir = await project({});
    const path = await tempDir("path");

    const text = await doctor(dir, { PATH: path });

    expect(text.code).toBe(1);
    expect(text.stdout).toMatch(/^ffmpeg +missing: install FFmpeg/m);
    expect(text.stdout).toMatch(/^whisper-cli +missing: .*install whisper-cli on PATH/m);
    expect(text.stdout).toMatch(/^whisper-model +missing: .*ggml model at .*model\.bin/m);
    expect(text.stdout).toMatch(/^cache +0\.0 MB in .*\.reel; delete .*\.reel\/cache to free/m);
  });
});
