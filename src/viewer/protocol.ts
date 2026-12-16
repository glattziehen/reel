// URLs and messages the server and the viewer agree on. No imports with side
// effects, so both the CLI and the viewer bundle can use it.
import type { Finding } from "../checks/findings.ts";
import type { Layout } from "../preview/inputs.ts";
import type { CommentState } from "./comments.ts";

/** The page that boots the video; capture's and, booted live, the viewer's. */
export const PAGE_PATH = "/__reel/page";

/** The viewer's page; `/` redirects here. */
export const VIEWER_PATH = "/__reel/viewer/";

/** The viewer's bundle. */
export const VIEWER_SCRIPT = `${VIEWER_PATH}viewer.js`;

/** The WebSocket the server pushes messages on. Vite's own, for hot updates, is at `/`. */
export const SOCKET_PATH = "/__reel/socket";

/** Draft renders: `POST`, with a `video` query parameter naming the video, and `fps` for another rate than its own. */
export const RENDER_PATH = "/__reel/render";

/** Review comments: `POST` a `CommentRequest`, answered with a `CommentReply`. */
export const COMMENTS_PATH = "/__reel/comments";

/** The latest draft, published by `RENDER_PATH`. */
export const DRAFT_PATH = "/__reel/draft.mp4";

/** Background drafts: `POST` a `ChunksRequest` whenever the page's layout or the playhead changes; `GET` `<key>.mp4` below it for a chunk's draft. */
export const CHUNKS_PATH = "/__reel/chunks/";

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

/** The draft-render endpoint's answer. */
export type RenderReply =
  | { url: string }
  /** `busy`: another draft is rendering. */
  | { error: string; findings?: Finding[]; busy?: boolean };
