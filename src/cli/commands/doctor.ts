import { access, constants, lstat, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "playwright";
import { installChromium, launchChromium } from "../../browser/launch.ts";
import { findModel, findWhisper, MODEL_ENV, whisperHome } from "../../audio/words.ts";
import { locateProject } from "../../project/config.ts";
import { firstLine } from "../../tools.ts";
import { defineCommand } from "../command.ts";

type Tool = { name: string; found: boolean; version?: string; required: boolean };

/**
 * What draws WebGL: `unavailable` when Chromium creates no context, `unknown`
 * when it does not name its renderer. `fix` says what to do about a GPU it
 * does not use.
 */
type Webgl = { device: "gpu" | "cpu" | "unavailable" | "unknown"; renderer?: string; fix?: string };

/** The project's `.reel/`: Vite's cache, extracted video frames, contact sheets, findings. */
type Cache = { path: string; bytes: number };

/** How to install each tool; read when run, as the whisper home comes from the environment. */
function install(): Record<string, string> {
  const home = whisperHome() ?? "~/.cache/whisper.cpp";
  return {
    ffmpeg: "install FFmpeg with your package manager (apt install ffmpeg, brew install ffmpeg)",
    chromium: `run \`${installChromium()}\``,
    "whisper-cli": `optional, for word timestamps in \`reel audio\`: install whisper-cli on PATH or at ${home}/whisper-cli`,
    "whisper-model": `optional, for word timestamps in \`reel audio\`: put a ggml model at ${home}/model.bin or set ${MODEL_ENV} to its path`,
  };
}

export const doctor = defineCommand({
  usage: "reel doctor [--json]",
  summary:
    "Report the external tools reel uses and how to install missing ones, whether WebGL draws on the GPU, and the size of the project's cache. Exits 1 when FFmpeg or Chromium is missing.",
  options: {},
  maxPositionals: 0,
  async run() {
    const [{ chromium, webgl }, ffmpegTool, whisperTool, model, cache] = await Promise.all([
      browser(),
      ffmpeg(),
      whisper(),
      whisperModel(),
      projectCache(),
    ]);
    const tools = [ffmpegTool, chromium, whisperTool, model];
    const hints = install();
    const width = Math.max(...tools.map((tool) => tool.name.length));
    const text = tools
      .map((tool) => {
        const status = tool.found ? `ok ${tool.version ?? ""}`.trimEnd() : "missing";
        return `${tool.name.padEnd(width)}  ${tool.found ? status : `${status}: ${hints[tool.name]}`}`;
      })
      .join("\n");
    const webglLine =
      webgl === undefined
        ? []
        : [
            `${"webgl".padEnd(width)}  ${[`${webgl.device}${webgl.renderer === undefined ? "" : `: ${webgl.renderer}`}`, webgl.fix].filter(Boolean).join("; ")}`,
          ];
    const cacheLine =
      cache === undefined
        ? []
        : [
            // Not all of `.reel/`: it also holds the user's review comments.
            `${"cache".padEnd(width)}  ${megabytes(cache.bytes)} in ${cache.path}; delete ${join(cache.path, "cache")} to free the space, reel recreates what it needs`,
          ];
    return {
      json: { tools, webgl, cache },
      text: [text, ...webglLine, ...cacheLine].join("\n"),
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

/** The build `reel` launches, Playwright's default headless Chromium, and what draws its WebGL. */
async function browser(): Promise<{ chromium: Tool; webgl?: Webgl }> {
  const tool = { name: "chromium", required: true };
  try {
    const instance = await launchChromium();
    try {
      const chromium = { ...tool, found: true, version: instance.version() };
      const webgl = await webglOf(instance).catch((): Webgl => ({ device: "unknown" }));
      return { chromium, webgl };
    } finally {
      await instance.close();
    }
  } catch {
    return { chromium: { ...tool, found: false } };
  }
}

async function webglOf(instance: Browser): Promise<Webgl> {
  const page = await instance.newPage();
  const context = await page.evaluate(() => {
    // The version three.js asks for.
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl === null) return undefined;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return { renderer: info && (gl.getParameter(info.UNMASKED_RENDERER_WEBGL) as string | null) };
  });
  if (context !== undefined && !context.renderer) return { device: "unknown" };
  const renderer = context?.renderer ?? undefined;
  if (renderer !== undefined && !/SwiftShader|llvmpipe/.test(renderer)) {
    return { device: "gpu", renderer };
  }
  const fix = await gpuFix();
  return {
    ...(renderer === undefined ? { device: "unavailable" } : { device: "cpu", renderer }),
    ...(fix === undefined ? {} : { fix }),
  };
}

/** What to do or check so that Chromium uses this machine's GPU; on Linux, only if it shows one. */
async function gpuFix(): Promise<string | undefined> {
  if (process.platform === "darwin") {
    return "Chromium could not use this Mac's GPU: a sandbox can block it, so run reel outside one";
  }
  const devices = await readdir("/dev/dri").catch(() => []);
  const gpus = devices
    .filter((name) => name.startsWith("renderD"))
    .map((name) => `/dev/dri/${name}`);
  if (gpus.length === 0) return undefined;
  const closed: string[] = [];
  for (const gpu of gpus) {
    await access(gpu, constants.R_OK | constants.W_OK).catch(() => closed.push(gpu));
  }
  if (closed.length === gpus.length) {
    return `this user cannot open the GPU at ${closed.join(", ")}: check its permissions; often \`sudo usermod -aG render $USER\` and a new login give access`;
  }
  return `there is a GPU: check that its Vulkan driver is installed (Intel or AMD on Ubuntu: \`sudo apt install mesa-vulkan-drivers\`) and that no VK_* variable hides it${closed.length === 0 ? "" : `, and that this user can open ${closed.join(", ")}`}`;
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
