import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { chromium, type Browser, type LaunchOptions } from "playwright";

/**
 * The command that installs the Chromium reel launches. It runs reel's own
 * Playwright: `npx playwright` in a project can fetch another version, which
 * installs a Chromium revision reel does not launch.
 */
export function installChromium(): string {
  const playwright = dirname(createRequire(import.meta.url).resolve("playwright/package.json"));
  return `node ${JSON.stringify(join(playwright, "cli.js"))} install chromium`;
}

/** Text and edges stay on the CPU: GPUs draw them differently, so the same 2D frame would differ between machines. */
const pageOnCpu = ["--disable-gpu-rasterization", "--disable-gpu-compositing"];

/**
 * Draws WebGL, and only WebGL, on the GPU where there is a usable one. Without
 * one, Chromium falls back to its own CPU renderer, SwiftShader. Only the
 * platforms measured.
 */
const webglOnGpu: Partial<Record<NodeJS.Platform, LaunchOptions>> = {
  darwin: { args: ["--use-angle=metal", ...pageOnCpu] },
  linux: {
    args: [
      "--use-angle=vulkan",
      // On a device Chromium blocks, WebGL would fail, not fall back.
      "--ignore-gpu-blocklist",
      ...pageOnCpu,
    ],
    // Hides lavapipe, Mesa's CPU driver, which Chromium would take for a
    // GPU. It draws WebGL too, but its version is the machine's; SwiftShader
    // comes with Chromium, so every machine without a GPU has the same one.
    env: {
      ...process.env,
      VK_LOADER_DRIVERS_DISABLE: ["*lvp_icd*", process.env["VK_LOADER_DRIVERS_DISABLE"]]
        .filter(Boolean)
        .join(","),
    },
  },
};

/**
 * Launches Playwright's headless Chromium, with WebGL on the GPU if possible.
 * When its build is not installed, throws one line naming the command that
 * installs it, in place of Playwright's boxed advice to run a bare
 * `npx playwright install`.
 */
export async function launchChromium(args: string[] = []): Promise<Browser> {
  const options = webglOnGpu[process.platform];
  const browser = await launch({ ...options, args: [...(options?.args ?? []), ...args] });
  if (process.platform === "linux") await gpuStarted(browser);
  return browser;
}

/**
 * Waits until Chromium's GPU process runs. A screenshot in flight when it
 * starts fails or never comes, and a Vulkan driver takes long enough to load
 * for that to happen: 16 of 514 launches on a busy machine, none with the wait.
 * Only for Linux: on macOS the wait made failed screenshots more frequent; see
 * `retryScreenshot`.
 */
async function gpuStarted(browser: Browser): Promise<void> {
  try {
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send("SystemInfo.getInfo");
    await cdp.detach();
  } catch (error) {
    await browser.close();
    throw error;
  }
}

async function launch(options: LaunchOptions): Promise<Browser> {
  try {
    return await chromium.launch(options);
  } catch (error) {
    const missing =
      error instanceof Error ? /Executable doesn't exist at (.+)/.exec(error.message) : null;
    if (missing === null) throw error;
    throw new Error(
      `Chromium is not installed at ${missing[1]!.trim()}; run \`${installChromium()}\``,
    );
  }
}
