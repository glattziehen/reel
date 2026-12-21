// The viewer's Export: `reel render` run as a child of the preview, its
// progress streamed to the page, and the finished file served once for the
// page to save. A child, not an in-process render, so closing the request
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

/** The finished file: served at `EXPORT_PATH/<id>` until the next export. */
type Exported = { id: string; dir: string; path: string; name: string; container: Container };

export type Exports = {
  handle(request: IncomingMessage, response: ServerResponse, path: string): boolean;
  /** Stops a running export and removes the last file. */
  close(): Promise<void>;
};

/** Exports of `root`'s videos, one at a time; `isOwnOrigin` tells the viewer's own page. */
export function createExports(root: string, isOwnOrigin: (origin?: string) => boolean): Exports {
  let running: Promise<void> | undefined;
  /** Cancels the running export. */
  let stop: (() => void) | undefined;
  let last: Exported | undefined;

  const start = async (request: IncomingMessage, response: ServerResponse) => {
    const reply = (status: number, error: string) =>
      response
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify({ error }));
    // A form on another site can post here; only the viewer's own page may.
    if (
      request.method !== "POST" ||
      !isOwnOrigin(request.headers.origin) ||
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
    try {
      await removeLast();
      const dir = await makeTempDir("reel-export-");
      const file: Exported = {
        id: randomUUID(),
        dir,
        path: join(dir, `export${container}`),
        name: flags.output!,
        container,
      };
      response.writeHead(200, {
        "content-type": "application/x-ndjson",
        "cache-control": "no-store",
      });
      const send = (event: ExportEvent) => response.write(`${JSON.stringify(event)}\n`);
      const ended = await render(video, { ...flags, output: file.path }, send, cancel.signal);
      if (ended.type === "done") {
        last = file;
        send({ ...ended, url: `${EXPORT_PATH}/${file.id}` });
      } else {
        await removeTempDir(dir);
        send(ended);
      }
      response.end();
    } finally {
      stop = undefined;
      running = undefined;
      finished();
    }
  };

  /** Runs `reel render` for one video, sending its progress, until it ends or `signal` aborts. */
  const render = (
    video: string,
    flags: ExportRequest["flags"],
    send: (event: ExportEvent) => void,
    signal: AbortSignal,
  ) =>
    new Promise<Ended>((resolve) => {
      const child = spawn(
        process.execPath,
        [cliPath, "render", `--video=${video}`, ...renderArgs(flags), "--json"],
        {
          cwd: root,
          env: { ...process.env, REEL_PROGRESS: "json" },
          stdio: ["ignore", "pipe", "pipe"],
          // SIGTERM lets the render close its browsers and remove its temporary files.
          signal,
          killSignal: "SIGTERM",
        },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
      createInterface({ input: child.stderr }).on("line", (line) => {
        const progress = progressOf(line);
        if (progress === undefined) stderr += `${line}\n`;
        else send({ type: "progress", ...progress });
      });
      const cancelled = { type: "error", error: "the export was cancelled" } as const;
      child.once("error", (error) =>
        resolve(signal.aborted ? cancelled : { type: "error", error: error.message }),
      );
      child.once("close", (code) =>
        resolve(signal.aborted ? cancelled : outcome(stdout, stderr, code)),
      );
    });

  const removeLast = async () => {
    if (last === undefined) return;
    const { dir } = last;
    last = undefined;
    await removeTempDir(dir);
  };

  const download = async (id: string, response: ServerResponse) => {
    const file = last;
    if (file === undefined || file.id !== id) {
      response.writeHead(404).end();
      return;
    }
    const { size } = await stat(file.path);
    response.writeHead(200, {
      "content-type": CONTAINERS[file.container],
      "content-length": size,
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "cache-control": "no-store",
    });
    // A client that goes away ends the copy; nothing is thrown.
    await pipeline(createReadStream(file.path), response).catch(() => {});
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
      if (path.startsWith(`${EXPORT_PATH}/`) && request.method === "GET") {
        download(path.slice(EXPORT_PATH.length + 1), response).catch(() => {
          if (!response.headersSent) response.writeHead(500).end();
        });
        return true;
      }
      return false;
    },
    async close() {
      stop?.();
      await running;
      await removeLast();
    },
  };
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
