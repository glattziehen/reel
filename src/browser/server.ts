import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, resolve, sep } from "node:path";
import { runtimeDir } from "../assets.ts";
import type { ModuleRef } from "../project/config.ts";
import type { Boot } from "../runtime/index.ts";

export type Server = {
  /** Origin the page is served from, e.g. `http://127.0.0.1:41234`. */
  origin: string;
  /** URL of the page that mounts the module. */
  pageUrl: string;
  close(): Promise<void>;
};

const RUNTIME_PREFIX = "/__reel/runtime/";
const PAGE_PATH = "/__reel/page";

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
 * Listens on a free loopback port.
 */
export async function startServer(ref: ModuleRef): Promise<Server> {
  const page = pageHtml({
    width: ref.config.width,
    height: ref.config.height,
    fps: ref.config.fps,
    shared: ref.config.shared.map(urlPath),
    module: ref.module,
  });
  const project = await servedRoot(ref.projectRoot);
  const runtime = await servedRoot(runtimeDir);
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
    void (path.startsWith(RUNTIME_PREFIX)
      ? sendFile(response, runtime, path.slice(RUNTIME_PREFIX.length))
      : sendFile(response, project, path));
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

/** A served directory: its path as given and with symlinks resolved. */
type Root = { path: string; real: string };

async function servedRoot(path: string): Promise<Root> {
  return { path, real: await realpath(path) };
}

/** `/a b/c.css` → `/a%20b/c.css`: each segment encoded, so `#` or `?` in a name stay part of the path. */
function urlPath(path: string): string {
  return `/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** Whether `file` is `dir` or lies inside it. */
function isInside(dir: string, file: string): boolean {
  return file === dir || file.startsWith(dir + sep);
}

/**
 * The file for URL `path` under `root`, or `undefined` when it escapes the
 * root, lexically or through a symlink.
 */
async function resolveInside(root: Root, path: string): Promise<string | undefined> {
  const file = resolve(root.path, `.${path.startsWith("/") ? path : `/${path}`}`);
  if (!isInside(root.path, file)) return undefined;
  const real = await realpath(file).catch(() => undefined);
  return real !== undefined && isInside(root.real, real) ? real : undefined;
}

async function sendFile(response: ServerResponse, root: Root, path: string): Promise<void> {
  const file = await resolveInside(root, path);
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
