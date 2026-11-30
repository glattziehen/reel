// URLs and messages the server and the viewer agree on. No imports with side
// effects, so both the CLI and the viewer bundle can use it.
import type { Finding } from "../checks/findings.ts";

/** The page that boots the video; capture's and, booted live, the viewer's. */
export const PAGE_PATH = "/__reel/page";

/** The viewer's page; `/` redirects here. */
export const VIEWER_PATH = "/__reel/viewer/";

/** The viewer's bundle. */
export const VIEWER_SCRIPT = `${VIEWER_PATH}viewer.js`;

/** The WebSocket the server pushes messages on. Vite's own, for hot updates, is at `/`. */
export const SOCKET_PATH = "/__reel/socket";

/** Draft renders: `POST` of `RenderRequest` as JSON. */
export type RenderRequest = { fps?: number };
export const RENDER_PATH = "/__reel/render";

/** The latest draft, published by `RENDER_PATH`. */
export const DRAFT_PATH = "/__reel/draft.mp4";

/** `.reel/findings.json` as `reel check` writes it; `null` before the first check. */
export type FindingsReport = {
  findings: Finding[];
  /** The clip a `--scene` check covered: its findings' frames count from that clip's first frame. */
  scene?: string;
};

/** What the server pushes to every open viewer. */
export type ViewerMessage =
  | { type: "findings"; report: FindingsReport | null }
  /** Modules that do not compile now, as `runtime_error`s at their file and line. */
  | { type: "build"; findings: Finding[] }
  /** A file of the project was added, changed or removed. */
  | { type: "changed" };

/** The draft-render endpoint's answer. */
export type RenderReply =
  | { url: string }
  /** `busy`: another draft is rendering. */
  | { error: string; findings?: Finding[]; busy?: boolean };
