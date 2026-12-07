import { lstat, readdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { chromium } from "playwright";
import { findModel, findWhisper, MODEL_ENV, whisperHome } from "../../audio/words.ts";
import { locateProject } from "../../project/config.ts";
import { firstLine } from "../../tools.ts";
import { defineCommand } from "../command.ts";

type Tool = { name: string; found: boolean; version?: string; required: boolean };

/** The project's `.reel/`: Vite's cache, extracted video frames, contact sheets, findings. */
type Cache = { path: string; bytes: number };

/** How to install each tool; read when run, as the whisper home comes from the environment. */
function install(): Record<string, string> {
  const home = whisperHome() ?? "~/.cache/whisper.cpp";
  return {
    ffmpeg: "install FFmpeg with your package manager (apt install ffmpeg, brew install ffmpeg)",
    // reel's own Playwright: `npx playwright` in a project can fetch another
    // version, which installs a Chromium revision reel does not launch.
    chromium: `run \`node ${JSON.stringify(join(dirname(createRequire(import.meta.url).resolve("playwright/package.json")), "cli.js"))} install chromium\``,
    "whisper-cli": `optional, for word timestamps in \`reel audio\`: "Word timings" in the reel skill's voiceover.md builds it into ${home} in about a minute; or brew install whisper-cpp`,
    "whisper-model": `optional, for word timestamps in \`reel audio\`: a ggml model from huggingface.co/ggerganov/whisper.cpp (ggml-base.bin for any language, ggml-base.en.bin for English only) at ${home}/model.bin, or named by ${MODEL_ENV}`,
  };
}

export const doctor = defineCommand({
  usage: "reel doctor [--json]",
  summary:
    "Report the external tools reel uses and how to install missing ones, and the size of the project's cache. Exits 1 when FFmpeg or Chromium is missing.",
  options: {},
  maxPositionals: 0,
  async run() {
    const [tools, cache] = await Promise.all([
      Promise.all([ffmpeg(), browser(), whisper(), whisperModel()]),
      projectCache(),
    ]);
    const hints = install();
    const width = Math.max(...tools.map((tool) => tool.name.length));
    const text = tools
      .map((tool) => {
        const status = tool.found ? `ok ${tool.version ?? ""}`.trimEnd() : "missing";
        return `${tool.name.padEnd(width)}  ${tool.found ? status : `${status}: ${hints[tool.name]}`}`;
      })
      .join("\n");
    const cacheLine =
      cache === undefined
        ? []
        : [
            // Not all of `.reel/`: it also holds the user's review comments.
            `${"cache".padEnd(width)}  ${megabytes(cache.bytes)} in ${cache.path}; delete ${join(cache.path, "cache")} to free the space, reel recreates what it needs`,
          ];
    return {
      json: cache === undefined ? { tools } : { tools, cache },
      text: [text, ...cacheLine].join("\n"),
      findings: [],
      failed: tools.some((tool) => tool.required && !tool.found),
    };
  },
});

async function ffmpeg(): Promise<Tool> {
  const line = await firstLine("ffmpeg", ["-version"]);
  return tool("ffmpeg", true, line, /^ffmpeg version (\S+)/);
}

async function whisper(): Promise<Tool> {
  const found = await findWhisper();
  return tool("whisper-cli", false, found?.version, /version:?\s+(\S+)/);
}

/** The build `reel` launches: Playwright's default headless Chromium. */
async function browser(): Promise<Tool> {
  try {
    const instance = await chromium.launch();
    const version = instance.version();
    await instance.close();
    return { name: "chromium", found: true, version, required: true };
  } catch {
    return { name: "chromium", found: false, required: true };
  }
}

async function whisperModel(): Promise<Tool> {
  const path = await findModel(undefined);
  const found =
    path !== undefined && ((await stat(path).catch(() => undefined))?.isFile() ?? false);
  return { name: "whisper-model", found, required: false };
}

function tool(name: string, required: boolean, line: string | undefined, pattern: RegExp): Tool {
  if (line === undefined) return { name, found: false, required };
  const version = pattern.exec(line)?.[1];
  return version === undefined
    ? { name, found: true, required }
    : { name, found: true, version, required };
}

/**
 * The `.reel/` of the project around the current directory, if any. What
 * reel writes there is kept without a bound, and deleting it is always safe.
 */
async function projectCache(): Promise<Cache | undefined> {
  const root = await locateProject(".").catch(() => undefined);
  if (root === undefined) return undefined;
  const path = join(root, ".reel");
  return { path, bytes: await sizeOf(path) };
}

/** Bytes of the regular files under `path`; links are not followed. */
async function sizeOf(path: string): Promise<number> {
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return 0;
  if (!info.isDirectory()) return info.isFile() ? info.size : 0;
  const names = await readdir(path).catch(() => []);
  const sizes = await Promise.all(names.map((name) => sizeOf(join(path, name))));
  return sizes.reduce((sum, size) => sum + size, 0);
}

function megabytes(bytes: number): string {
  return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
}
