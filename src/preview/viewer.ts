import { spawn, type ChildProcess } from "node:child_process";
import { constants, watch, type FSWatcher } from "node:fs";
import { mkdtemp, open, readFile, rename, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { cliPath, viewerDir } from "../assets.ts";
import type { Server } from "../browser/server.ts";
import type { Finding } from "../checks/findings.ts";
import type { CommentReply, CommentRequest, CommentState } from "../viewer/comments.ts";
import {
  COMMENTS_PATH,
  DRAFT_PATH,
  RENDER_PATH,
  SOCKET_PATH,
  VIEWER_PATH,
  VIEWER_SCRIPT,
  type FindingsReport,
  type RenderReply,
  type ViewerMessage,
} from "../viewer/protocol.ts";
import { realDirectory } from "../project/config.ts";
import { MAX_FPS } from "../render/encode.ts";
import {
  changeComments,
  commentsDir,
  COMMENTS_JSON,
  isChange,
  isVideo,
  readComments,
} from "./comments.ts";
import { accept, type Client } from "./socket.ts";

/** The draft render in progress: its child once spawned, and its end, cleanup included. */
type Rendering = { child?: ChildProcess; ended: Promise<void> };

export type Hub = {
  handle(request: IncomingMessage, response: ServerResponse, path: string): boolean;
  upgrade(request: IncomingMessage, socket: Socket, path: string): boolean;
  /** Must run once the server listens, so origins can be checked. */
  attach(server: Server): void;
  /** The modules that do not compile now; see `PreviewRoutes.errors`. */
  errors(findings: Finding[]): void;
  /** A file of the project changed; see `PreviewRoutes.changed`. */
  changed(): void;
  close(): Promise<void>;
};

const DRAFTS = ".reel/cache/drafts";

/**
 * The viewer's side of `reel preview`: its page and bundle, a WebSocket
 * that pushes `.reel/findings.json` whenever a `reel check` rewrites it, the
 * review comments in `.reel/comments.json`, and draft renders. `root` is the
 * project, symlinks resolved.
 */
export async function createHub(root: string): Promise<Hub> {
  const clients = new Set<Client>();
  let server: Server | undefined;
  let rendering: Rendering | undefined;
  /** Set by `close`: a render still setting up must not start its child. */
  let closed = false;
  let report: FindingsReport | null = null;
  let build: Finding[] = [];
  let comments: CommentState = { project: root, rev: 0, comments: [] };
  const message = (): ViewerMessage => ({ type: "findings", report });
  const html = viewerHtml(root);
  const broadcast = (message: ViewerMessage) => {
    for (const client of clients) client.send(message);
  };

  // `reel check` replaces the file by rename, so the directory is watched,
  // not the file; it exists from the start so there is one to watch.
  const dir = await commentsDir(root);
  let reading = Promise.resolve();
  const reload = () => {
    reading = reading.then(async () => {
      const next = await readReport(join(dir, "findings.json"));
      if (JSON.stringify(next) === JSON.stringify(report)) return;
      report = next;
      broadcast(message());
    });
  };
  // Comments change from the viewer, here, and from `reel comments --done`
  // and other previews, which write the file. One at a time here, so the
  // revisions this server pushes follow the order of its writes.
  let commenting: Promise<unknown> = Promise.resolve();
  const publish = (next: CommentState["comments"]) => {
    if (JSON.stringify(next) === JSON.stringify(comments.comments)) return;
    comments = { project: root, rev: comments.rev + 1, comments: next };
    broadcast({ type: "comments", state: comments });
  };
  const rereadComments = () => {
    // A file that is not comments keeps what the viewers show; a change reports it.
    commenting = commenting.then(async () =>
      publish((await readComments(dir).catch(() => ({ comments: comments.comments }))).comments),
    );
  };
  const watcher: FSWatcher = watch(dir, (_, name) => {
    if (name === "findings.json") reload();
    else if (name === COMMENTS_JSON) rereadComments();
  });
  watcher.on("error", () => {});
  reload();
  rereadComments();
  await Promise.all([reading, commenting]);

  const comment = async (request: IncomingMessage, response: ServerResponse) => {
    const reply = (status: number, body: CommentReply) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    // As for draft renders: only the viewer's own page may change them.
    if (
      request.method !== "POST" ||
      !server!.isOwnOrigin(request.headers.origin) ||
      request.headers["content-type"] !== "application/json"
    ) {
      reply(403, { error: "comments are changed from the viewer" });
      return;
    }
    let body: Partial<CommentRequest> | null;
    try {
      body = JSON.parse(await readBody(request)) as Partial<CommentRequest> | null;
    } catch {
      reply(400, { error: "not a comment change" });
      return;
    }
    const { change, video, project } = body ?? {};
    if (!isChange(change) || !isVideo(video)) {
      reply(400, { error: "not a comment change" });
      return;
    }
    // A tab left open on another project whose preview used this port.
    if (project !== root) {
      reply(409, { error: "this page shows another project; reload it" });
      return;
    }
    const done = commenting.then(async () => {
      const applied = await changeComments(dir, change, video);
      publish(applied.file.comments);
      return applied;
    });
    commenting = done.catch(() => {});
    const { removed } = await done;
    reply(200, { state: comments, ...(removed === undefined ? {} : { removed }) });
  };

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
    // Taken before the first await, so two requests cannot both pass, and
    // released only by its own render.
    if (rendering !== undefined) {
      reply(409, { error: "a draft is already rendering", busy: true });
      return;
    }
    let end = () => {};
    const slot: Rendering = { ended: new Promise((done) => (end = done)) };
    rendering = slot;
    let work: string | undefined;
    try {
      const fps = requestedFps(request);
      if (fps === null) {
        reply(400, { error: `fps must be a whole number from 1 to ${MAX_FPS}` });
        return;
      }
      const drafts = await realDirectory(root, DRAFTS);
      // A directory only this render knows, so no file it writes can be a
      // link placed in advance; the draft then replaces the old one by rename.
      work = await mkdtemp(join(drafts, "render-"));
      const output = join(work, "draft.mp4");
      if (closed) {
        reply(503, { error: "reel preview is shutting down" });
        return;
      }
      const result = await new Promise<{ code: number | null; stdout: string }>((done) => {
        const child = spawn(
          process.execPath,
          [
            cliPath,
            "render",
            "--draft",
            ...(fps === undefined ? [] : ["--fps", String(fps)]),
            "-o",
            output,
            "--json",
          ],
          { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
        );
        slot.child = child;
        let stdout = "";
        child.stdout.on("data", (chunk: Buffer) => (stdout += chunk));
        child.stderr.resume();
        child.on("close", (code) => done({ code, stdout }));
      });
      let parsed: { path?: string; findings?: Finding[]; error?: string } = {};
      try {
        parsed = JSON.parse(result.stdout) as typeof parsed;
      } catch {
        parsed = { error: `reel render exited with ${result.code}` };
      }
      if (result.code === 2 || parsed.error !== undefined) {
        reply(500, { error: parsed.error ?? "the render failed" });
        return;
      }
      if (parsed.path === undefined) {
        reply(500, { error: "the video does not render", findings: parsed.findings ?? [] });
        return;
      }
      await rename(output, join(drafts, "draft.mp4"));
      // The query keeps the browser from showing the previous draft.
      reply(200, { url: `${DRAFT_PATH}?v=${Date.now()}` });
    } finally {
      if (work !== undefined) await rm(work, { recursive: true, force: true });
      if (rendering === slot) rendering = undefined;
      end();
    }
  };

  return {
    handle(request, response, path) {
      if (path === "/") {
        response.writeHead(302, { location: VIEWER_PATH }).end();
        return true;
      }
      if (path === VIEWER_PATH) {
        response
          .writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            // A page on another site could frame it and steer a click to Draft render.
            "content-security-policy": "frame-ancestors 'none'",
          })
          .end(html);
        return true;
      }
      if (path === VIEWER_SCRIPT) {
        void readFile(join(viewerDir, "viewer.js")).then(
          (script) =>
            response
              .writeHead(200, {
                "content-type": "text/javascript; charset=utf-8",
                "cache-control": "no-store",
              })
              .end(script),
          () => response.writeHead(404).end(),
        );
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
      if (path === COMMENTS_PATH) {
        comment(request, response).catch((error: unknown) => {
          if (response.headersSent) return;
          const message = error instanceof Error ? error.message : String(error);
          response
            .writeHead(500, { "content-type": "application/json" })
            .end(JSON.stringify({ error: message } satisfies CommentReply));
        });
        return true;
      }
      if (path === DRAFT_PATH) {
        void sendDraft(root, request, response);
        return true;
      }
      return false;
    },
    upgrade(request, socket, path) {
      if (path !== SOCKET_PATH) return false;
      const client = accept(request, socket, () => clients.delete(client!));
      if (client === undefined) return true;
      clients.add(client);
      client.send(message());
      client.send({ type: "build", findings: build });
      client.send({ type: "comments", state: comments });
      return true;
    },
    attach(attached) {
      server = attached;
    },
    errors(findings) {
      build = findings;
      broadcast({ type: "build", findings });
    },
    changed() {
      broadcast({ type: "changed" });
    },
    async close() {
      closed = true;
      watcher.close();
      for (const client of clients) client.close();
      const slot = rendering;
      if (slot === undefined) return;
      // The slot's child may still be spawning; one spawned before `closed` is stopped here.
      if (slot.child !== undefined && slot.child.exitCode === null) slot.child.kill("SIGTERM");
      await slot.ended;
    },
  };
}

/**
 * `.reel/findings.json`; `null` when there is none, or it is not a check's
 * report. `reel check` writes a plain file; a link in its place, which
 * could lead out of the project, is not followed.
 */
async function readReport(path: string): Promise<FindingsReport | null> {
  try {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    let text: string;
    try {
      if (!(await handle.stat()).isFile()) return null;
      text = await handle.readFile("utf8");
    } finally {
      await handle.close();
    }
    const parsed = JSON.parse(text) as Partial<FindingsReport>;
    if (!Array.isArray(parsed.findings)) return null;
    return {
      findings: parsed.findings,
      ...(typeof parsed.scene === "string" ? { scene: parsed.scene } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Sends the latest draft, or the one byte range a `Range` header asks for:
 * the draft player seeks by range requests. Its directory must be a real
 * one inside the project, and the file is not followed if it is a link.
 */
async function sendDraft(
  root: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const drafts = await realDirectory(root, DRAFTS).catch(() => undefined);
  const handle =
    drafts === undefined
      ? undefined
      : await open(join(drafts, "draft.mp4"), constants.O_RDONLY | constants.O_NOFOLLOW).catch(
          () => undefined,
        );
  if (handle === undefined) {
    response.writeHead(404).end();
    return;
  }
  const stat = await handle.stat();
  if (!stat.isFile()) {
    await handle.close();
    response.writeHead(404).end();
    return;
  }
  const { size } = stat;
  // A client that goes away ends the copy and closes the file; nothing is thrown.
  const send = (options?: { start: number; end: number }) =>
    pipeline(handle.createReadStream(options), response).catch(() => {});
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
  const headers = { "content-type": "video/mp4", "accept-ranges": "bytes" };
  if (range === null) {
    response.writeHead(200, { ...headers, "content-length": size });
    await send();
    return;
  }
  const [, from, to] = range;
  // `bytes=-n` asks for the last n bytes.
  const start = from === "" ? Math.max(0, size - Number(to)) : Number(from);
  const end = from === "" || to === "" ? size - 1 : Math.min(Number(to), size - 1);
  if (start > end || start >= size) {
    await handle.close();
    response.writeHead(416, { "content-range": `bytes */${size}` }).end();
    return;
  }
  response.writeHead(206, {
    ...headers,
    "content-length": end - start + 1,
    "content-range": `bytes ${start}-${end}/${size}`,
  });
  await send({ start, end });
}

/** The viewer's page; it names the project, so a tab can tell another project's preview on its port. */
const viewerHtml = (root: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="reel-project" content="${root.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")}">
<title>reel preview</title>
<script type="module" src="${VIEWER_SCRIPT}"></script>
</head>
<body></body>
</html>
`;

/** A request's body as text, up to a megabyte: far more than a review's comments. */
async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  // Read to the end, keeping nothing past the limit: an answer sent before
  // the body has arrived resets the connection under the client's write.
  for await (const chunk of request as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes <= 1 << 20) chunks.push(chunk);
  }
  if (bytes > 1 << 20) throw new Error("request too large");
  // Decoded once: a character split across chunks stays whole.
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * The frame rate a draft render request asks for in its `fps` query
 * parameter: `undefined` for the video's own, `null` when it is not a whole
 * number from 1 to 240.
 */
function requestedFps(request: IncomingMessage): number | undefined | null {
  const value = new URL(request.url ?? "/", "http://reel").searchParams.get("fps");
  if (value === null) return undefined;
  const fps = Number(value);
  return /^\d+$/.test(value) && fps >= 1 && fps <= MAX_FPS ? fps : null;
}
