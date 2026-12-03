import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { EventEmitter } from "node:events";
import { createLogger, createServer, type Plugin, type ViteDevServer } from "vite";
import { tryLock } from "../media/lock.ts";
import { isVideoName, VIDEO_FILE, VIDEOS_DIR, videoNamed } from "../project/config.ts";
import { makeTempDir, removeTempDir } from "../temp.ts";

/** URL of the module that boots the runtime on the project's video `name`. */
export const entryPath = (name: string) => `/__reel/entry/${name}.js`;
const ENTRY_URL = /^\/__reel\/entry\/([^/]+)\.js$/;
const ENTRY_ID = "\0reel-entry:";
/** The module id Vite gives the entry of video `name`. */
export const entryId = (name: string) => `${ENTRY_ID}${name}`;

/**
 * Vite's development server in middleware mode for the project at `root`:
 * files are transformed on request, compiled against reel's JSX runtime so
 * every host element carries its source line, and dependencies are
 * pre-bundled into `.reel/cache/vite/`, so a second run starts warm (see
 * `claimCache` for two commands at once). Every
 * error Vite logs, such as a module that does not compile, goes to
 * `onError`; nothing is printed.
 *
 * Without `hmr` there is no hot module replacement and no WebSocket: the
 * page is driven by seeks. With it (`reel preview`), Vite's WebSocket takes
 * the upgrades `hmr` emits, which the server has already vetted, and the
 * page boots live; see `src/runtime/live.ts`.
 *
 * `root` must be a real path: source positions carry real paths, and the
 * prefix cut from them must match.
 */
export async function startVite(
  root: string,
  allow: string[],
  onError: (error: unknown) => void,
  live?: {
    /** Emits the upgrades Vite's WebSocket takes. */
    hmr: EventEmitter;
    /** A module compiled: an error reported for it before is fixed. */
    compiled(id: string): void;
  },
): Promise<ViteDevServer> {
  const hmr = live?.hmr;
  // The React plugin compiles JSX in development mode, which carries source
  // positions, only when NODE_ENV is not "production"; Vite reads it here.
  process.env["NODE_ENV"] = "development";
  // The live entry changes the optimizer's hash: one cache per mode keeps
  // both warm when a preview runs beside other commands.
  const cache = await claimCache(root, hmr === undefined ? "vite" : "vite-preview");
  const server = await createServer({
    root,
    configFile: false,
    envFile: false,
    customLogger: errorsTo(onError),
    clearScreen: false,
    appType: "custom",
    cacheDir: cache.dir,
    server: {
      middlewareMode: true,
      // Vite answers other origins' reads by default; the page is the server's own.
      cors: false,
      // The viewer shows the page's errors itself; Vite's overlay would sit on the video.
      hmr: hmr === undefined ? false : { overlay: false },
      // A stand-in for the HTTP server: Vite listens on it for upgrades.
      ws: hmr === undefined ? false : { server: hmr as never },
      // The reel package is linked into the project from outside it; `allow`
      // adds it and, for a base tree of `reel diff`, the working project.
      fs: { strict: true, allow },
      ...(hmr === undefined
        ? {}
        : {
            watch: {
              // Rendered frames, extracted video frames and findings are
              // reel's own output, never a module; watching them would only cost.
              ignored: ["**/.reel/**"],
              // The watcher drops a second change to a file within 50 ms of
              // the first, and Vite then serves the stale module until the
              // next save. Waiting for writes to settle coalesces them instead.
              awaitWriteFinish: { stabilityThreshold: 10, pollInterval: 5 },
            },
          }),
    },
    // One React for the video and reel's library, whichever directory
    // imports it: a linked reel would otherwise bring its own.
    resolve: { dedupe: ["react", "react-dom"] },
    optimizeDeps: {
      entries: [VIDEO_FILE, `${VIDEOS_DIR}/*.tsx`],
      include: ["react", "react/jsx-runtime", "react-dom", "react-dom/client"],
      // reel's modules hold the page's state (the frame, the source root):
      // a pre-bundled copy would be a second instance beside the one the
      // runtime imports. See also `entry`.
      exclude: ["reel"],
    },
    plugins: [
      react({ jsxImportSource: "reel" }),
      entry(root, hmr !== undefined),
      ...(live === undefined ? [] : [compiled(live.compiled)]),
    ],
  }).catch(async (error: unknown) => {
    await cache.release();
    throw error;
  });
  // Vite's editor launcher takes a file from its query, past the server's
  // containment, and starts a program; Connect matches its route in any case.
  server.middlewares.stack = server.middlewares.stack.filter(
    (layer) => layer.route.toLowerCase() !== "/__open-in-editor",
  );
  const close = server.close.bind(server);
  server.close = async () => {
    try {
      await close();
    } finally {
      await cache.release();
    }
  };
  return server;
}

/**
 * The dependency cache this server may write. Vite builds it into a
 * temporary directory and renames that over `deps/`; two servers that build
 * at once rename each other's away, and the page of the first then loads
 * dependencies built for another hash and never mounts (seen with two
 * commands started together on a project without a cache). So one server at
 * a time holds the project's cache, under a lock kept until it closes; a
 * server that finds it held builds into a directory of its own, removed when
 * it closes: a cold start for that command, not a broken one.
 */
async function claimCache(
  root: string,
  name: string,
): Promise<{ dir: string; release(): Promise<void> }> {
  const cache = join(root, ".reel", "cache");
  await mkdir(cache, { recursive: true });
  const release = await tryLock(join(cache, `${name}.lock`), { timeoutMs: 0 });
  if (release !== undefined) return { dir: join(cache, name), release };
  const dir = await makeTempDir(`${name}-own-`, cache);
  return { dir, release: () => removeTempDir(dir) };
}

/**
 * A logger that hands errors to `onError` and drops the rest. In middleware
 * mode Vite answers a module it cannot transform with a 500 and only logs
 * the error, with its file and line, so the log is where it can be read.
 */
function errorsTo(onError: (error: unknown) => void) {
  const logger = createLogger("silent");
  logger.error = (message, options) => onError(options?.error ?? message);
  return logger;
}

/**
 * Serves the module the page loads: the runtime, booting the project's
 * video the URL names; a name that is no video boots into a finding. Live, React Refresh's preamble runs first, before any module it
 * transforms, and the runtime gets the entry's hot context to follow updates.
 */
function entry(root: string, live: boolean): Plugin {
  return {
    name: "reel:entry",
    // The React plugin asks to pre-bundle the JSX runtime it compiles
    // against; for reel's that would be the second instance `exclude` avoids.
    config(config) {
      const include = config.optimizeDeps?.include;
      if (include !== undefined) {
        config.optimizeDeps!.include = include.filter((id) => !/^reel(\/|$)/.test(id));
      }
    },
    resolveId(id) {
      const name = ENTRY_URL.exec(id)?.[1];
      return name === undefined ? undefined : entryId(name);
    },
    load(id) {
      if (!id.startsWith(ENTRY_ID)) return undefined;
      const name = id.slice(ENTRY_ID.length);
      const video = isVideoName(name) ? videoNamed(name) : undefined;
      const module =
        video === undefined || !existsSync(join(root, video.file))
          ? `() => Promise.reject(new Error(${JSON.stringify(`the project has no video named ${name}`)}))`
          : `() => import(${JSON.stringify(`/${video.file}`)})`;
      const load = `${module}, ${JSON.stringify(`${root}/`)}, ${JSON.stringify(video?.file ?? VIDEO_FILE)}`;
      return live
        ? [
            `import "@vitejs/plugin-react/preamble";`,
            `import { boot } from "reel/runtime";`,
            `boot(${load}, import.meta.hot);`,
          ].join("\n")
        : [`import { boot } from "reel/runtime";`, `boot(${load});`].join("\n");
    },
  };
}

/** Reports each module that compiled, after every other plugin's transform. */
function compiled(report: (id: string) => void): Plugin {
  return {
    name: "reel:compiled",
    enforce: "post",
    transform(_, id) {
      report(id);
      return undefined;
    },
  };
}

/** The URL Vite's transformed modules import its browser client from. */
export const CLIENT_PATH = "/@vite/client";

/**
 * Stands in for Vite's browser client when there is no hot module
 * replacement: every CSS import and every module that touches
 * `import.meta.hot` imports the client, and the real one opens a WebSocket
 * to the server, which capture's network rules block. These are the exports
 * transformed modules use: CSS modules add and remove their `<style>`.
 */
export const CLIENT_STUB = `const styles = new Map();
export function updateStyle(id, css) {
  let style = styles.get(id);
  if (style === undefined) {
    style = document.createElement("style");
    style.setAttribute("data-vite-dev-id", id);
    document.head.append(style);
    styles.set(id, style);
  }
  style.textContent = css;
}
export function removeStyle(id) {
  styles.get(id)?.remove();
  styles.delete(id);
}
export function injectQuery(url) {
  return url;
}
export function createHotContext() {
  const ignore = () => {};
  return { data: {}, accept: ignore, acceptExports: ignore, dispose: ignore, prune: ignore, decline: ignore, invalidate: ignore, on: ignore, off: ignore, send: ignore };
}
`;
