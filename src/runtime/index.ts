import { loaded, mountModule, stylesheetLink } from "./mount.ts";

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
  // In the document, shared stylesheets provide @font-face rules and :root tokens.
  const links = boot.shared.map((path) => stylesheetLink(path));
  document.head.append(...links);
  await Promise.all(links.map(loaded));
  const root = await mountModule(stage, moduleUrl(boot.module), boot.module, boot);
  window.__reel = { duration: root.duration, fps: boot.fps, seek: root.seek };
}

/** The module directory's URL, each segment encoded so `#` or `?` in a name stay part of the path. */
function moduleUrl(module: string): URL {
  const path = module === "" ? "/" : `/${module.split("/").map(encodeURIComponent).join("/")}/`;
  return new URL(path, location.origin);
}

await boot();
