// The page runtime: mounts the project's video, and exposes the page
// contract the renderer drives as `window.__reel`.
import { createElement, Suspense, type ComponentType } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { setSourceRoot } from "../lib/jsx-dev-runtime.ts";
import { Pending, stage } from "../lib/reel.tsx";
import { TimelineError } from "../lib/timeline.ts";
import { probe, type ProbedElement } from "./probe.ts";
import { followUpdates, goLive, LiveMedia, type HotContext } from "./live.ts";
import { AnimatedImages } from "./animated.ts";
import { MediaHold, PageMedia, type FrameSources, type MediaInfo } from "./media.ts";
import { TextFit } from "./fit.ts";
import { createSeek } from "./seek.ts";
import type { Samples } from "./frames.ts";

export type { FrameSources, HotContext, MediaInfo };

/** A finding as the page reports it; see `Finding` in `src/checks/findings.ts`. */
export type PageFinding = {
  code:
    | "runtime_error"
    | "timeline_invalid"
    | "timeline_cut"
    | "media_added_late"
    | "missing_file"
    | "media_unreadable"
    | "animated_image"
    | "image_external_resource"
    | "network_request_blocked";
  severity: "error" | "note";
  clip?: string;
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
  /** Frames shared with the previous clip of its montage (its `enter`), else 0. */
  overlap: number;
  /** The JSX line of its `<Clip>`, "src/video.tsx:9": `reel diff` reads what the clip shows from there. */
  source?: string;
};

/** The page contract between the runtime and the CLI. */
export type ReelPage = {
  width: number;
  height: number;
  fps: number;
  frames: number;
  /**
   * Renders `frame`, positions CSS animations, resolves when nothing is
   * suspended; rejects with an error carrying `finding`. The live page also
   * fits `data-fit` text here.
   */
  seek(frame: number): Promise<void>;
  /**
   * Waits for fonts and the visible images, then fits `data-fit` text to the
   * layout they give; returns media findings not reported before. The live
   * page fits on `seek` instead, which is all the viewer calls.
   */
  settle(): Promise<PageFinding[]>;
  /** Every clip, parents before children. */
  clips: ClipInfo[];
  /** Notes found at boot (`timeline_cut`). */
  findings: PageFinding[];
  /** The current frame's rendered elements, each with its JSX line and clip; see `src/runtime/probe.ts`. */
  probe(): ProbedElement[];
  /** Every `<video>` and `<audio>` in the tree at boot. */
  media: MediaInfo[];
  /** Capture only: each `<video>` shows the frames extracted for `captures` from the next seek on. */
  useFrames(sources: FrameSources, captures: Samples[]): void;
  /** Viewer only: whether each `<video>` plays natively between seeks, `speed` times as fast as the video. */
  setPlaying(playing: boolean, speed: number): void;
  /**
   * Viewer only: `listener` runs after each hot update, once the page's
   * settings, `clips` and `media` have been read again. The page is then
   * at the frame it showed, but CSS animations are positioned and media
   * placed only by the next seek.
   */
  onUpdate(listener: () => void): void;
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

addEventListener("error", () => (window.__reelPageError = true));
addEventListener("unhandledrejection", () => (window.__reelPageError = true));

/**
 * Loads the video module and mounts its default export. `root` is the
 * project directory with a trailing `/`, cut from source positions; `file`
 * the module, relative to it, which findings about the export name. `hot`,
 * the bundler's hot context, boots the page live for the viewer; see
 * `src/runtime/live.ts`.
 */
export async function boot(
  load: () => Promise<{ default?: ComponentType }>,
  root: string,
  file: string,
  hot?: HotContext,
): Promise<void> {
  setSourceRoot(root);
  if (hot !== undefined) goLive();
  try {
    const Video = (await load()).default;
    // A function, or an object such as memo() or lazy() returns.
    if (Video === undefined || Video === null) {
      throw new TimelineError(
        `${file} has no default export`,
        "export the video component: export default function Video() { return <Reel …> }",
        file,
      );
    }
    const container = document.getElementById("reel-root")!;
    // Before the first render, so no media file starts loading.
    const hold = new MediaHold(container, hot !== undefined);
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
    let tree = readTree(container, file);
    // Capture keeps the rate it encodes at; the viewer follows a hot update's.
    const bootFps = stage.info!.fps;
    const fps = () => (hot === undefined ? bootFps : stage.info!.fps);
    const seek = createSeek(fps, container);
    const animated = new AnimatedImages(container, fps);
    const fit = new TextFit(container);
    const fitText = () => fit.run(Math.min(stage.info!.width, stage.info!.height));
    // Renders `frame` at the authored sizes, so a component that reads a size
    // in an effect never reads the fit of the frame before.
    const render = async (frame: number) => {
      fit.clear();
      await seek(frame);
      if (failed !== undefined) throw failedWith(failed);
    };
    const probeNow = () => {
      const { width, height } = stage.info!;
      return probe(
        container.querySelector<HTMLElement>("[data-reel-stage]")!,
        width,
        height,
        tree.ids,
      );
    };
    if (hot === undefined) {
      const media = new PageMedia(container, hold, tree.ids, stage.info!.frames, bootFps, root);
      await seek(0);
      window.__reel = {
        ...stage.info!,
        async seek(frame) {
          await render(frame);
          await Promise.all([media.seek(frame), animated.show(frame)]);
        },
        async settle() {
          const [found] = await Promise.all([media.settle(), document.fonts.ready]);
          await fitText();
          return [...animated.takeFindings(), ...found];
        },
        clips: tree.clips,
        findings: tree.findings,
        probe: probeNow,
        media: media.info,
        useFrames: (sources, captures) => media.useFrames(sources, captures),
        setPlaying: () => {},
        onUpdate: () => {},
      };
      return;
    }
    const media = new LiveMedia(container);
    const mediaFindings = media.read(tree.ids, stage.info!.frames, stage.info!.fps);
    await seek(0);
    const listeners: (() => void)[] = [];
    const page: ReelPage = {
      ...stage.info!,
      async seek(frame) {
        await render(frame);
        media.seek(frame);
        await animated.show(frame);
        // An image that decodes later can change the layout; the next seek fits to it.
        await fitText();
      },
      async settle() {
        await document.fonts.ready;
        return [];
      },
      clips: tree.clips,
      findings: [...tree.findings, ...mediaFindings],
      probe: probeNow,
      media: media.info,
      useFrames: () => {},
      setPlaying: (playing, speed) => media.setPlaying(playing, speed),
      onUpdate: (listener) => listeners.push(listener),
    };
    // Counts updates, so a read that waits on Suspense gives way to a later update.
    let updates = 0;
    followUpdates(
      hot,
      // React Refresh renders a root that failed again: it may recover.
      () => (failed = undefined),
      async () => {
        const update = ++updates;
        // An edit that suspends shows its new tree only once Suspense reveals it.
        await stage.ready();
        if (update !== updates) return;
        try {
          if (failed !== undefined) throw failedWith(failed);
          tree = readTree(container, file);
          const found = media.read(tree.ids, stage.info!.frames, stage.info!.fps);
          Object.assign(page, stage.info, {
            clips: tree.clips,
            findings: [...tree.findings, ...found],
            media: media.info,
          });
        } catch (error) {
          failed = findingOf(error);
        }
        for (const listener of listeners) listener();
      },
    );
    window.__reel = page;
  } catch (error) {
    window.__reelFindings = [findingOf(error)];
  }
}

/** The mounted video's clips; throws when it rendered no `<Reel>` or placed its clips wrongly. */
function readTree(container: HTMLElement, file: string): ReturnType<typeof readClips> {
  if (stage.info === undefined || container.querySelector("[data-reel-stage]") === null) {
    throw new TimelineError(
      "the video's default export did not render a <Reel>",
      `return <Reel width={…} height={…} fps={…}> from the default export of ${file}`,
      file,
    );
  }
  const read = readClips(container, stage.info.frames);
  const invalid = read.findings.find((finding) => finding.severity === "error");
  if (invalid !== undefined) throw failedWith(invalid);
  return read;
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
): { clips: ClipInfo[]; ids: Map<Element, ClipInfo>; findings: PageFinding[] } {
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
      ...(data["reelSrc"] === undefined ? {} : { source: data["reelSrc"] }),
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
        severity: "note",
        ...location(outer.source),
        message: `${name === undefined ? "a clip" : `clip "${name}"`} runs to frame ${end}, but ${outer.what} ends at frame ${outer.end}: its last ${end - outer.end} frames never show`,
        fix: `lengthen ${outer.what} to ${end - outer.start} frames, or shorten the clip inside it`,
      });
    }
  }
  return { clips, ids, findings };
}
