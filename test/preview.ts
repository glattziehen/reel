import { spawn, type ChildProcess } from "node:child_process";
import { request } from "node:http";
import { createInterface } from "node:readline";
import type { Page } from "playwright";
import { cli } from "./reel.ts";

/** A running `reel preview --json` in `root`. */
export type Preview = {
  url: string;
  origin: string;
  child: ChildProcess;
  /** Resolves once the command has written `text` to stderr. */
  stderr(text: string): Promise<void>;
  stop(): Promise<number | null>;
};

export async function startPreview(root: string, ...args: string[]): Promise<Preview> {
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

/** The status of a raw HTTP request, with headers fetch() would not send. */
export function status(
  url: string,
  headers: Record<string, string>,
  method = "GET",
): Promise<number> {
  return new Promise((done, fail) => {
    const sent = request(url, { method, headers }, (response) => {
      response.resume();
      done(response.statusCode!);
    });
    sent.on("error", fail);
    sent.end();
  });
}

/** Picks `value` in a preview setting's `select`, which shows only while the settings are open. */
export async function choose(page: Page, select: string, value: string): Promise<void> {
  await page.locator(".settings-button").click();
  await page.locator(select).selectOption(value);
  await page.keyboard.press("Escape");
  await page.locator(".settings").waitFor({ state: "hidden" });
}

export const allDraftsReady = (page: Page) =>
  page.waitForFunction(
    () => {
      const chunks = Array.from(document.querySelectorAll<HTMLElement>(".timeline-chunk"));
      return chunks.length === 3 && chunks.every((one) => one.dataset["state"] === "ready");
    },
    null,
    { timeout: 60_000 },
  );

/** Sets the preview's speed on its slider, which shows only while the settings are open. */
export async function setSpeed(page: Page, speed: number): Promise<void> {
  await page.locator(".settings-button").click();
  await page.locator("input.speed").fill(String(speed));
  await page.keyboard.press("Escape");
  await page.locator(".settings").waitFor({ state: "hidden" });
}
