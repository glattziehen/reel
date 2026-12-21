// URLs and messages the server and the viewer agree on. No imports with side
// effects, so both the CLI and the viewer bundle can use it.
import type { Finding } from "../checks/findings.ts";
import type { Layout } from "../preview/inputs.ts";
import type { RenderFlags } from "../render/options.ts";
import type { CommentState } from "./comments.ts";

/** The page that boots the video; capture's and, booted live, the viewer's. */
export const PAGE_PATH = "/__reel/page";

/** The viewer's page; `/` redirects here. */
export const VIEWER_PATH = "/__reel/viewer/";

/** The viewer's bundle. */
export const VIEWER_SCRIPT = `${VIEWER_PATH}viewer.js`;

/** The WebSocket the server pushes messages on. Vite's own, for hot updates, is at `/`. */
export const SOCKET_PATH = "/__reel/socket";

/** Review comments: `POST` a `CommentRequest`, answered with a `CommentReply`. */
export const COMMENTS_PATH = "/__reel/comments";

/** Background drafts: `POST` a `ChunksRequest` whenever the page's layout or the playhead changes; `GET` `<key>.mp4` below it for a chunk's draft. */
export const CHUNKS_PATH = "/__reel/chunks/";

/**
 * Exports: `POST` an `ExportRequest`, answered with one `ExportEvent` per
 * line while `reel render` runs; closing the request stops the render. Then
 * `GET` or `HEAD` the `done` event's `url` for the file, and `DELETE` it once
 * saved.
 */
export const EXPORT_PATH = "/__reel/export";

/** A render of a video to a file; `flags.output` is only the file's name, its extension the container. */
export type ExportRequest = { project: string; video: string; flags: RenderFlags };

export type ExportEvent =
  | { type: "progress"; done: number; total: number }
  | { type: "done"; url: string; frames: number; fps: number; seconds: number; findings: Finding[] }
  | { type: "error"; error: string };

/** The background drafts' sizes the viewer offers: half the video's, the least that still reads, up to its own. */
export const DRAFT_SCALES = [0.5, 0.75, 1];

/** What the viewer tells the server of a video for its background drafts. */
export type ChunksRequest = {
  /** The project the page was served for; another project's preview on the port ignores it. */
  project: string;
  video: string;
  layout: Layout;
  /** The playhead, a frame. */
  at: number;
  playing: boolean;
  /** Draft pixels per video pixel: one of `DRAFT_SCALES`. */
  scale: number;
};

/**
 * Frames `[first, end)` of a video and their background draft: `ready` with
 * the draft's `url`; `rendering`; `stale`, waiting to render; `failed`, which
 * playback shows live until an edit changes it.
 */
export type ChunkState = {
  first: number;
  end: number;
  state: "ready" | "rendering" | "stale" | "failed";
  url?: string;
};

/** A video's findings file as `reel check` writes it; `null` before the first check. */
export type FindingsReport = {
  findings: Finding[];
  /** The clip a `--scene` check covered: its findings' frames count from that clip's first frame. */
  scene?: string;
};

/** What the server pushes to every open viewer. */
export type ViewerMessage =
  /** Sent for each video on connect, then for a video whenever its report changes. */
  | { type: "findings"; video: string; report: FindingsReport | null }
  /** Modules that do not compile now, as `runtime_error`s at their file and line. */
  | { type: "build"; findings: Finding[] }
  /** The review comments, after any change. */
  | { type: "comments"; state: CommentState }
  /** A file of the project was added, changed or removed. */
  | { type: "changed"; file: string }
  /** A video's chunks, whenever a save, a layout or a render changes them. */
  | { type: "chunks"; video: string; chunks: ChunkState[] };
