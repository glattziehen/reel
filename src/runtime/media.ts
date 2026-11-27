// In-page media for capture: <video> elements showing extracted frames by
// time, and each module's images (src/runtime/images.ts). The frame swap runs
// only once the capturing session asks for it, so a live viewer keeps native
// playback.
import { clipSourceTime, firstFrameAtOrAfter, sourceFrameAt } from "./frames.ts";
import {
  load,
  ModuleImages,
  projectPath,
  reelSheets,
  type Loading,
  type Problem,
} from "./images.ts";

/** A `<video>` or `<audio>` in a module, as the CLI needs it to extract frames and mix sound. */
export type MediaTag = {
  kind: "video" | "audio";
  /** Project-relative path of the file, `/`-separated. */
  src: string;
  /** `data-start`: module-local second the clip starts. */
  start: number;
  /** `data-offset`: second of the source the clip starts at; 0 for `<audio>`. */
  offset: number;
  /** `data-volume`: linear gain, default 1. */
  volume: number;
  /** Whether it adds sound to the mix: every `<audio>`, and a `<video data-audio>`. */
  audio: boolean;
};

/** Frames the CLI extracted from one source file; see `src/media/video.ts`. */
export type FrameSource = {
  /** URL path of the directory holding `<index>.jpg`, with a trailing slash. */
  dir: string;
  /** Each frame's time in seconds from the source's start, ascending. */
  pts: number[];
  /** When the last frame stops showing. */
  end: number;
  /** Display size of a frame, for the box before and after the clip shows. */
  width: number;
  height: number;
};

/** Frame sources by `MediaTag.src`; `null` for a file the CLI could not read. */
export type FrameSources = Record<string, FrameSource | null>;

/** Thrown for media markup reel cannot use: a `data-*` value that is not a number ≥ 0, a `<video>` without `src`. */
/** Markup reel cannot use, with the change that fixes it. */
export class MediaMarkupError extends Error {
  readonly fix: string;

  constructor(message: string, fix: string) {
    super(message);
    this.fix = fix;
  }
}

let frameSources: FrameSources | undefined;
let nextVideoId = 1;
/** Whether the viewer is playing; see `setPlaying`. */
let playing = false;
/** Every viewer `<video>` of the mounted modules, so a pause stops them all. */
const liveVideos = new Set<LiveVideo>();

/**
 * Keeps capture pages from loading `<video>` and `<audio>` files, which
 * they never play: run on a module's markup before it enters the page, so
 * not even metadata is fetched. `src` stays for selectors that match it.
 * `autoplay` would override `preload`, so it goes (lint flags it anyway).
 */
export function holdVideos(root: DocumentFragment | ShadowRoot): void {
  for (const element of root.querySelectorAll<HTMLMediaElement>("video, audio")) {
    element.preload = "none";
    element.removeAttribute("autoplay");
  }
}

/** The media of one mounted module. */
export class ModuleMedia {
  readonly tags: MediaTag[];
  private readonly root: ShadowRoot;
  private readonly file: string;
  private readonly fps: number;
  private readonly videos: { element: HTMLVideoElement; tag: MediaTag }[];
  /** In the viewer, each `<video>` plays natively; see `LiveVideo`. */
  private readonly live: LiveVideo[] = [];
  private readonly images: ModuleImages;
  private swaps: VideoSwap[] | undefined;
  /** Problems found while seeking, returned by the next settle. */
  private readonly problems: Problem[] = [];

  /**
   * Reads the `<video>` and `<audio>` elements of a built module. Throws
   * `MediaMarkupError` for markup reel cannot use.
   */
  constructor(root: ShadowRoot, file: string, fps: number, capture: boolean) {
    this.root = root;
    this.file = file;
    this.fps = fps;
    this.images = new ModuleImages(root, file);
    this.videos = [];
    this.tags = [];
    // Elements build() added were not in the markup holdVideos saw.
    if (capture) holdVideos(root);
    else liveMedia(root);
    for (const element of root.querySelectorAll<HTMLMediaElement>("video, audio")) {
      const video = element instanceof HTMLVideoElement;
      if (element.getAttribute("src") === null) {
        if (element.querySelector("source") === null) continue;
        throw new MediaMarkupError(
          `<${element.localName}> has <source> children but no src; reel reads only src`,
          `put the file in the <${element.localName}>'s src attribute and remove its <source> children`,
        );
      }
      const src = projectPath(element.src);
      if (src === undefined) continue;
      const tag: MediaTag = {
        kind: video ? "video" : "audio",
        src,
        start: numberAttribute(element, "data-start", 0),
        offset: video ? numberAttribute(element, "data-offset", 0) : 0,
        volume: numberAttribute(element, "data-volume", 1),
        audio: !video || element.hasAttribute("data-audio"),
      };
      this.tags.push(tag);
      if (video) this.videos.push({ element, tag });
    }
    if (!capture) {
      const sheet = new CSSStyleSheet();
      reelSheets.add(sheet);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      for (const { element, tag } of this.videos) {
        const id = String(nextVideoId++);
        element.setAttribute("data-reel-video", id);
        const index = sheet.insertRule(`video[data-reel-video="${id}"] {}`, sheet.cssRules.length);
        const video = new LiveVideo(element, sheet.cssRules[index] as CSSStyleRule, tag, fps);
        this.live.push(video);
        liveVideos.add(video);
      }
    }
  }

  /** Stops the module's videos: it was hidden, or an ancestor was. */
  stop(): void {
    for (const video of this.live) video.stop();
  }

  /** The module left the page: nothing of it may keep running or stay referenced. */
  dispose(): void {
    for (const video of this.live) {
      video.stop();
      liveVideos.delete(video);
    }
    this.images.dispose();
  }

  /**
   * Shows the frame for module-local time `t` in each `<video>`, once
   * `useFrames` has been called; otherwise does nothing.
   */
  async seek(t: number): Promise<void> {
    for (const video of this.live) video.seek(t);
    if (frameSources === undefined || this.videos.length === 0) return;
    this.swaps ??= this.startSwaps(frameSources);
    // Capture seeks on the frame grid, where this is exact.
    const n = Math.round(t * this.fps);
    await Promise.all(this.swaps.map((swap) => swap.show(n)));
  }

  private startSwaps(sources: FrameSources): VideoSwap[] {
    const sheet = new CSSStyleSheet();
    reelSheets.add(sheet);
    const swaps = this.videos.map(({ element, tag }) => {
      const id = String(nextVideoId++);
      element.setAttribute("data-reel-video", id);
      const index = sheet.insertRule(`video[data-reel-video="${id}"] {}`, sheet.cssRules.length);
      return new VideoSwap(
        element,
        sheet.cssRules[index] as CSSStyleRule,
        tag,
        sources[tag.src] ?? null,
        this.fps,
        (problem) => this.problems.push({ ...problem, file: this.file }),
      );
    });
    this.root.adoptedStyleSheets = [...this.root.adoptedStyleSheets, sheet];
    return swaps;
  }

  /** Waits until the module's images can be painted; returns problems not reported before. */
  async settle(): Promise<Problem[]> {
    const problems = await this.images.settle();
    return [...this.problems.splice(0), ...problems];
  }
}

/** Shows one `<video>`'s frame for each module frame through a rule in an adopted sheet. */
class VideoSwap {
  private shown: number | undefined;
  /** The image the rule points at, kept referenced so it stays decoded. */
  private current: Loading | undefined;
  /** The following frame, loading while the current one is captured. */
  private next: Loading | undefined;
  private readonly placeholder: string | undefined;
  private hidingChecked = false;

  constructor(
    private readonly element: HTMLVideoElement,
    private readonly rule: CSSStyleRule,
    private readonly tag: MediaTag,
    private readonly source: FrameSource | null,
    private readonly fps: number,
    private readonly report: (problem: Omit<Problem, "file">) => void,
  ) {
    // A transparent image of the frame's size keeps the element's intrinsic
    // size while the clip is not showing, so layout does not jump when it starts.
    this.placeholder =
      source === null
        ? undefined
        : `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${source.width}" height="${source.height}"/>`)}`;
  }

  /** The source frame module frame `n` shows; -1 when the clip is not showing. */
  private indexAt(n: number): number {
    const s = clipSourceTime(n, this.tag.start, this.tag.offset, this.fps);
    return s === undefined || this.source === null
      ? -1
      : sourceFrameAt(this.source.pts, this.source.end, s);
  }

  async show(n: number): Promise<void> {
    const index = this.indexAt(n);
    if (index === this.shown) return;
    this.shown = index;
    const url = index < 0 ? this.placeholder : this.frameUrl(index);
    const style = this.rule.style;
    if (url === undefined) {
      this.current = undefined;
      style.removeProperty("content");
    } else {
      const loading = this.next?.url === url ? this.next : load(url);
      this.current = loading;
      // Decoded before the rule points at it, so the next capture paints it.
      if (!(await loading.loaded) && index >= 0) {
        throw new Error(`cannot load the extracted frame ${url}`);
      }
      style.setProperty("content", `url("${url}")`, "important");
    }
    // Outside the clip the element paints nothing, its box included.
    if (index < 0) {
      style.setProperty("visibility", "hidden", "important");
      this.checkHiding();
    } else style.removeProperty("visibility");
    // Capture usually asks for the following frames next; a slower source holds a frame for several.
    let following = index;
    for (let ahead = 1; ahead <= 3 && following === index; ahead++)
      following = this.indexAt(n + ahead);
    this.next = following >= 0 && following !== index ? load(this.frameUrl(following)) : undefined;
  }

  /**
   * An author's `!important` in a cascade layer beats the swap's unlayered
   * one, and the video would show before its clip. Checked once per element,
   * so it costs one style read per video, not per frame.
   */
  private checkHiding(): void {
    if (this.hidingChecked) return;
    this.hidingChecked = true;
    if (getComputedStyle(this.element).visibility === "hidden") return;
    this.report({
      code: "runtime_error",
      severity: "error",
      message: `<video src="${this.tag.src}">: its styles keep it visible outside its clip, so it would show before data-start or after its source ends`,
      fix: "remove visibility: … !important from the rules that match the <video>, including those inside @layer",
    });
  }

  private frameUrl(index: number): string {
    return `${this.source!.dir}${index}.jpg`;
  }
}

/**
 * A `<video>` in the viewer: it plays natively while the viewer plays and is
 * seeked by `currentTime` otherwise. It stays muted; the viewer plays every
 * sound itself, placed as the mix places it. Hidden outside its clip, as in
 * capture, except past the source's end before its duration is known.
 */
class LiveVideo {
  // Playback drifts from the viewer's clock by a few frames; correcting each
  // frame would stutter, so only a larger gap is corrected.
  private static readonly DRIFT = 0.25;

  constructor(
    private readonly element: HTMLVideoElement,
    private readonly rule: CSSStyleRule,
    private readonly tag: MediaTag,
    private readonly fps: number,
  ) {}

  seek(t: number): void {
    const video = this.element;
    const start = firstFrameAtOrAfter(this.tag.start, this.fps) / this.fps;
    const s = this.tag.offset + (t - start);
    const showing = t >= start && !(s >= video.duration);
    if (showing) this.rule.style.removeProperty("visibility");
    else this.rule.style.setProperty("visibility", "hidden", "important");
    if (!showing) return this.stop();
    if (!playing) {
      this.stop();
      if (Math.abs(video.currentTime - s) > 1e-3) video.currentTime = s;
    } else if (video.paused) {
      video.currentTime = s;
      // Rejected when the browser blocks playback; the frame still follows seeks.
      video.play().catch(() => {});
    } else if (Math.abs(video.currentTime - s) > LiveVideo.DRIFT) {
      video.currentTime = s;
    }
  }

  stop(): void {
    if (!this.element.paused) this.element.pause();
  }
}

/**
 * Viewer markup: `<video>` plays only under `LiveVideo`'s control and makes
 * no sound; `<audio>` never plays in the page, so it loads nothing.
 */
function liveMedia(root: ShadowRoot): void {
  for (const element of root.querySelectorAll<HTMLMediaElement>("video, audio")) {
    element.removeAttribute("autoplay");
    element.muted = true;
    if (element instanceof HTMLAudioElement) element.preload = "none";
  }
}

/** Viewer: whether `<video>` elements play natively between seeks. */
export function setPlaying(value: boolean): void {
  playing = value;
  // A video in a module no seek reaches any more would play on.
  if (!playing) for (const video of liveVideos) video.stop();
}

/** Switches every module's `<video>` elements to extracted frames for capture. */
export function useFrames(sources: FrameSources): void {
  frameSources = sources;
}

function numberAttribute(element: Element, name: string, fallback: number): number {
  const raw = element.getAttribute(name);
  if (raw === null || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new MediaMarkupError(
      `<${element.localName} ${name}="${raw}">: ${name} must be a number ≥ 0`,
      "give data-start, data-offset and data-volume as plain numbers ≥ 0",
    );
  }
  return value;
}
