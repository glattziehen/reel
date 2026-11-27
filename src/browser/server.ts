import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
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
    shared: ref.config.shared.map((path) => `/${path}`),
    module: ref.module,
  });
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
    const file = path.startsWith(RUNTIME_PREFIX)
      ? inside(runtimeDir, path.slice(RUNTIME_PREFIX.length))
      : inside(ref.projectRoot, path);
    void sendFile(response, file);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    pageUrl: `${origin}${PAGE_PATH}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

/** Resolves `path` under `dir`, or `undefined` when it escapes `dir`. */
function inside(dir: string, path: string): string | undefined {
  const file = resolve(dir, `.${path.startsWith("/") ? path : `/${path}`}`);
  return file === dir || file.startsWith(dir + sep) ? file : undefined;
}

async function sendFile(response: ServerResponse, file: string | undefined): Promise<void> {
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
  // The base makes relative URLs in the module's markup resolve against its directory.
  const base = boot.module === "" ? "/" : `/${boot.module}/`;
  const json = JSON.stringify(boot).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<base href="${base}">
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
