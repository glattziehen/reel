import { mountModule } from "./mount.ts";

/** Written into the page by the server as JSON in `#reel-boot`. */
export type Boot = {
  width: number;
  height: number;
  fps: number;
  /** URL paths of the project's shared stylesheets. */
  shared: string[];
  /** Project-relative module directory; `""` for the root. */
  module: string;
};

/** The page contract the renderer drives. */
export type ReelPage = { duration: number; fps: number; seek(t: number): Promise<void> };

declare global {
  interface Window {
    __reel?: ReelPage;
  }
}

async function boot(): Promise<void> {
  const boot = JSON.parse(document.getElementById("reel-boot")?.textContent ?? "null") as Boot;
  const stage = document.getElementById("reel-stage");
  if (stage === null) throw new Error("reel: the page has no #reel-stage");
  const sheets = await Promise.all(boot.shared.map(loadSheet));
  // One sheet object serves the document (for @font-face and :root tokens) and every shadow root.
  document.adoptedStyleSheets = sheets;
  const moduleUrl = new URL(boot.module === "" ? "/" : `/${boot.module}/`, location.origin);
  const root = await mountModule(stage, moduleUrl, boot.module, { ...boot, sheets });
  window.__reel = { duration: root.duration, fps: boot.fps, seek: root.seek };
}

async function loadSheet(path: string): Promise<CSSStyleSheet> {
  const url = new URL(path, location.origin);
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`cannot load shared stylesheet ${path}: HTTP ${response.status}`);
  // baseURL makes url() in the sheet resolve against the stylesheet, as with <link>.
  const sheet = new CSSStyleSheet({ baseURL: url.href });
  sheet.replaceSync(await response.text());
  return sheet;
}

await boot();
