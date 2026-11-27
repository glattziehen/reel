import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname } from "node:path";
import { runtimeDir } from "../assets.ts";
import type { ModuleRef } from "../project/config.ts";
import { VIDEO_CACHE } from "../media/video.ts";
import { locateInside, rootAt, type Root } from "../project/paths.ts";
import { inlineStyles } from "../project/tree.ts";
import type { Boot } from "../runtime/index.ts";
import { PAGE_PATH, RUNTIME_PREFIX, STYLE_FILE } from "../runtime/protocol.ts";

export type Server = {
  /** Origin the page is served from, e.g. `http://127.0.0.1:41234`. */
  origin: string;
  /** URL of the page that mounts the module. */
  pageUrl: string;
  close(): Promise<void>;
};

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

/**
 * Serves the project directory, the runtime bundle under `/__reel/runtime/`,
 * and the page that boots the runtime on the module at `/__reel/page`.
 * Extracted video frames come from `cacheRoot`'s `.reel/cache/video/`
 * (default the project's), so a `reel diff` base tree shares the working
 * project's frames. Listens on a free loopback port.
 */
export async function startServer(
  ref: ModuleRef,
  options: { capture?: boolean; cacheRoot?: string } = {},
): Promise<Server> {
  const page = pageHtml({
    capture: options.capture ?? false,
    width: ref.config.width,
    height: ref.config.height,
    fps: ref.config.fps,
    shared: ref.config.shared.map(urlPath),
    module: ref.module,
  });
  const project = await rootAt(ref.projectRoot);
  const cache = await rootAt(options.cacheRoot ?? ref.projectRoot);
  const runtime = await rootAt(runtimeDir);
  const styles = new ModuleStyles();
  const server = createServer((request, response) => {
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (path === PAGE_PATH) {
      response.writeHead(200, { "content-type": contentTypes[".html"] }).end(page);
      return;
    }
    const styleId = STYLE_FILE.exec(path)?.[1];
    if (styleId !== undefined) {
      void sendStyle(response, styles, project, path, styleId);
      return;
    }
    void (path.startsWith(RUNTIME_PREFIX)
      ? sendFile(response, runtime, path.slice(RUNTIME_PREFIX.length))
      : sendFile(response, path.startsWith(`/${VIDEO_CACHE}/`) ? cache : project, path));
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", fail);
      done();
    });
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    pageUrl: `${origin}${PAGE_PATH}`,
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        // Keep-alive connections would otherwise hold close() open for seconds.
        server.closeAllConnections();
      }),
  };
}

/**
 * The `<style>` texts of the project's modules by SHA-1 id. A directory's
 * `scene.html` is read on the first request for one of its styles, once
 * however many workers ask, so pages need no round trip to register them.
 */
class ModuleStyles {
  private readonly byId = new Map<string, string>();
  /** Per directory, the ids of the styles its `scene.html` holds. */
  private readonly read = new Map<string, Promise<Set<string>>>();

  async find(project: Root, dir: string, id: string): Promise<string | undefined> {
    // A cached read may predate an edit to scene.html; a miss reads it again.
    // A style is served only from a directory that has it, so a URL answers
    // the same whatever other directories were read before.
    for (const fresh of [false, true]) {
      let reading = this.read.get(dir);
      if (reading === undefined || fresh) {
        reading = this.readDir(project, dir);
        this.read.set(dir, reading);
      }
      if ((await reading).has(id)) return this.byId.get(id);
    }
    return undefined;
  }

  private async readDir(project: Root, dir: string): Promise<Set<string>> {
    const ids = new Set<string>();
    const located = await locateInside(project, `${dir}/scene.html`);
    if (typeof located === "string") return ids;
    for (const css of inlineStyles(await readFile(located.real, "utf8"))) {
      const id = createHash("sha1").update(css).digest("hex");
      this.byId.set(id, css);
      ids.add(id);
    }
    return ids;
  }
}

async function sendStyle(
  response: ServerResponse,
  styles: ModuleStyles,
  project: Root,
  path: string,
  id: string,
): Promise<void> {
  const css = await styles
    .find(project, path.slice(0, path.lastIndexOf("/")), id)
    .catch(() => undefined);
  if (css === undefined) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": contentTypes[".css"] }).end(css);
}

/** `/a b/c.css` → `/a%20b/c.css`: each segment encoded, so `#` or `?` in a name stay part of the path. */
function urlPath(path: string): string {
  return `/${path.split("/").map(encodeURIComponent).join("/")}`;
}

async function sendFile(response: ServerResponse, root: Root, path: string): Promise<void> {
  const located = await locateInside(root, path);
  // 403 tells the page a module exists but lies outside the project.
  if (located === "outside") {
    response.writeHead(403).end();
    return;
  }
  const file = located === "missing" ? undefined : located.real;
  const info = file === undefined ? undefined : await stat(file).catch(() => undefined);
  if (file === undefined || info === undefined || !info.isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    "content-type": contentTypes[extname(file).toLowerCase()] ?? "application/octet-stream",
    "content-length": info.size,
    "cache-control": "no-store",
  });
  createReadStream(file)
    .on("error", () => response.destroy())
    .pipe(response);
}

function pageHtml(boot: Boot): string {
  const json = JSON.stringify(boot).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
html, body { margin: 0; overflow: hidden; }
#reel-stage { position: relative; width: ${boot.width}px; height: ${boot.height}px; overflow: hidden; }
</style>
<script type="application/json" id="reel-boot">${json}</script>
<script type="module" src="${RUNTIME_PREFIX}runtime.js"></script>
</head>
<body><div id="reel-stage"></div></body>
</html>
`;
}
