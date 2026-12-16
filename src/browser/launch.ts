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

/**
 * Launches Playwright's headless Chromium. When its build is not installed,
 * throws one line naming the command that installs it, in place of
 * Playwright's boxed advice to run a bare `npx playwright install`.
 */
export async function launchChromium(options?: LaunchOptions): Promise<Browser> {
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
