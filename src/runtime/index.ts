// The page runtime: mounts the project's video, and exposes the page
// contract the renderer drives as `window.__reel`.
import { createElement, Suspense, type ComponentType } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { setSourceRoot } from "../lib/jsx-dev-runtime.ts";
import { Pending, stage } from "../lib/reel.tsx";
import { TimelineError } from "../lib/timeline.ts";
import { probe, type ProbedElement } from "./probe.ts";
import { createSeek } from "./seek.ts";

/** A finding as the page reports it; see `Finding` in `src/checks/findings.ts`. */
export type PageFinding = {
  code: "runtime_error" | "timeline_invalid" | "timeline_cut";
  severity: "error" | "warning";
  file?: string;
  line?: number;
  message: string;
  fix?: string;
};

export type ClipInfo = {
  /** Stable: its position in the clip tree, as `0`, `0.1`, `0.1.2`. */
  id: string;
  parentId: string | null;
  name?: string;
  /** First frame in the video's frames. */
  start: number;
  frames: number;
  /** Frames shared with the previous clip of its sequence (its `enter`), else 0. */
  overlap: number;
};

/** The page contract; see the plan's Interfaces: Page contract. */
export type ReelPage = {
  width: number;
  height: number;
  fps: number;
  frames: number;
  /** Renders `frame`, positions CSS animations, resolves when nothing is suspended; rejects with an error carrying `finding`. */
  seek(frame: number): Promise<void>;
  /** Waits for fonts and the visible images. */
  settle(): Promise<void>;
  /** Every clip, parents before children. */
  clips: ClipInfo[];
  /** Warnings found at boot (`timeline_cut`). */
  findings: PageFinding[];
  /** The current frame's rendered elements, each with its JSX line and clip; see `src/runtime/probe.ts`. */
  probe(): ProbedElement[];
};

declare global {
  interface Window {
    __reel?: ReelPage;
    /** Set instead of `__reel` when the video cannot mount. */
    __reelFindings?: PageFinding[];
    /** Set when an uncaught error reached the page, which may stop the boot. */
    __reelPageError?: boolean;
  }
}

/**
 * Loads the video module and mounts its default export. `root` is the
 * project directory with a trailing `/`, cut from source positions.
 */
addEventListener("error", () => (window.__reelPageError = true));
addEventListener("unhandledrejection", () => (window.__reelPageError = true));

export async function boot(
  load: () => Promise<{ default?: ComponentType }>,
  root: string,
): Promise<void> {
  setSourceRoot(root);
  try {
    const Video = (await load()).default;
    // A function, or an object such as memo() or lazy() returns.
    if (Video === undefined || Video === null) {
      throw new TimelineError(
        "src/video.tsx has no default export",
        "export the video component: export default function Video() { return <Reel …> }",
        "src/video.tsx",
      );
    }
    const container = document.getElementById("reel-root")!;
    // React reports a render error here and unmounts the tree; the seek that
    // caused it rejects with it.
    let failed: PageFinding | undefined;
    const react = createRoot(container, {
      onUncaughtError: (error) => (failed ??= findingOf(error)),
    });
    // A boundary of its own: the video may suspend before it renders <Reel>.
    flushSync(() =>
      react.render(
        createElement(Suspense, { fallback: createElement(Pending) }, createElement(Video)),
      ),
    );
    await stage.ready();
    if (failed !== undefined) throw failedWith(failed);
    if (stage.info === undefined) {
      throw new TimelineError(
        "the video's default export did not render a <Reel>",
        "return <Reel width={…} height={…} fps={…}> from the default export of src/video.tsx",
        "src/video.tsx",
      );
    }
    const { clips, findings } = readClips(container, stage.info.frames);
    const invalid = findings.find((finding) => finding.severity === "error");
    if (invalid !== undefined) throw failedWith(invalid);
    const seek = createSeek(stage.info.fps, container);
    await seek(0);
    window.__reel = {
      ...stage.info,
      async seek(frame) {
        await seek(frame);
        if (failed !== undefined) throw failedWith(failed);
      },
      settle,
      clips,
      findings,
      probe: () => {
        const { width, height } = stage.info!;
        return probe(container.querySelector<HTMLElement>("[data-reel-stage]")!, width, height);
      },
    };
  } catch (error) {
    window.__reelFindings = [findingOf(error)];
  }
}

function failedWith(finding: PageFinding): Error {
  return Object.assign(new Error(finding.message), { finding });
}

function findingOf(error: unknown): PageFinding {
  const carried = (error as { finding?: PageFinding } | null)?.finding;
  if (carried !== undefined) return carried;
  if (error instanceof TimelineError) {
    return {
      code: "timeline_invalid",
      severity: "error",
      ...location(error.source),
      message: error.message,
      fix: error.fix,
    };
  }
  return {
    code: "runtime_error",
    severity: "error",
    message: `the page threw: ${error instanceof Error ? error.message : String(error)}`,
    fix: "fix the error in the component that threw",
  };
}

function location(source: string | undefined): { file?: string; line?: number } {
  const match = source === undefined ? null : /^(.*):(\d+)$/.exec(source);
  if (match === null) return source === undefined ? {} : { file: source };
  return { file: match[1]!, line: Number(match[2]) };
}

/**
 * Every clip from the DOM, in document order, which puts parents before
 * children; with duplicate names (`timeline_invalid`) and clips that end
 * before a clip inside them (`timeline_cut`).
 */
function readClips(
  container: HTMLElement,
  videoFrames: number,
): { clips: ClipInfo[]; findings: PageFinding[] } {
  const clips: ClipInfo[] = [];
  const findings: PageFinding[] = [];
  const ids = new Map<Element, ClipInfo>();
  const counts = new Map<string | null, number>();
  const names = new Set<string>();
  for (const element of container.querySelectorAll<HTMLElement>("[data-reel-clip]")) {
    const parentElement = element.parentElement?.closest("[data-reel-clip]");
    const parent = parentElement == null ? null : ids.get(parentElement)!;
    const index = counts.get(parent?.id ?? null) ?? 0;
    counts.set(parent?.id ?? null, index + 1);
    const data = element.dataset;
    const name = data["reelName"];
    const clip: ClipInfo = {
      id: parent === null ? String(index) : `${parent.id}.${index}`,
      parentId: parent?.id ?? null,
      ...(name === undefined ? {} : { name }),
      start: Number(data["reelStart"]),
      frames: Number(data["reelFrames"]),
      overlap: Number(data["reelOverlap"]),
    };
    ids.set(element, clip);
    clips.push(clip);
    if (name !== undefined) {
      if (names.has(name)) {
        findings.push({
          code: "timeline_invalid",
          severity: "error",
          ...location(data["reelSrc"]),
          message: `two clips are named "${name}"`,
          fix: "give each named clip a name of its own",
        });
      }
      names.add(name);
    }
    const end = clip.start + clip.frames;
    const outer =
      parentElement == null
        ? {
            start: 0,
            end: videoFrames,
            what: "the video",
            source: container.querySelector<HTMLElement>("[data-reel-stage]")?.dataset["reelSrc"],
          }
        : {
            start: parent!.start,
            end: parent!.start + parent!.frames,
            what: `its enclosing clip`,
            source: (parentElement as HTMLElement).dataset["reelSrc"],
          };
    if (end > outer.end) {
      findings.push({
        code: "timeline_cut",
        severity: "warning",
        ...location(outer.source),
        message: `${name === undefined ? "a clip" : `clip "${name}"`} runs to frame ${end}, but ${outer.what} ends at frame ${outer.end}: its last ${end - outer.end} frames never show`,
        fix: `lengthen ${outer.what} to ${end - outer.start} frames, or shorten the clip inside it`,
      });
    }
  }
  return { clips, findings };
}

const decoded = new WeakMap<HTMLImageElement, string>();

/** Fonts, and every image the current frame shows. */
async function settle(): Promise<void> {
  const images: Promise<void>[] = [];
  for (const image of document.images) {
    // Already decoded for the source it shows: nothing to wait for.
    if (image.complete && decoded.get(image) === image.currentSrc) continue;
    if (!image.checkVisibility()) continue;
    // decode() waits for a lazy image forever.
    if (image.loading === "lazy") image.loading = "eager";
    images.push(
      image.decode().then(
        () => void decoded.set(image, image.currentSrc),
        () => {},
      ),
    );
  }
  await Promise.all([document.fonts.ready, ...images]);
}
