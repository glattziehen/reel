import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { pathWith } from "./audio.ts";
import { project, reelWith } from "./reel.ts";
import { tempDir } from "./temp.ts";

type Tool = { name: string; found: boolean; version?: string; required: boolean };

/** Runs `reel doctor` in `cwd` with only the given PATH and environment. */
async function doctor(cwd: string, env: NodeJS.ProcessEnv, ...args: string[]) {
  // Playwright finds its browsers through HOME; keep it.
  return reelWith({ cwd, env: { HOME: process.env.HOME, ...env } }, "doctor", ...args);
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
    });
  });

  test("as text, names what is missing and the size of .reel/", async () => {
    const dir = await project({});
    const path = await tempDir("path");

    const text = await doctor(dir, { PATH: path });

    expect(text.code).toBe(1);
    expect(text.stdout).toMatch(/^ffmpeg +missing: install FFmpeg/m);
    expect(text.stdout).toMatch(/^cache +0\.0 MB in .*\.reel; delete .*\.reel\/cache to free/m);
  });
});
