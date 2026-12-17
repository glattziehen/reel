import { spawn, type ChildProcess } from "node:child_process";
import { constants, watch, type FSWatcher } from "node:fs";
import { mkdtemp, open, readFile, rename, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { cliPath, viewerDir } from "../assets.ts";
import type { Server } from "../browser/server.ts";
import { formatFindings, type Finding } from "../checks/findings.ts";
import type { CommentReply, CommentRequest, CommentState } from "../viewer/comments.ts";
import {
  CHUNKS_PATH,
  COMMENTS_PATH,
  DRAFT_SCALES,
  DRAFT_PATH,
  RENDER_PATH,
  SOCKET_PATH,
  VIEWER_PATH,
  VIEWER_SCRIPT,
  type ChunkState,
  type ChunksRequest,
  type FindingsReport,
  type RenderReply,
  type ViewerMessage,
} from "../viewer/protocol.ts";
import {
  isVideoName,
  listVideos,
  realDirectory,
  videoNamed,
  type Video,
} from "../project/config.ts";
import { MAX_FPS } from "../render/encode.ts";
import { changeComments, commentsDir, isChange, isVideo, readComments } from "./comments.ts";
import { Drafts } from "./drafts.ts";
import type { ClipInfo } from "../runtime/index.ts";
import type { Layout } from "./inputs.ts";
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
  changed(file: string): void;
  close(): Promise<void>;
};

const DRAFTS = ".reel/cache/drafts";

/**
 * The viewer's side of `reel preview`: its page and bundle, a WebSocket
 * that pushes each video's findings file whenever a `reel check` rewrites
 * it, each video's review comments (`.reel/comments.json`, or
 * `comments-<name>.json`), and draft renders. `root` is the project,
 * symlinks resolved. `warn` gets each line about a draft render that
 * failed: the viewer shows its error only briefly.
 */
export async function createHub(root: string, warn: (line: string) => void): Promise<Hub> {
  /** Each open viewer, and the video it shows. */
  const clients = new Map<Client, string>();
  let server: Server | undefined;
  let rendering: Rendering | undefined;
  /** Set by `close`: a render still setting up must not start its child. */
  let closed = false;
  /** Each video's last findings, by name. */
  let reports = new Map<string, FindingsReport | null>();
  let build: Finding[] = [];
  /** Each video's comments, by name. */
  const comments = new Map<string, CommentState>();
  const messages = (): ViewerMessage[] =>
    [...reports].map(([video, report]) => ({ type: "findings", video, report }));
  // A module another video imports, which does not compile, is not this video's problem.
  const buildOf = (video: string) => {
    const modules = server?.modules(video);
    return build.filter(
      (finding) => modules === undefined || finding.file === undefined || modules.has(finding.file),
    );
  };
  const broadcast = (message: ViewerMessage) => {
    for (const client of clients.keys()) client.send(message);
  };

  // `reel check` replaces the file by rename, so the directory is watched,
  // not the file; it exists from the start so there is one to watch.
  const dir = await commentsDir(root);
  let reading = Promise.resolve();
  // Every video's report is read again: a video added since is found too.
  const reload = () => {
    reading = reading.then(async () => {
      const videos = await listVideos(root).catch(() => []);
      const next = new Map<string, FindingsReport | null>();
      for (const video of videos) {
        next.set(video.name, await readReport(join(root, video.findings)));
      }
      for (const [video, report] of next) {
        if (JSON.stringify(report) === JSON.stringify(reports.get(video))) continue;
        broadcast({ type: "findings", video, report });
      }
      reports = next;
    });
  };
  // Serialize changes here so revisions follow the order of writes across tabs.
  let commenting: Promise<unknown> = Promise.resolve();
  const publish = (video: string, next: CommentState["comments"]) => {
    const last = comments.get(video) ?? { project: root, video, rev: 0, comments: [] };
    if (last.rev > 0 && JSON.stringify(next) === JSON.stringify(last.comments)) return last;
    const state = { ...last, rev: last.rev + 1, comments: next };
    comments.set(video, state);
    broadcast({ type: "comments", state });
    return state;
  };
  // Every video's comments are read again: a video added since is found too.
  const rereadComments = () => {
    commenting = commenting.then(async () => {
      for (const video of await listVideos(root).catch(() => [])) {
        // A file that is not comments keeps what the viewers show; a change reports it.
        const stored = await readComments(dir, video.comments).catch(() => undefined);
        publish(video.name, stored?.comments ?? comments.get(video.name)?.comments ?? []);
      }
    });
  };
  const watcher: FSWatcher = watch(dir, (_, name) => {
    if (name === null) return;
    if (/^findings(-.+)?\.json$/.test(name)) reload();
    else if (/^comments(-.+)?\.json$/.test(name)) rereadComments();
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
    const { change, name, video, project } = body ?? {};
    if (!isChange(change) || !isVideo(video) || typeof name !== "string" || !isVideoName(name)) {
      reply(400, { error: "not a comment change" });
      return;
    }
    // A tab left open on another project whose preview used this port.
    if (project !== root) {
      reply(409, { error: "this page shows another project; reload it" });
      return;
    }
    const done = commenting.then(async () => {
      const applied = await changeComments(dir, videoNamed(name).comments, change, video);
      return { ...applied, state: publish(name, applied.file.comments) };
    });
    commenting = done.catch(() => {});
    const { removed, state } = await done;
    reply(200, { state, ...(removed === undefined ? {} : { removed }) });
  };

  /** Each video's chunks as last sent. */
  const chunks = new Map<string, ChunkState[]>();
  const drafts = new Drafts(root, (video, states) => {
    chunks.set(video, states);
    for (const [client, shows] of clients) {
      if (shows === video) client.send({ type: "chunks", video, chunks: states });
    }
  });
  const layout = async (request: IncomingMessage, response: ServerResponse) => {
    if (
      request.method !== "POST" ||
      !server!.isOwnOrigin(request.headers.origin) ||
      request.headers["content-type"] !== "application/json"
    ) {
      response.writeHead(403).end();
      return;
    }
    let body: Partial<ChunksRequest> | null;
    try {
      body = JSON.parse(await readBody(request)) as Partial<ChunksRequest> | null;
    } catch {
      response.writeHead(400).end();
      return;
    }
    const { video, layout, at, playing, scale, project } = body ?? {};
    if (
      typeof video !== "string" ||
      !isVideoName(video) ||
      !isLayout(layout) ||
      typeof at !== "number" ||
      typeof playing !== "boolean" ||
      typeof scale !== "number" ||
      !DRAFT_SCALES.includes(scale)
    ) {
      response.writeHead(400).end();
      return;
    }
    // A tab left open on another project whose preview used this port.
    if (project !== root) {
      response.writeHead(409).end();
      return;
    }
    response.writeHead(204).end();
    await drafts.view(video, { layout, at, playing, scale });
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
      const video = new URL(request.url ?? "/", "http://reel").searchParams.get("video");
      if (video === null || !isVideoName(video)) {
        reply(400, { error: "name the video to render" });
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
            "--video",
            video,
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
        const error = parsed.error ?? "the render failed";
        warn(`draft render of ${video} failed: ${error}`);
        reply(500, { error });
        return;
      }
      if (parsed.path === undefined) {
        const findings = parsed.findings ?? [];
        warn(`draft render of ${video} failed: the video does not render`);
        for (const line of formatFindings(findings)) warn(line);
        reply(500, { error: "the video does not render", findings });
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
        // Listed on every load, so a video added while the preview runs shows up.
        void listVideos(root)
          .catch(() => [])
          .then((videos) =>
            response
              .writeHead(200, {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "no-store",
                // A page on another site could frame it and steer a click to Draft render.
                "content-security-policy": "frame-ancestors 'none'",
              })
              .end(viewerHtml(root, videos)),
          );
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
          const message = error instanceof Error ? error.message : String(error);
          warn(`draft render failed: ${message}`);
          if (response.headersSent) return;
          response
            .writeHead(500, { "content-type": "application/json" })
            .end(JSON.stringify({ error: message } satisfies RenderReply));
        });
        return true;
      }
      if (path === CHUNKS_PATH) {
        layout(request, response).catch(() => {
          if (!response.headersSent) response.writeHead(500).end();
        });
        return true;
      }
      if (path.startsWith(CHUNKS_PATH)) {
        void sendMp4(drafts.file(path.slice(CHUNKS_PATH.length)), request, response);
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
        const drafts = realDirectory(root, DRAFTS).then((dir) => join(dir, "draft.mp4"));
        void sendMp4(drafts, request, response);
        return true;
      }
      return false;
    },
    upgrade(request, socket, path) {
      if (path !== SOCKET_PATH) return false;
      const client = accept(request, socket, () => clients.delete(client!));
      if (client === undefined) return true;
      const video = new URL(request.url ?? "/", "http://reel").searchParams.get("video") ?? "";
      clients.set(client, video);
      for (const one of messages()) client.send(one);
      client.send({ type: "build", findings: buildOf(video) });
      for (const state of comments.values()) client.send({ type: "comments", state });
      const states = chunks.get(video);
      if (states !== undefined) client.send({ type: "chunks", video, chunks: states });
      return true;
    },
    attach(attached) {
      server = attached;
    },
    errors(findings) {
      build = findings;
      for (const [client, video] of clients)
        client.send({ type: "build", findings: buildOf(video) });
    },
    changed(file) {
      broadcast({ type: "changed", file });
      // A tab that connects before the next plan must not get the drafts from before the change.
      chunks.clear();
      void drafts.changed();
    },
    async close() {
      closed = true;
      await drafts.close();
      watcher.close();
      for (const client of clients.keys()) client.close();
      const slot = rendering;
      if (slot === undefined) return;
      // The slot's child may still be spawning; one spawned before `closed` is stopped here.
      if (slot.child !== undefined && slot.child.exitCode === null) slot.child.kill("SIGTERM");
      await slot.ended;
    },
  };
}

/**
 * A video's findings file; `null` when there is none, or it is not a check's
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
 * Sends an MP4, or the one byte range a `Range` header asks for: a video
 * element seeks by range requests. Its directory must be a real one inside
 * the project, and the file is not followed if it is a link.
 */
async function sendMp4(
  path: Promise<string | undefined>,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const file = await path.catch(() => undefined);
  const handle =
    file === undefined
      ? undefined
      : await open(file, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => undefined);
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

/**
 * The viewer's page; it names the project, so a tab can tell another
 * project's preview on its port, and the project's videos, which it
 * switches between.
 */
const viewerHtml = (root: string, videos: Video[]) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="reel-project" content="${escapeHtml(root)}">
<meta name="reel-videos" content="${videos.map((video) => video.name).join(" ")}">
<title>reel: ${escapeHtml(basename(root))}</title>
<script type="module" src="${VIEWER_SCRIPT}"></script>
</head>
<body></body>
</html>
`;

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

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

/** Whether `value` has the shape of a page's layout: clips with their parents first, media in them. */
function isLayout(value: unknown): value is Layout {
  if (typeof value !== "object" || value === null) return false;
  const { width, height, fps, frames, clips, media } = value as Partial<Layout>;
  const count = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0;
  if (![width, height, fps, frames].every((n) => count(n) && n! > 0)) return false;
  if (!Array.isArray(clips) || !Array.isArray(media)) return false;
  const ids = new Set<string>();
  for (const clip of clips as unknown[]) {
    if (typeof clip !== "object" || clip === null) return false;
    const { id, parentId, name, start, frames, overlap, source } = clip as Partial<ClipInfo>;
    if (typeof id !== "string" || ids.has(id)) return false;
    if (parentId !== null && (typeof parentId !== "string" || !ids.has(parentId))) return false;
    if (![start, frames, overlap].every(count)) return false;
    if (![name, source].every((one) => one === undefined || typeof one === "string")) return false;
    ids.add(id);
  }
  return (media as unknown[]).every((one) => {
    if (typeof one !== "object" || one === null) return false;
    const { src, clip } = one as Partial<Layout["media"][number]>;
    return (
      typeof src === "string" && (clip === null || (typeof clip === "string" && ids.has(clip)))
    );
  });
}
