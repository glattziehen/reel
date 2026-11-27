import { spawn, type ChildProcess } from "node:child_process";
import { mkdir } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { join } from "node:path";
import { cliPath, viewerDir } from "../assets.ts";
import { sendFile, type Server } from "../browser/server.ts";
import type { Finding } from "../checks/findings.ts";
import type { ModuleRef } from "../project/config.ts";
import { rootAt, type Root } from "../project/paths.ts";
import { RENDER_PATH, SOCKET_PATH, VIEWER_PREFIX } from "../runtime/protocol.ts";
import type { Phase } from "./check.ts";
import { accept, type Client } from "./socket.ts";

/** One batch of a module's findings, as `reel watch --json` prints it. */
export type Batch = { module: string; phase: Phase; findings: Finding[] };

/** Written into the viewer's page as JSON in `#viewer-boot`. */
export type ViewerBoot = {
  width: number;
  height: number;
  fps: number;
  /** The module `reel watch` was started on; the viewer shows it first. */
  watched: string;
};

/** What the server pushes to every open viewer. */
export type ViewerMessage =
  | { type: "modules"; modules: string[] }
  /** The latest batch per module and phase, and the modules whose check is running. */
  | { type: "findings"; batches: Batch[]; checking: string[] }
  /** Re-mount these modules from URLs carrying `version`; see `ReelPage.update`. */
  | { type: "update"; modules: string[]; version: number }
  /** `reel.json` or a shared stylesheet changed: load everything again. */
  | { type: "reload" };

/** The draft-render endpoint's answer. */
export type RenderReply = { url: string } | { error: string; findings?: Finding[] };

export type Hub = {
  handle(request: IncomingMessage, response: ServerResponse, path: string): boolean;
  upgrade(request: IncomingMessage, socket: Socket): void;
  /** Must run once the server listens, so origins can be checked. */
  attach(server: Server): void;
  modules(modules: string[]): void;
  update(modules: string[]): void;
  reload(): void;
  /** A module's check started or ended. */
  checking(module: string, running: boolean): void;
  batch(batch: Batch): void;
  close(): Promise<void>;
};

const prefix = (path: string): string => (path === "" ? "" : `${path}/`);

/**
 * The viewer's side of `reel watch`: its page and bundle, a WebSocket that
 * pushes updates and findings, and draft renders. The latest batch per
 * module and phase is kept for viewers that connect later.
 */
export async function createHub(ref: () => ModuleRef): Promise<Hub> {
  const viewer: Root = await rootAt(viewerDir);
  const clients = new Set<Client>();
  const batches = new Map<string, Batch>();
  const checking = new Set<string>();
  let modules: string[] = [];
  let version = 0;
  let server: Server | undefined;
  let rendering: ChildProcess | undefined;
  const broadcast = (message: ViewerMessage) => {
    for (const client of clients) client.send(message);
  };
  const findings = (): ViewerMessage => ({
    type: "findings",
    batches: [...batches.values()],
    checking: [...checking],
  });

  const render = async (request: IncomingMessage, response: ServerResponse) => {
    const reply = (status: number, body: RenderReply) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    // A form on another site can post here; only the viewer's own page may.
    if (
      request.method !== "POST" ||
      !server!.isOwnOrigin(request.headers.origin) ||
      request.headers["content-type"] !== "application/json"
    ) {
      reply(403, { error: "draft renders are started from the viewer" });
      return;
    }
    let module: unknown;
    try {
      module = (JSON.parse(await body(request)) as { module?: unknown }).module;
    } catch {
      reply(400, { error: "expected { module }" });
      return;
    }
    // Only a module of the watched tree: a path the static tree found inside the project.
    if (typeof module !== "string" || !modules.includes(module)) {
      reply(400, { error: `not a module of the watched tree: ${String(module)}` });
      return;
    }
    if (rendering !== undefined) {
      reply(409, { error: "a draft render is already running" });
      return;
    }
    const { projectRoot } = ref();
    const name = `${encodeURIComponent(module === "" ? "." : module)}.mp4`;
    const dir = join(projectRoot, ".reel", "cache", "drafts");
    await mkdir(dir, { recursive: true });
    const child = spawn(
      process.execPath,
      [cliPath, "render", join(projectRoot, module), "--draft", "-o", join(dir, name), "--json"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    rendering = child;
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk));
    child.stderr.resume();
    child.on("close", (code) => {
      rendering = undefined;
      let parsed: { path?: string; findings?: Finding[]; error?: string } = {};
      try {
        parsed = JSON.parse(stdout) as typeof parsed;
      } catch {
        parsed = { error: `reel render exited with ${code}` };
      }
      if (code === 2 || parsed.error !== undefined) {
        reply(500, { error: parsed.error ?? "the render failed" });
      } else if (parsed.path === undefined) {
        reply(500, { error: "the module does not render", findings: parsed.findings ?? [] });
      } else {
        // The query keeps the browser from showing the previous draft.
        reply(200, { url: `/.reel/cache/drafts/${encodeURIComponent(name)}?v=${Date.now()}` });
      }
    });
  };

  return {
    handle(request, response, path) {
      if (path === "/") {
        response.writeHead(302, { location: VIEWER_PREFIX }).end();
        return true;
      }
      if (path === VIEWER_PREFIX) {
        const { config, module } = ref();
        const boot: ViewerBoot = {
          width: config.width,
          height: config.height,
          fps: config.fps,
          watched: module,
        };
        response
          .writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
          })
          .end(viewerHtml(boot));
        return true;
      }
      if (path.startsWith(VIEWER_PREFIX)) {
        void sendFile(request, response, viewer, path.slice(VIEWER_PREFIX.length));
        return true;
      }
      if (path === RENDER_PATH) {
        render(request, response).catch((error: unknown) => {
          if (response.headersSent) return;
          const message = error instanceof Error ? error.message : String(error);
          response
            .writeHead(500, { "content-type": "application/json" })
            .end(JSON.stringify({ error: message } satisfies RenderReply));
        });
        return true;
      }
      return false;
    },
    upgrade(request, socket) {
      const path = new URL(request.url ?? "/", "http://localhost").pathname;
      // A page on another site may open a WebSocket to localhost; only ours may use it.
      if (path !== SOCKET_PATH || !server!.isOwnOrigin(request.headers.origin)) {
        socket.destroy();
        return;
      }
      const client = accept(request, socket, () => clients.delete(client!));
      if (client === undefined) return;
      clients.add(client);
      client.send({ type: "modules", modules });
      client.send(findings());
    },
    attach(attached) {
      server = attached;
    },
    modules(next) {
      modules = next;
      broadcast({ type: "modules", modules });
    },
    update(changed) {
      broadcast({ type: "update", modules: changed, version: ++version });
    },
    reload() {
      batches.clear();
      broadcast({ type: "reload" });
    },
    batch(batch) {
      // A module's own files are checked by its own batch now; earlier
      // batches of other modules (the first check of the whole tree) would
      // keep its old findings on show.
      if (batch.phase === "fast") {
        batches.delete(`${batch.module}\0pixels`);
        for (const [key, other] of batches) {
          if (other.module === batch.module) continue;
          const findings = other.findings.filter((one) => !ownFile(batch.module, one.file));
          if (findings.length !== other.findings.length) batches.set(key, { ...other, findings });
        }
      }
      batches.set(`${batch.module}\0${batch.phase}`, batch);
      broadcast(findings());
    },
    checking(module, running) {
      if (running) checking.add(module);
      else checking.delete(module);
      broadcast(findings());
    },
    async close() {
      for (const client of clients) client.close();
      const child = rendering;
      if (child !== undefined) {
        const exited = new Promise((done) => child.once("close", done));
        child.kill("SIGTERM");
        await exited;
      }
    },
  };
}

/** Whether `file` is `module`'s own `scene.html` or `scene.js`. */
function ownFile(module: string, file: string | undefined): boolean {
  return file === `${prefix(module)}scene.html` || file === `${prefix(module)}scene.js`;
}

function body(request: IncomingMessage): Promise<string> {
  return new Promise((done, fail) => {
    let text = "";
    request.on("data", (chunk: Buffer) => {
      text += chunk;
      if (text.length > 4096) request.destroy(new Error("body too large"));
    });
    request.on("end", () => done(text));
    request.on("error", fail);
  });
}

function viewerHtml(boot: ViewerBoot): string {
  const json = JSON.stringify(boot).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>reel</title>
<script type="application/json" id="viewer-boot">${json}</script>
<script type="module" src="${VIEWER_PREFIX}viewer.js"></script>
</head>
<body></body>
</html>
`;
}
