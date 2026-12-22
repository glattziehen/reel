// In-page media for capture: every <video> and <audio> of the tree, found at
// boot; <video> elements showing extracted frames by frame; and the video's
// images (src/runtime/images.ts).
import {
  clipWindows,
  parseTrim,
  sampleAt,
  sampleIndex,
  sourceFrameAt,
  sourceTime,
  type Samples,
  type Trim,
  type Window,
} from "./frames.ts";
import {
  BLOCKED_FIX,
  blockedMessage,
  elementOrigin,
  load,
  PageImages,
  pathOf,
  reelSheets,
  type Loading,
} from "./images.ts";
import type { ClipInfo, PageFinding } from "./index.ts";
import { TimelineError } from "../lib/timeline.ts";
import { magnification } from "./magnification.ts";

/** A `<video>` or `<audio>` in the tree at boot. */
export type MediaInfo = {
  /** `ClipInfo.id` of the enclosing clip; `null` outside every clip. */
  clip: string | null;
  kind: "video" | "audio";
  /** URL path of the file without its leading `/`; the CLI finds the project file it names. */
  src: string;
  /** Seconds into the file, from the `#t=` fragment. */
  offset: number;
  end?: number;
  /** `data-speed`, `fit` resolved: source seconds per second of video, default 1. */
  speed: number;
  /** `data-hold` on a `<video>`: the picture stays on its end until the clip ends. Always false for `<audio>`. */
  hold: boolean;
  /** `data-volume`: linear gain over the frames of its clip; one point for a constant gain, default 1. */
  volume: VolumePoint[];
  /** `data-loudness`: the integrated loudness in LUFS the track is levelled to before `volume` scales it. */
  loudness?: number;
  /** `loop` on an `<audio>`: its fragment, or the file from the fragment's start, repeats until its clip ends. */
  loop: boolean;
  /** In the mix: every `<audio>`, and a `<video>` without `muted`. */
  audio: boolean;
  /** The JSX line that drew it, `src/scenes/intro.tsx:9`, for findings. */
  source?: string;
};

/** A point of a `data-volume` envelope: the gain at a frame counted from the clip's first frame. */
export type VolumePoint = { frame: number; gain: number };

/** Frames the CLI extracted from one source file; see `src/media/video.ts`. */
export type FrameSource = {
  /** URL path of the directory holding `<index>.jpg`, with a trailing slash. */
  dir: string;
  /**
   * Directory of the same frames sharpened and at twice the size, for a
   * render that halves its captures; see `FOR_HALVING` in `src/media/video.ts`.
   */
  sharpened?: string;
  /** Each frame's time in seconds from the source's start, ascending. */
  pts: number[];
  /** When the last frame stops showing. */
  end: number;
  /** Display size of a frame, for the box before and after the clip shows. */
  width: number;
  height: number;
};

/** Frame sources by `MediaInfo.src`; `null` for a file the CLI could not read. */
export type FrameSources = Record<string, FrameSource | null>;

/**
 * Keeps the page from loading `<video>` and `<audio>` files, which capture
 * never plays, from before the video's first render: an element gets
 * `preload="none"` in the observer's callback, a microtask, before the
 * browser's load algorithm runs in a later task, so not even metadata is
 * fetched. `src` stays for selectors that match it; `autoplay` would
 * override `preload`, so it goes (lint flags it anyway). Remembers every
 * element it held, so elements added after boot can be reported.
 *
 * `live` (the viewer's page) opts `<video>` out: it loads and plays
 * natively under `LiveMedia`, at volume 0, since the viewer plays every
 * sound itself (`muted` is left alone: it decides what the mix holds).
 * Nothing is remembered: late media are capture's concern.
 */
export class MediaHold {
  readonly added: HTMLMediaElement[] = [];
  private readonly observer: MutationObserver;

  constructor(
    container: HTMLElement,
    private readonly live = false,
  ) {
    this.observer = new MutationObserver((records) => this.hold(records));
    this.observer.observe(container, { subtree: true, childList: true });
  }

  /** Holds what was added since the observer last ran; returns every element added so far. */
  flush(): HTMLMediaElement[] {
    this.hold(this.observer.takeRecords());
    return this.added.splice(0);
  }

  private hold(records: MutationRecord[]): void {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        const media = [...node.querySelectorAll<HTMLMediaElement>("video, audio")];
        if (node.matches("video, audio")) media.push(node as HTMLMediaElement);
        for (const element of media) {
          element.removeAttribute("autoplay");
          if (this.live && element instanceof HTMLVideoElement) {
            element.preload = "auto";
            element.volume = 0;
          } else {
            element.preload = "none";
          }
        }
        if (!this.live) this.added.push(...media);
      }
    }
  }
}

/** The media of the mounted video. */
export class PageMedia {
  readonly info: MediaInfo[] = [];
  /** Every medium found at boot, with what the mix and the swap read from it then. */
  private readonly known = new Map<HTMLMediaElement, string>();
  private readonly changed = new WeakSet<Element>();
  private readonly videos: { element: HTMLVideoElement; info: MediaInfo }[] = [];
  private readonly windows: Map<string, Window>;
  private readonly starts: Map<string, number>;
  private readonly images: PageImages;
  private swaps: VideoSwap[] | undefined;
  private sources: FrameSources | undefined;
  private captures: Samples[] = [];
  /** Findings made while seeking, returned by the next settle. */
  private readonly findings: PageFinding[] = [];

  /**
   * Reads every `<video>` and `<audio>` in `container`, which `hold` has
   * held since before the first render; it goes on to report elements
   * added later. Throws `TimelineError` for one reel cannot place.
   */
  constructor(
    container: HTMLElement,
    private readonly hold: MediaHold,
    clips: Map<Element, ClipInfo>,
    frames: number,
    private readonly fps: number,
    root: string,
  ) {
    const all = [...clips.values()];
    this.windows = clipWindows(all, frames);
    this.starts = new Map(all.map((clip) => [clip.id, clip.start]));
    // What the boot's own renders added is read below.
    hold.flush();
    const elements = [...container.querySelectorAll<HTMLMediaElement>("video, audio")];
    for (const element of elements) this.known.set(element, placementOf(element));
    const read = readMedia(elements, clips, { frames, fps });
    this.info.push(...read.info);
    this.videos.push(...read.videos);
    this.findings.push(...read.findings);
    this.images = new PageImages(container, root);
  }

  /**
   * Switches every `<video>` to extracted frames, from the next seek on.
   * `captures` are the frames the command captures, whose source frames
   * were extracted; only those are loaded ahead.
   */
  useFrames(sources: FrameSources, captures: Samples[]): void {
    this.sources = sources;
    this.captures = captures;
  }

  /** Shows the source frame of each `<video>` for video frame `frame`, once `useFrames` was called. */
  async seek(frame: number): Promise<void> {
    if (this.sources === undefined || this.videos.length === 0) return;
    this.swaps ??= this.startSwaps(this.sources);
    await Promise.all(this.swaps.map((swap) => swap.show(frame)));
    // Style reads after every write, so the page computes styles once.
    for (const swap of this.swaps) swap.check();
    const weights = this.swaps.map((swap) => swap.sharpness());
    await Promise.all(this.swaps.map((swap, i) => swap.blend(weights[i]!)));
  }

  private startSwaps(sources: FrameSources): VideoSwap[] {
    const sheet = new CSSStyleSheet();
    reelSheets.add(sheet);
    const swaps = this.videos.map(({ element, info }, i) => {
      const id = String(i + 1);
      element.setAttribute("data-reel-video", id);
      const index = sheet.insertRule(`video[data-reel-video="${id}"] {}`, sheet.cssRules.length);
      const placement: Placement = {
        start: info.clip === null ? 0 : this.starts.get(info.clip)!,
        window: info.clip === null ? { first: 0, end: Infinity } : this.windows.get(info.clip)!,
        trim: info,
      };
      return new VideoSwap(
        element,
        sheet.cssRules[index] as CSSStyleRule,
        info,
        placement,
        sources[info.src] ?? null,
        this.fps,
        (frame) => this.captures.find((span) => frame >= span.first && frame < span.end),
        (finding) => this.findings.push(finding),
      );
    });
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return swaps;
  }

  /** Waits until the frame's images can be painted; returns findings not reported before. */
  async settle(): Promise<PageFinding[]> {
    this.findLate();
    const images = await this.images.settle();
    return [...this.findings.splice(0), ...images];
  }

  /**
   * A `<video>` or `<audio>` that was not in the tree at boot, or whose
   * `src` changed since, was neither extracted nor mixed as it is now:
   * rendered only on some frames, remounted, or given another file.
   */
  private findLate(): void {
    for (const element of this.hold.flush()) {
      // A keyed element React moved, or one already reported.
      if (this.known.has(element) || !element.isConnected) continue;
      this.known.set(element, placementOf(element));
      this.late(element, "appeared after the video mounted, so it is neither shown nor heard");
    }
    // A few media per video: comparing each costs microseconds per frame.
    for (const [element, placement] of this.known) {
      if (this.changed.has(element)) continue;
      if (!element.isConnected) {
        this.changed.add(element);
        this.late(element, "left the tree after the video mounted, but plays on as placed at boot");
      } else if (placementOf(element) !== placement) {
        this.changed.add(element);
        this.late(
          element,
          `changed its src, muted, data-volume, data-loudness, data-speed, loop or (on a <video>) data-hold after the video mounted, but plays on as at boot, with ${placement}`,
        );
      }
    }
  }

  private late(element: Element, what: string): void {
    const tag = element.localName;
    const src = element.getAttribute("src");
    this.findings.push({
      code: "media_added_late",
      severity: "error",
      ...elementOrigin(element),
      message: `<${tag}${src === null ? "" : ` src="${src}"`}> ${what}: reel reads media once, at boot`,
      fix: `render each <${tag}> on every frame with fixed src, muted, data-volume, data-loudness, data-speed${tag === "video" ? " and data-hold" : " and loop"}, and place it in time with a <Clip start={…} frames={…}> around it; for another file or level, use another <${tag}> in its own clip`,
    });
  }
}

/**
 * The tree's `<video>` and `<audio>` `elements` as the mix and the swap see
 * them, and findings for files reel cannot reach. Throws `TimelineError`
 * for markup reel cannot use.
 */
export function readMedia(
  elements: Iterable<HTMLMediaElement>,
  clips: Map<Element, ClipInfo>,
  video: { frames: number; fps: number },
): {
  info: MediaInfo[];
  videos: { element: HTMLVideoElement; info: MediaInfo }[];
  findings: PageFinding[];
} {
  const read: ReturnType<typeof readMedia> = { info: [], videos: [], findings: [] };
  for (const element of elements) {
    const info = describe(element, clips, video);
    if (info === undefined) continue;
    if ("code" in info) {
      read.findings.push(info);
      continue;
    }
    read.info.push(info);
    if (element instanceof HTMLVideoElement) read.videos.push({ element, info });
  }
  return read;
}

/**
 * The `MediaInfo` of an element; `undefined` for one with nothing to load;
 * a finding for a file reel cannot reach. Throws `TimelineError` for markup
 * reel cannot use.
 */
function describe(
  element: HTMLMediaElement,
  clips: Map<Element, ClipInfo>,
  video: { frames: number; fps: number },
): MediaInfo | PageFinding | undefined {
  const tag = element.localName as "video" | "audio";
  const origin = elementOrigin(element);
  const at = origin.file === undefined ? undefined : `${origin.file}:${origin.line}`;
  const raw = element.getAttribute("src");
  // The viewer plays <video> natively and capture shows it once; looping footage would differ.
  if (tag === "video" && element.loop) {
    throw new TimelineError(
      `<video loop>: reel loops sound, not footage`,
      "remove loop; to repeat footage, place it in several clips of a <Montage>",
      at,
    );
  }
  if (raw === null || raw === "") {
    if (element.querySelector("source") === null) return undefined;
    throw new TimelineError(
      `<${tag}> has <source> children but no src; reel reads only src`,
      `put the file in the <${tag}>'s src and remove its <source> children`,
      at,
    );
  }
  const url = URL.parse(raw, document.baseURI);
  if (url === null) return undefined;
  const src = pathOf(url.href);
  if (src === undefined) {
    // Held, the element never asks for it, so the network layer cannot see it.
    if (/^https?:$/.test(url.protocol)) {
      return {
        code: "network_request_blocked",
        severity: "error",
        ...origin,
        message: blockedMessage(url.href),
        fix: BLOCKED_FIX,
      };
    }
    // FFmpeg extracts frames and mixes sound from a file, not from the page's memory.
    return {
      code: "media_unreadable",
      severity: "error",
      ...origin,
      message: `<${tag}> has a ${url.protocol} URL as its src, from which reel can neither extract frames nor mix sound`,
      fix: `import the file without ?inline (import clip from "./clip.mp4"), or put it in public/ and use its path`,
    };
  }
  const trim = parseTrim(url.hash);
  if (trim === undefined) {
    throw new TimelineError(
      `<${tag} src="${raw}">: ${url.hash} is not a time range reel can read`,
      "trim with a media fragment of seconds: #t=4 starts 4 s into the file, #t=4,9 also stops at 9 s",
      at,
    );
  }
  const volumeText = element.getAttribute("data-volume");
  const volume = parseVolume(volumeText);
  if (volume === undefined) {
    throw new TimelineError(
      `<${tag} data-volume="${volumeText}">: the volume must be a gain from 0 to ${MAX_GAIN}, or frame:gain points with rising whole frames`,
      'give a linear gain, data-volume="0.8" (1 is the file\'s own level), or points from the clip\'s first frame, linear between them: data-volume="0:0 15:1" fades in over 15 frames',
      at,
    );
  }
  const loudnessText = element.getAttribute("data-loudness");
  const loudness = parseLoudness(loudnessText);
  if (loudness === null) {
    throw new TimelineError(
      `<${tag} data-loudness="${loudnessText}">: the loudness must be a number of LUFS above ${MIN_LOUDNESS} and at most 0`,
      'give the integrated loudness the sound should have in the mix, data-loudness="-16" for a voice, or remove it to keep the file\'s own level',
      at,
    );
  }
  const clipElement = element.closest("[data-reel-clip]");
  const clip = clipElement === null ? undefined : clips.get(clipElement);
  const speed = speedOf(element, trim, clip?.frames ?? video.frames, video.fps, at);
  return {
    clip: clip?.id ?? null,
    kind: tag,
    src,
    ...trim,
    speed,
    // On an <audio> it means nothing: a sound may always end before its clip.
    hold: tag === "video" && element.hasAttribute("data-hold"),
    volume,
    ...(loudness === undefined ? {} : { loudness }),
    loop: tag === "audio" && element.loop,
    // React sets `muted` as a property, never as an attribute.
    audio: tag === "audio" || !element.muted,
    ...(at === undefined ? {} : { source: at }),
  };
}

/** The largest gain, +60 dB: far above any real level, low enough that a line between points stays finite. */
const MAX_GAIN = 1000;

/**
 * `data-volume`: a linear gain (`0.8`), or `frame:gain` points separated by
 * spaces or commas (`0:0 15:1`), whole frames ≥ 0 rising; default 1.
 * `undefined` for a value reel cannot use.
 */
function parseVolume(text: string | null): VolumePoint[] | undefined {
  const trimmed = text?.trim() ?? "";
  if (trimmed === "") return [{ frame: 0, gain: 1 }];
  const gainOf = (value: string) => {
    const gain = Number(value);
    return gain >= 0 && gain <= MAX_GAIN ? gain : undefined;
  };
  if (!trimmed.includes(":")) {
    const gain = gainOf(trimmed);
    return gain === undefined ? undefined : [{ frame: 0, gain }];
  }
  const points: VolumePoint[] = [];
  for (const item of trimmed.split(/[\s,]+/)) {
    const match = /^(\d+):(.+)$/.exec(item);
    const gain = match === null ? undefined : gainOf(match[2]!);
    if (gain === undefined) return undefined;
    const frame = Number(match![1]);
    if (!Number.isSafeInteger(frame)) return undefined;
    if (points.length > 0 && frame <= points.at(-1)!.frame) return undefined;
    points.push({ frame, gain });
  }
  return points;
}

/** BS.1770's absolute gate: nothing quieter has a loudness. */
const MIN_LOUDNESS = -70;

/**
 * `data-loudness`: LUFS above MIN_LOUDNESS, at most 0; `undefined` when
 * absent, `null` for a value reel cannot use.
 */
function parseLoudness(text: string | null): number | undefined | null {
  const trimmed = text?.trim() ?? "";
  if (trimmed === "") return undefined;
  const value = Number(trimmed);
  return value > MIN_LOUDNESS && value <= 0 ? value : null;
}

/** Rates reel plays: a thousandth to a thousand times the file's own. */
const MIN_SPEED = 0.001;
const MAX_SPEED = 1000;

/**
 * `data-speed`: a rate from `MIN_SPEED` to `MAX_SPEED`, default 1, or `fit`, which plays the fragment
 * `#t=a,b` over exactly the `frames` of its clip. Throws `TimelineError`
 * for a value reel cannot use.
 */
function speedOf(
  element: HTMLMediaElement,
  trim: { offset: number; end?: number },
  frames: number,
  fps: number,
  at: string | undefined,
): number {
  const tag = element.localName;
  const text = element.getAttribute("data-speed")?.trim();
  if (text === undefined || text === "") return 1;
  if (text === "fit") {
    if (trim.end === undefined) {
      throw new TimelineError(
        `<${tag} data-speed="fit">: fit needs the stretch of the file to fit, but the src's #t= fragment has no end`,
        'give the stretch as #t=<start>,<end> in seconds, e.g. #t=0,6.2, or a rate such as data-speed="1.5"',
        at,
      );
    }
    const fitted = ((trim.end - trim.offset) * fps) / frames;
    if (fitted >= MIN_SPEED && fitted <= MAX_SPEED) return fitted;
    throw new TimelineError(
      `<${tag} data-speed="fit">: #t=${trim.offset},${trim.end} over ${frames} frames is no rate reel can play`,
      "give the stretch as #t=<start>,<end> in seconds of the file, e.g. #t=0,6.2",
      at,
    );
  }
  const speed = Number(text);
  // Beyond these a clip's stretch of file overflows any duration FFmpeg reads.
  if (!(speed >= MIN_SPEED && speed <= MAX_SPEED)) {
    throw new TimelineError(
      `<${tag} data-speed="${text}">: the speed must be a number from ${MIN_SPEED} to ${MAX_SPEED}, or fit`,
      'give data-speed as a rate, e.g. data-speed="2" plays twice as fast, or data-speed="fit" to play #t=a,b over the clip',
      at,
    );
  }
  return speed;
}

/** Where a `<video>` plays: its clip's first frame and window, and its fragment. */
type Placement = { start: number; window: Window; trim: Trim };

/** What reel reads from a medium at boot; a change after it is not followed. */
function placementOf(element: HTMLMediaElement): string {
  const speed = element.getAttribute("data-speed");
  const loudness = element.getAttribute("data-loudness");
  return `src="${element.getAttribute("src") ?? ""}"${element.muted ? " muted" : ""} data-volume="${element.getAttribute("data-volume") ?? "1"}"${loudness === null ? "" : ` data-loudness="${loudness}"`}${speed === null ? "" : ` data-speed="${speed}"`}${element.loop ? " loop" : ""}${element instanceof HTMLVideoElement && element.hasAttribute("data-hold") ? " data-hold" : ""}`;
}

/** One decoded placeholder per size, shared by every video of that size. */
const placeholders = new Map<string, Loading>();

function placeholderImage(url: string): Loading {
  let loading = placeholders.get(url);
  if (loading === undefined) {
    loading = load(url);
    placeholders.set(url, loading);
  }
  return loading;
}

/** Shows one `<video>`'s source frame for each video frame through a rule in an adopted sheet. */
class VideoSwap {
  private shown: number | undefined;
  /** The image the rule points at, kept referenced so it stays decoded. */
  private current: Loading | undefined;
  /** The following frame, loading while the current one is captured. */
  private next: Loading | undefined;
  /** The unsharpened frame an enlarged picture blends in, kept decoded as `current` is. */
  private plain: Loading | undefined;
  /** The content `blend` set last; `undefined` once `show` replaced it. */
  private blended: string | undefined;
  private readonly placeholder: string | undefined;
  /** What `check` still has to confirm once: hidden without a frame, painted with one. */
  private unchecked = { hidden: true, shown: true };

  constructor(
    private readonly element: HTMLVideoElement,
    private readonly rule: CSSStyleRule,
    private readonly info: MediaInfo,
    private readonly placement: Placement,
    private readonly source: FrameSource | null,
    private readonly fps: number,
    /** The captures that hold `frame`, if any. */
    private readonly captured: (frame: number) => Samples | undefined,
    private readonly report: (finding: PageFinding) => void,
  ) {
    // A transparent image of the frame's size keeps the element's intrinsic
    // size while it shows nothing, so layout does not jump when it starts.
    this.placeholder =
      source === null
        ? undefined
        : `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${source.width}" height="${source.height}"/>`)}`;
  }

  /** The source frame video frame `frame` shows; -1 when it shows none. */
  private indexAt(frame: number): number {
    const { start, window, trim } = this.placement;
    const s = sourceTime(frame, start, window, trim, this.fps);
    return s === undefined || this.source === null
      ? -1
      : sourceFrameAt(this.source.pts, this.source.end, s, trim.hold);
  }

  async show(frame: number): Promise<void> {
    const index = this.indexAt(frame);
    if (index === this.shown) return;
    this.shown = index;
    this.blended = undefined;
    const url = index < 0 ? this.placeholder : this.frameUrl(index);
    const style = this.rule.style;
    if (url === undefined) {
      this.current = undefined;
      style.removeProperty("content");
    } else {
      const loading =
        this.next?.url === url ? this.next : index < 0 ? placeholderImage(url) : load(url);
      this.current = loading;
      // Decoded before the rule points at it, so the next capture paints it.
      if (!(await loading.loaded) && index >= 0) {
        throw new Error(`cannot load the extracted frame ${url}`);
      }
      style.setProperty("content", this.image(url), "important");
    }
    // Showing no frame, the element paints nothing, its box included.
    if (index < 0) style.setProperty("visibility", "hidden", "important");
    else style.removeProperty("visibility");
    // Capture usually asks for the following samples next; a slower source holds a frame for several.
    const samples = this.captured(frame);
    let following = index;
    for (let ahead = 1; samples !== undefined && ahead <= 3 && following === index; ahead++) {
      // A frame that is not captured may not have been extracted.
      const next = sampleAt(samples, sampleIndex(samples, frame) + ahead);
      following = this.captured(next) === undefined ? -1 : this.indexAt(next);
    }
    this.next = following >= 0 && following !== index ? load(this.frameUrl(following)) : undefined;
  }

  /**
   * An author's `!important` in a cascade layer beats the swap's unlayered
   * one: `visibility` would show the video where it has no frame, `content`
   * would hide its frames. Each is checked once per element, the first time
   * it applies, so it costs a style read per video, not per frame.
   */
  check(): void {
    const showing = this.shown !== undefined && this.shown >= 0;
    const key = showing ? "shown" : "hidden";
    if (this.shown === undefined || !this.unchecked[key] || this.source === null) return;
    this.unchecked[key] = false;
    const style = getComputedStyle(this.element);
    const fine = showing
      ? style.content.includes(this.frameUrl(this.shown!))
      : style.visibility === "hidden";
    if (fine) return;
    this.report({
      code: "runtime_error",
      severity: "error",
      ...elementOrigin(this.element),
      message: showing
        ? `<video src="${this.info.src}">: its styles set content, which hides the frames reel shows in it`
        : `<video src="${this.info.src}">: its styles keep it visible where it has no frame to show, before its source starts or after it ends`,
      fix: showing
        ? "remove content: … !important from the rules that match the <video>, including those inside @layer"
        : "remove visibility: … !important from the rules that match the <video>, including those inside @layer",
    });
  }

  /**
   * How much of the sharpened frame the current one needs, from 0 to 1: all
   * of it up to the source's own size. Halving the capture blurs a picture
   * shown `m` times as large by `1 / m²` as much, so more would leave halos.
   */
  sharpness(): number {
    if (this.source?.sharpened === undefined || this.shown === undefined || this.shown < 0)
      return 1;
    const { width, height } = this.source;
    const shown = magnification(this.element, width, height);
    return shown > 1.0001 ? 1 / shown ** 2 : 1;
  }

  /** Shows the sharpened frame at `weight` over the plain one. */
  async blend(weight: number): Promise<void> {
    if (this.source?.sharpened === undefined || this.shown === undefined || this.shown < 0) return;
    const sharpened = this.image(this.frameUrl(this.shown));
    let content = sharpened;
    if (weight < 1) {
      const url = `${this.source.dir}${this.shown}.jpg`;
      if (this.plain?.url !== url) this.plain = load(url);
      if (!(await this.plain.loaded)) throw new Error(`cannot load the extracted frame ${url}`);
      content = `-webkit-cross-fade(url("${url}"), ${sharpened}, ${weight.toFixed(4)})`;
    }
    if (content === this.blended) return;
    this.blended = content;
    this.rule.style.setProperty("content", content, "important");
  }

  /** `url` as a CSS image of the source's size: a sharpened frame has two pixels for each of the source's. */
  private image(url: string): string {
    const sharpened = this.source?.sharpened;
    return sharpened !== undefined && url.startsWith(sharpened)
      ? `image-set(url("${url}") 2x)`
      : `url("${url}")`;
  }

  private frameUrl(index: number): string {
    return `${this.source!.sharpened ?? this.source!.dir}${index}.jpg`;
  }
}
