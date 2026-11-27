import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { pathWith } from "./audio.ts";
import { project, reelWith } from "./reel.ts";
import { tempDir } from "./temp.ts";

type Tool = { name: string; found: boolean; version?: string; required: boolean };

/** Runs `reel doctor` with only the given PATH and environment. */
async function doctor(env: NodeJS.ProcessEnv, ...args: string[]) {
  // Playwright finds its browsers through HOME; keep it.
  return reelWith({ env: { HOME: process.env.HOME, ...env } }, "doctor", ...args);
}

describe("reel doctor", () => {
  test("with FFmpeg and Chromium present, exits 0 and reports their versions", async () => {
    const path = await pathWith(["ffmpeg"]);

    const result = await doctor({ PATH: path }, "--json");

    const { tools } = JSON.parse(result.stdout) as { tools: Tool[] };
    expect(result.code).toBe(0);
    expect(tools.map(({ name, found, required }) => ({ name, found, required }))).toEqual([
      { name: "ffmpeg", found: true, required: true },
      { name: "chromium", found: true, required: true },
      { name: "whisper-cli", found: false, required: false },
      { name: "whisper-model", found: false, required: false },
    ]);
    expect(tools[0]!.version).toMatch(/^\S+$/);
    expect(tools[1]!.version).toMatch(/^\d+\.\d+/);
  });

  test("without FFmpeg, exits 1 and says how to install it", async () => {
    const path = await tempDir("path");

    const json = await doctor({ PATH: path }, "--json");
    const text = await doctor({ PATH: path });

    expect(json.code).toBe(1);
    expect((JSON.parse(json.stdout) as { tools: Tool[] }).tools[0]).toEqual({
      name: "ffmpeg",
      found: false,
      required: true,
    });
    expect(text.code).toBe(1);
    expect(text.stdout).toMatch(/^ffmpeg +missing: install FFmpeg/m);
  });

  test("finds whisper-cli and the model named by REEL_WHISPER_MODEL", async () => {
    const path = await pathWith(["ffmpeg"], {
      "whisper-cli": `echo "whisper.cpp version: 1.9.6"`,
    });
    const model = join(path, "ggml-base.en.bin");
    await writeFile(model, "fake model");

    const result = await doctor({ PATH: path, REEL_WHISPER_MODEL: model }, "--json");

    const { tools } = JSON.parse(result.stdout) as { tools: Tool[] };
    expect(result.code).toBe(0);
    expect(tools.slice(2)).toEqual([
      { name: "whisper-cli", found: true, version: "1.9.6", required: false },
      { name: "whisper-model", found: true, required: false },
    ]);
  });

  test("reports the size of the project's cache, and none outside a project", async () => {
    const dir = await project({ "scene.html": "", "scene.js": "" });
    await mkdir(join(dir, ".reel/cache/video/abc"), { recursive: true });
    await writeFile(join(dir, ".reel/cache/video/abc/0.jpg"), Buffer.alloc(1500));
    await writeFile(join(dir, ".reel/cache/video/abc/1.jpg"), Buffer.alloc(500));
    const path = await pathWith(["ffmpeg"]);

    const inside = await doctor({ PATH: path }, dir, "--json");
    const text = await doctor({ PATH: path }, dir);
    const outside = await doctor({ PATH: path }, path, "--json");

    expect(JSON.parse(inside.stdout).cache).toEqual({
      path: join(dir, ".reel/cache"),
      bytes: 2000,
    });
    expect(text.stdout).toMatch(/^cache +0\.0 MB in .*\.reel\/cache; delete it/m);
    expect(JSON.parse(outside.stdout)).not.toHaveProperty("cache");
  });
});
