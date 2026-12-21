// The viewer's Export: `reel render` run as a child of the preview, its
// progress streamed to the page, and the finished file served for the page
// to save. A child, not an in-process render, so closing the request
// stops it with a signal, and its browsers and temporary files go with it.
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { cliPath } from "../assets.ts";
import { formatFindings, type Finding } from "../checks/findings.ts";
import { UsageError } from "../cli/parse.ts";
import { isVideoName } from "../project/config.ts";
import {
  containerOf,
  CONTAINERS,
  isRenderFlags,
  parseRenderFlags,
  renderArgs,
  type Container,
} from "../render/options.ts";
import { makeTempDir, removeTempDir } from "../temp.ts";
import { EXPORT_PATH, type ExportEvent, type ExportRequest } from "../viewer/protocol.ts";
import { readBody } from "./body.ts";

/** How a render ended: the `done` event lacks only the file's URL. */
type Ended =
  | Omit<Extract<ExportEvent, { type: "done" }>, "url">
  | Extract<ExportEvent, { type: "error" }>;

/**
 * A finished file, served at `EXPORT_PATH/<id>` until the page says it is
 * saved, a newer export pushes it out, or the preview stops.
 */
type Exported = { id: string; dir: string; path: string; name: string; container: Container };

/** Finished files kept unsaved: a tab that went away leaves its file behind. */
const EXPORTS_KEPT = 3;

export type Exports = {
  handle(request: IncomingMessage, response: ServerResponse, path: string): boolean;
  /** Stops a running export and removes the files not yet saved. */
  close(): Promise<void>;
};

/** Exports of `root`'s videos, one at a time; `isOwnOrigin` tells the viewer's own page. */
export function createExports(
  root: string,
  isOwnOrigin: (request: IncomingMessage) => boolean,
): Exports {
  /** Settles once the running export has ended and cleaned up. */
  let running: Promise<void> | undefined;
  /** Set once `close` has begun: the server still takes requests while the preview stops. */
  let closing = false;
  /** Cancels the running export. */
  let stop: (() => void) | undefined;
  const files = new Map<string, Exported>();

  const remove = async (file: Exported) => {
    if (files.get(file.id) !== file) return;
    files.delete(file.id);
    await removeQuietly(file.dir);
  };

  const start = async (request: IncomingMessage, response: ServerResponse) => {
    const reply = (status: number, error: string) =>
      response
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify({ error }));
    // A form on another site can post here; only the viewer's own page may.
    if (
      request.method !== "POST" ||
      !isOwnOrigin(request) ||
      request.headers["content-type"] !== "application/json"
    ) {
      reply(403, "exports are started from the viewer");
      return;
    }
    let body: Partial<ExportRequest> | null;
    try {
      body = JSON.parse(await readBody(request)) as Partial<ExportRequest> | null;
    } catch {
      reply(400, "not an export request");
      return;
    }
    const { project, video, flags } = body ?? {};
    if (typeof video !== "string" || !isVideoName(video) || !isRenderFlags(flags)) {
      reply(400, "not an export request");
      return;
    }
    const container = containerOf(flags.output ?? "");
    try {
      parseRenderFlags(flags);
      if (container === undefined) throw new UsageError("--output must name an .mp4 or .mkv file");
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      reply(400, error.message);
      return;
    }
    // A tab left open on another project whose preview used this port.
    if (project !== root) {
      reply(409, "this page shows another project; reload it");
      return;
    }
    if (closing) {
      reply(503, "reel preview is stopping");
      return;
    }
    if (running !== undefined) {
      reply(409, "an export is running; wait for it or cancel it");
      return;
    }
    // The page closed the request: Cancel, or the tab went away.
    const cancel = new AbortController();
    response.once("close", () => {
      if (!response.writableFinished) cancel.abort();
    });
    let finished!: () => void;
    running = new Promise((done) => (finished = done));
    stop = () => cancel.abort();
    const send = (event: ExportEvent) => response.write(`${JSON.stringify(event)}\n`);
    /** The export's directory while it is not yet a finished file. */
    let dir: string | undefined;
    try {
      dir = await makeTempDir("reel-export-");
      const path = join(dir, `export${container}`);
      response.writeHead(200, {
        "content-type": "application/x-ndjson",
        "cache-control": "no-store",
      });
      // The page hears at once that the export started, not with the first frame.
      response.flushHeaders();
      const ended = await render(video, { ...flags, output: path }, send, cancel.signal);
      if (ended.type === "error") {
        send(ended);
        return;
      }
      const id = randomUUID();
      files.set(id, { id, dir, path, name: flags.output!, container });
      dir = undefined;
      // A Map iterates in insertion order: the first is the oldest.
      if (files.size > EXPORTS_KEPT) await remove(files.values().next().value!);
      send({ ...ended, url: `${EXPORT_PATH}/${id}` });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (response.headersSent) send({ type: "error", error: message });
      else reply(500, message);
    } finally {
      if (!response.writableEnded) response.end();
      if (dir !== undefined) await removeQuietly(dir);
      stop = undefined;
      running = undefined;
      finished();
    }
  };

  /**
   * Runs `reel render` for one video, sending its progress, until it has
   * exited. Aborting `signal` stops it and the FFmpeg it started.
   */
  const render = (
    video: string,
    flags: ExportRequest["flags"],
    send: (event: ExportEvent) => void,
    signal: AbortSignal,
  ) =>
    new Promise<Ended>((resolve) => {
      const cancelled = { type: "error", error: "the export was cancelled" } as const;
      // The page may have gone while the export's directory was made.
      if (signal.aborted) {
        resolve(cancelled);
        return;
      }
      // Its own process group, so a cancel reaches the FFmpeg it runs too,
      // which could otherwise finish its mux after the render has exited.
      const child = spawn(
        process.execPath,
        [cliPath, "render", `--video=${video}`, ...renderArgs(flags), "--json"],
        {
          cwd: root,
          env: { ...process.env, REEL_PROGRESS: "json" },
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        },
      );
      // SIGTERM lets the render close its browsers and remove its temporary files.
      const kill = () => {
        if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
          process.kill(-child.pid, "SIGTERM");
        }
      };
      signal.addEventListener("abort", kill, { once: true });
      let stdout = "";
      let stderr = "";
      let failure: Error | undefined;
      child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
      createInterface({ input: child.stderr }).on("line", (line) => {
        const progress = progressOf(line);
        if (progress === undefined) stderr += `${line}\n`;
        else send({ type: "progress", ...progress });
      });
      child.once("error", (error) => (failure = error));
      // Settled only once it has exited: the next export must not start while it cleans up.
      child.once("close", (code) => {
        signal.removeEventListener("abort", kill);
        if (signal.aborted) resolve(cancelled);
        else if (failure !== undefined) resolve({ type: "error", error: failure.message });
        else resolve(outcome(stdout, stderr, code));
      });
    });

  /**
   * `GET` or `HEAD` sends a finished file, as often as asked: a save the
   * page cancels may be tried again. `DELETE` from the page, once it has
   * saved the file, removes it.
   */
  const file = async (request: IncomingMessage, response: ServerResponse, id: string) => {
    const exported = files.get(id);
    if (request.method === "DELETE") {
      if (!isOwnOrigin(request)) response.writeHead(403).end();
      else if (exported === undefined) response.writeHead(404).end();
      else {
        await remove(exported);
        response.writeHead(204).end();
      }
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405).end();
      return;
    }
    if (exported === undefined) {
      response.writeHead(404).end();
      return;
    }
    const { size } = await stat(exported.path);
    response.writeHead(200, {
      "content-type": CONTAINERS[exported.container],
      "content-length": size,
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(exported.name)}`,
      "cache-control": "no-store",
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    // A client that goes away ends the copy; nothing is thrown.
    await pipeline(createReadStream(exported.path), response).catch(() => {});
  };

  return {
    handle(request, response, path) {
      if (path === EXPORT_PATH) {
        start(request, response).catch((error: unknown) => {
          if (response.headersSent) return;
          const message = error instanceof Error ? error.message : String(error);
          response
            .writeHead(500, { "content-type": "application/json" })
            .end(JSON.stringify({ error: message }));
        });
        return true;
      }
      if (path.startsWith(`${EXPORT_PATH}/`)) {
        file(request, response, path.slice(EXPORT_PATH.length + 1)).catch(() => {
          if (!response.headersSent) response.writeHead(500).end();
        });
        return true;
      }
      return false;
    },
    async close() {
      closing = true;
      stop?.();
      await running;
      await Promise.all([...files.values()].map(remove));
    },
  };
}

/**
 * Removes an export's directory. A failure must not hold the export slot or
 * stop the preview: the directory goes when the process exits (`src/temp.ts`).
 */
async function removeQuietly(dir: string): Promise<void> {
  await removeTempDir(dir).catch(() => {});
}

/** A `REEL_PROGRESS=json` line, or `undefined` for any other line on stderr. */
function progressOf(line: string): { done: number; total: number } | undefined {
  try {
    const { done, total } = JSON.parse(line) as { done?: unknown; total?: unknown };
    return typeof done === "number" && typeof total === "number" ? { done, total } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * How a finished `reel render --json` ended: its result, with any findings,
 * when it wrote the file; else its error, or the findings that stopped it.
 */
function outcome(stdout: string, stderr: string, code: number | null): Ended {
  let result: {
    path?: string;
    frames?: number;
    fps?: number;
    seconds?: number;
    error?: string;
    findings?: Finding[];
  };
  try {
    result = JSON.parse(stdout) as typeof result;
  } catch {
    return { type: "error", error: stderr.trim() || `reel render exited with code ${code}` };
  }
  const findings = result.findings ?? [];
  if (result.path !== undefined) {
    const { frames = 0, fps = 0, seconds = 0 } = result;
    return { type: "done", frames, fps, seconds, findings };
  }
  return { type: "error", error: result.error ?? formatFindings(findings).join("\n") };
}
