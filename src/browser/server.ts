import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { extname } from "node:path";
import { runtimeDir } from "../assets.ts";
import type { ModuleRef } from "../project/config.ts";
import { VIDEO_CACHE } from "../media/video.ts";
import { locateInside, rootAt, type Root } from "../project/paths.ts";
import { inlineStyles } from "../project/tree.ts";
import type { Boot } from "../runtime/index.ts";
import {
  modulePath,
  PAGE_PATH,
  RUNTIME_PREFIX,
  STYLE_FILE,
  VERSION_PREFIX,
} from "../runtime/protocol.ts";

export type Server = {
  /** Origin the page is served from, e.g. `http://127.0.0.1:41234`. */
  origin: string;
  /** URL of the page that mounts the module. */
  pageUrl: string;
  /** Whether a request's `Origin` header names this server. */
  isOwnOrigin(origin: string | undefined): boolean;
  close(): Promise<void>;
};

export type ServerOptions = {
  /** Whether the page captures frames; `?capture=1` on the page URL also asks for it. */
  capture?: boolean;
  /** Answers a request first; returns false to leave it to the server. */
  handle?(request: IncomingMessage, response: ServerResponse, path: string): boolean;
  /** Takes over an HTTP upgrade whose `Host` is the server's own. */
  upgrade?(request: IncomingMessage, socket: Socket, head: Buffer): void;
  /** Loopback port to listen on; default a free one. */
  port?: number;
  /** Project root whose `.reel/cache/video/` serves extracted frames; default the project's. */
  cacheRoot?: string;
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
 * and the page that boots the runtime on the module at `/__reel/page`
 * (another module of the project with `?module=<path>`; `?capture=1` for a
 * capture page, `?live=1` for the viewer's). Extracted video frames come
 * from `cacheRoot`'s `.reel/cache/video/` (default the project's), so a
 * `reel diff` base tree shares the working project's frames. Listens on a free
 * loopback port and answers only requests addressed to it by name, so a
 * page on another site cannot reach it through a rebound DNS name.
 * `ref.config` is read on every page request, so a caller may replace it.
 */
export async function startServer(ref: ModuleRef, options: ServerOptions = {}): Promise<Server> {
  const project = await rootAt(ref.projectRoot);
  const cache = await rootAt(options.cacheRoot ?? ref.projectRoot);
  const runtime = await rootAt(runtimeDir);
  const styles = new ModuleStyles();
  let hosts = new Set<string>();
  const server = createServer((request, response) => {
    if (!hosts.has(request.headers.host ?? "")) {
      response.writeHead(403).end();
      return;
    }
    let url: URL;
    let path: string;
    try {
      url = new URL(request.url ?? "/", "http://localhost");
      path = decodeURIComponent(url.pathname.replace(VERSION_PREFIX, ""));
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (options.handle?.(request, response, path)) return;
    if (path === PAGE_PATH) {
      const asked = url.searchParams.get("module") ?? ref.module;
      const module = asked === "" ? "" : modulePath("", asked);
      if (module === undefined) {
        response.writeHead(400).end();
        return;
      }
      const capture = url.searchParams.get("capture") === "1" || (options.capture ?? false);
      const live = !capture && url.searchParams.get("live") === "1";
      const html = pageHtml({
        capture,
        live,
        width: ref.config.width,
        height: ref.config.height,
        fps: ref.config.fps,
        shared: ref.config.shared.map(urlPath),
        module,
      });
      response
        .writeHead(200, {
          "content-type": contentTypes[".html"],
          "cache-control": "no-store",
          // The user's browser has no proxy that blocks the network, as
          // capture's Chromium has; this keeps the viewer's page off it too.
          ...(live ? { "content-security-policy": VIEWER_CSP } : {}),
        })
        .end(html);
      return;
    }
    const styleId = STYLE_FILE.exec(path)?.[1];
    if (styleId !== undefined) {
      void sendStyle(response, styles, project, path, styleId);
      return;
    }
    void (path.startsWith(RUNTIME_PREFIX)
      ? sendFile(request, response, runtime, path.slice(RUNTIME_PREFIX.length))
      : sendFile(request, response, path.startsWith(`/${VIDEO_CACHE}/`) ? cache : project, path));
  });
  server.on("upgrade", (request: IncomingMessage, socket: Socket, head: Buffer) => {
    if (options.upgrade === undefined || !hosts.has(request.headers.host ?? "")) {
      socket.destroy();
      return;
    }
    options.upgrade(request, socket, head);
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      server.off("error", fail);
      done();
    });
  });
  const port = (server.address() as AddressInfo).port;
  hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    pageUrl: `${origin}${PAGE_PATH}`,
    isOwnOrigin: (value) =>
      value !== undefined &&
      URL.canParse(value) &&
      hosts.has(new URL(value).host) &&
      value.startsWith("http://"),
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
 * Texts are kept per directory, so reading a directory again after an edit
 * drops the styles it no longer holds: a long `reel watch` keeps only
 * current ones.
 */
export class ModuleStyles {
  /** Per directory, its `scene.html`'s styles by id. */
  private readonly read = new Map<string, Promise<Map<string, string>>>();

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
      const css = (await reading).get(id);
      if (css !== undefined) return css;
    }
    return undefined;
  }

  /** How many style texts are held. */
  async size(): Promise<number> {
    const dirs = await Promise.all(this.read.values());
    return dirs.reduce((total, styles) => total + styles.size, 0);
  }

  private async readDir(project: Root, dir: string): Promise<Map<string, string>> {
    const styles = new Map<string, string>();
    const located = await locateInside(project, `${dir}/scene.html`);
    if (typeof located === "string") return styles;
    for (const css of inlineStyles(await readFile(located.real, "utf8"))) {
      styles.set(createHash("sha1").update(css).digest("hex"), css);
    }
    return styles;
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

/**
 * What the viewer's page may load: files from the server itself. Inline
 * styles and `eval` stay allowed, as capture allows them; `data:` and
 * `blob:` URLs never leave the page.
 */
const VIEWER_CSP = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline' data: blob:",
].join("; ");

/**
 * Sends a file, or the one byte range a `Range` header asks for: the
 * viewer's `<video>`, `<audio>` and draft player seek by range requests.
 */
export async function sendFile(
  request: IncomingMessage,
  response: ServerResponse,
  root: Root,
  path: string,
): Promise<void> {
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
  const headers = {
    "content-type": contentTypes[extname(file).toLowerCase()] ?? "application/octet-stream",
    "cache-control": "no-store",
    "accept-ranges": "bytes",
  };
  const range = byteRange(request.headers.range, info.size);
  if (range === "unsatisfiable") {
    response.writeHead(416, { "content-range": `bytes */${info.size}` }).end();
    return;
  }
  if (range !== undefined) {
    response.writeHead(206, {
      ...headers,
      "content-length": range.end - range.start + 1,
      "content-range": `bytes ${range.start}-${range.end}/${info.size}`,
    });
  } else response.writeHead(200, { ...headers, "content-length": info.size });
  createReadStream(file, range)
    .on("error", () => response.destroy())
    .pipe(response);
}

/** The single range of `bytes=a-b`, `bytes=a-` or `bytes=-n`; `undefined` for none or several. */
function byteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | "unsatisfiable" | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (match === null || (match[1] === "" && match[2] === "")) return undefined;
  const [first, last] = [match[1]!, match[2]!];
  const start = first === "" ? Math.max(0, size - Number(last)) : Number(first);
  const end = first === "" || last === "" ? size - 1 : Math.min(Number(last), size - 1);
  return start > end || start >= size ? "unsatisfiable" : { start, end };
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
