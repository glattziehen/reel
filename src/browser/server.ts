import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { isAbsolute, join, relative, sep } from "node:path";
import { packageRoot } from "../assets.ts";
import type { Finding } from "../checks/findings.ts";
import { FRAMES_PATH, VIDEO_CACHE } from "../media/video.ts";
import { PAGE_PATH } from "../viewer/protocol.ts";
import { isVideoFile, isVideoName, nameOfVideoFile } from "../project/config.ts";
import { CLIENT_PATH, CLIENT_STUB, entryId, entryPath, startVite } from "./vite.ts";

export type Server = {
  /** The project directory, symlinks resolved. */
  root: string;
  /** Whose `.reel/cache/video/` serves extracted frames: `root`, or the project it borrows from. */
  cacheRoot: string;
  /** Origin the page is served from, e.g. `http://127.0.0.1:41234`. */
  origin: string;
  /** URL of the page that mounts a video, named by its `video` query parameter. */
  pageUrl: string;
  /** Modules Vite could not transform (a syntax error, an import that does not resolve), as findings. */
  errors(): Finding[];
  /**
   * The project files the page of video `name` has loaded, through its
   * entry: what a compile error must be in to concern that video.
   */
  modules(name: string): Set<string>;
  /**
   * Whether the request comes from a page of this server, at the host it is
   * addressed to: only its own pages may post to it or open a WebSocket.
   */
  isOwnOrigin(request: IncomingMessage): boolean;
  close(): Promise<void>;
};

/** What `reel preview` adds to the server; see `src/preview/viewer.ts`. */
export type PreviewRoutes = {
  /** Loopback port to listen on; default a free one. */
  port?: number;
  /** Tried when `port` is not given; a free one when it is taken. */
  preferPort?: number;
  /** Answers a request the viewer serves (its page, its drafts); false to pass it on. */
  handle(request: IncomingMessage, response: ServerResponse, path: string): boolean;
  /** Takes over a vetted WebSocket upgrade the viewer serves; false to pass it on to Vite. */
  upgrade(request: IncomingMessage, socket: Socket, path: string): boolean;
  /** Called whenever the modules Vite could not transform change: a save broke one or fixed it. */
  errors(findings: Finding[]): void;
  /** Called on every file the project's watcher sees added, changed or removed, project-relative. */
  changed(file: string): void;
};

/**
 * Serves the project at `root` through Vite's development server, and the
 * page that boots the video at `/__reel/page`. Vite serves only files inside
 * the project, the reel package and `borrowFrom`, the project a base tree of
 * `reel diff` lives in, whose footage cache then serves extracted frames. Listens on a free loopback port and
 * answers only requests addressed to it by name, so a page on another site
 * cannot reach it through a rebound DNS name.
 *
 * With `preview`, the server is `reel preview`'s: Vite's hot module
 * replacement is on and its real browser client is served, the page boots
 * live under a content security policy, and the viewer's routes come first.
 * Every WebSocket upgrade must come from the server's own origin: a page on
 * another site may open one to localhost, and browsers send no preflight.
 */
export async function startServer(
  dir: string,
  preview?: PreviewRoutes,
  borrowFrom?: string,
): Promise<Server> {
  // Vite names modules by their real paths.
  const root = await realpath(dir);
  const cacheRoot = borrowFrom === undefined ? root : await realpath(borrowFrom);
  const roots = [...new Set([root, cacheRoot, await realpath(packageRoot)])];
  const errors = new Map<string, Finding>();
  // Vite's WebSocket listens here for the upgrades the server lets through.
  const hmr = preview === undefined ? undefined : new EventEmitter();
  const vite = await startVite(
    root,
    roots,
    (error) => {
      const found = transformErrors(error, root);
      for (const finding of found) errors.set(JSON.stringify(finding), finding);
      if (found.length > 0) preview?.errors([...errors.values()]);
    },
    hmr === undefined
      ? undefined
      : {
          hmr,
          compiled(id) {
            const file = relative(root, id.split("?")[0]!);
            let fixed = false;
            for (const [key, finding] of errors) {
              if (finding.file === file) fixed = errors.delete(key);
            }
            if (fixed) preview!.errors([...errors.values()]);
          },
        },
  );
  if (preview !== undefined) {
    for (const event of ["add", "change", "unlink"]) {
      vite.watcher.on(event, (path: string) =>
        preview.changed(relative(root, path).split(sep).join("/")),
      );
    }
    // A video's entry says whether its file exists; Vite keeps the answer
    // until told, so a video added or removed meanwhile needs a fresh one.
    for (const event of ["add", "unlink"]) {
      vite.watcher.on(event, (path: string) => {
        const file = relative(root, path);
        if (!isVideoFile(file)) return;
        const entry = vite.moduleGraph.getModuleById(entryId(nameOfVideoFile(file)));
        if (entry !== undefined) vite.moduleGraph.invalidateModule(entry);
      });
    }
    // A removed file's compile error describes nothing any more.
    vite.watcher.on("unlink", (path: string) => {
      const file = relative(root, path);
      let dropped = false;
      for (const [key, finding] of errors) {
        if (finding.file === file) dropped = errors.delete(key);
      }
      if (dropped) preview.errors([...errors.values()]);
    });
  }
  // Real paths of the cache entries frames were served from, checked once each.
  const frameDirs = new Map<string, Promise<string | undefined>>();
  let hosts = new Set<string>();
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    if (!hosts.has(request.headers.host ?? "")) {
      response.writeHead(403).end();
      return;
    }
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (preview?.handle(request, response, path)) return;
    if (path === PAGE_PATH) {
      // The name goes into the page as is, so it must be one a video can have.
      const name = url.searchParams.get("video") ?? "";
      if (!isVideoName(name)) {
        response.writeHead(404).end();
        return;
      }
      response
        .writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          // The user's browser has no proxy that blocks the network, as
          // capture's Chromium has; this keeps the live page off it too.
          ...(preview === undefined ? {} : { "content-security-policy": LIVE_CSP }),
        })
        .end(page(name));
      return;
    }
    if (path.startsWith(FRAMES_PATH)) {
      await serveFrame(cacheRoot, frameDirs, path.slice(FRAMES_PATH.length), response);
      return;
    }
    if (path === CLIENT_PATH && preview === undefined) {
      response
        .writeHead(200, { "content-type": "text/javascript; charset=utf-8" })
        .end(CLIENT_STUB);
      return;
    }
    if (!(await confined(roots, root, path))) {
      response.writeHead(403).end();
      return;
    }
    // Vite answers a failed transform with a 500 itself and reports the
    // error through its logger; what reaches here is not Vite's to serve.
    vite.middlewares(request, response, () => response.writeHead(404).end());
  });
  server.on("upgrade", (request: IncomingMessage, socket: Socket, head: Buffer) => {
    if (hmr === undefined || !isOwnOrigin(request)) {
      socket.destroy();
      return;
    }
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (!preview!.upgrade(request, socket, path)) hmr.emit("upgrade", request, socket, head);
  });
  // `localhost` and `127.0.0.1` are different origins to a browser: a page
  // of one must not post to the other.
  const isOwnOrigin = (request: IncomingMessage): boolean => {
    const { origin, host = "" } = request.headers;
    return (
      origin !== undefined &&
      URL.canParse(origin) &&
      origin.startsWith("http://") &&
      new URL(origin).host === host &&
      hosts.has(host)
    );
  };
  try {
    const listen = (port: number) =>
      new Promise<void>((done, fail) => {
        server.once("error", fail);
        server.listen(port, "127.0.0.1", () => {
          server.off("error", fail);
          done();
        });
      });
    const preferred = preview?.port === undefined ? preview?.preferPort : undefined;
    if (preferred === undefined) await listen(preview?.port ?? 0);
    else {
      await listen(preferred).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EADDRINUSE") throw error;
        return listen(0);
      });
    }
  } catch (error) {
    await vite.close();
    throw error;
  }
  const port = (server.address() as AddressInfo).port;
  hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origin = `http://127.0.0.1:${port}`;
  return {
    root,
    cacheRoot,
    origin,
    pageUrl: `${origin}${PAGE_PATH}`,
    errors: () => [...errors.values()],
    modules(name) {
      const files = new Set<string>();
      const queue = [vite.moduleGraph.getModuleById(entryId(name))];
      for (let module = queue.pop(); module !== undefined; module = queue.pop()) {
        if (module.file !== null) {
          const file = relative(root, module.file);
          if (files.has(file)) continue;
          files.add(file);
        }
        queue.push(...module.importedModules);
      }
      return files;
    },
    isOwnOrigin,
    async close() {
      const closed = new Promise<void>((done) => server.close(() => done()));
      // Keep-alive connections would otherwise hold close() open for seconds.
      server.closeAllConnections();
      // Vite's WebSockets, upgraded from this server's connections, hold it open until closed.
      await vite.close();
      await closed;
    },
  };
}

/**
 * Serves an extracted video frame, `<content-hash>/<index>.jpg`, from the
 * cache directly: capture asks for one per video per frame, and Vite's
 * middleware would add its own work to each. The entry's directory must lie
 * inside the project after symlinks, as every file the server answers with;
 * it is resolved once per entry. A frame's content never changes under its
 * name, so the browser may keep it.
 */
async function serveFrame(
  root: string,
  dirs: Map<string, Promise<string | undefined>>,
  name: string,
  response: ServerResponse,
): Promise<void> {
  const match = /^([0-9a-f]{32})\/(\d+\.jpg)$/.exec(name);
  if (match === null) {
    response.writeHead(404).end();
    return;
  }
  const [, hash, file] = match;
  let dir = dirs.get(hash!);
  if (dir === undefined) {
    dir = realpath(join(root, VIDEO_CACHE, hash!)).then(
      (real) => (real.startsWith(root + sep) ? real : undefined),
      () => undefined,
    );
    dirs.set(hash!, dir);
  }
  const real = await dir;
  if (real === undefined) {
    dirs.delete(hash!);
    response.writeHead(404).end();
    return;
  }
  // reel writes frames as plain files; a symlink in their place is not followed.
  const handle = await open(join(real, file!), constants.O_RDONLY | constants.O_NOFOLLOW).catch(
    () => undefined,
  );
  if (handle === undefined) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    "content-type": "image/jpeg",
    "cache-control": "max-age=31536000, immutable",
  });
  handle.createReadStream().pipe(response);
}

/**
 * Whether every file a request could name lies, after symlinks, inside one
 * of `roots` (the project and the reel package). Vite's own check does not
 * cover `public/`, whose middleware follows a symlink to anywhere.
 */
async function confined(roots: string[], root: string, path: string): Promise<boolean> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return false;
  }
  const candidates = decoded.startsWith("/@fs/")
    ? [decoded.slice("/@fs".length)]
    : [join(root, "public", decoded), join(root, decoded)];
  for (const candidate of candidates) {
    const real = await realpath(candidate).catch(() => undefined);
    if (real !== undefined && !roots.some((one) => real === one || real.startsWith(one + sep))) {
      return false;
    }
  }
  return true;
}

type ModuleError = {
  message?: string;
  id?: string;
  loc?: { file?: string; line?: number };
  errors?: ModuleError[];
};

/**
 * An error Vite logged about a module as `runtime_error`s at the file and
 * line it names, one per error a failed parse lists. Other log lines (a
 * failed dependency scan, which the module's own error explains) yield none.
 */
function transformErrors(error: unknown, root: string): Finding[] {
  if (typeof error !== "object" || error === null) return [];
  const { errors, id } = error as ModuleError;
  if (errors !== undefined && errors.length > 0) {
    return errors.flatMap((one) => transformErrors({ id, ...one }, root));
  }
  if (id === undefined) return [];
  const { message = "", loc } = error as ModuleError;
  const absolute = loc?.file ?? id;
  const file = isAbsolute(absolute) ? relative(root, absolute) : absolute;
  // The first line; the rest is a drawing of the source around it.
  const first = message.split("\n")[0]!.replace(/^\[\w+\] /, "");
  return [
    {
      code: "runtime_error",
      severity: "error",
      file,
      ...(loc?.line === undefined ? {} : { line: loc.line }),
      message: `the page could not load ${file}: ${first}`,
      fix: "fix the error at the file and line named",
    },
  ];
}

// The live page may load only from the server: its own origin (the
// WebSocket of hot updates included), `data:` and `blob:` URLs, and the
// inline styles and `eval` capture allows too.
const LIVE_CSP = [
  // Only the viewer, on the same origin, may embed it.
  "frame-ancestors 'self'",
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline' data: blob:",
].join("; ");

// Every CSS animation starts paused, so none plays on the page's own clock
// before the first seek positions it. A relative URL resolves from the
// root, as in a page Vite serves at /, so "clip.mp4" is public/clip.mp4.
const page = (name: string) => `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<base href="/">
<style>
html, body { margin: 0; overflow: hidden; }
*, *::before, *::after { animation-play-state: paused !important; }
</style>
<script type="module" src="${entryPath(name)}"></script>
</head>
<body><div id="reel-root"></div></body>
</html>
`;
