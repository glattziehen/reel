// What the page does differently when `reel preview`'s viewer runs it in the
// user's browser instead of capture's: the clock capture fixes, the network
// capture's proxy blocks, `<video>` playing natively between seeks, and hot
// updates from the bundler.
import { clipWindows, nativeRate, sourceTime, type Trim, type Window } from "./frames.ts";
import { reelSheets } from "./images.ts";
import type { ClipInfo, PageFinding } from "./index.ts";
import { readMedia, type MediaInfo } from "./media.ts";

/** The part of Vite's `import.meta.hot` the runtime uses. */
export type HotContext = {
  on(
    event: string,
    listener: (payload: { updates?: { type: string; path: string }[] }) => void,
  ): void;
};

declare global {
  interface Window {
    /** Live: URLs the page's content security policy blocked, for the viewer's findings. */
    __reelBlocked?: string[];
    /** Set by React Refresh's runtime, which the live entry loads first. */
    __registerBeforePerformReactRefresh?: (hook: () => void) => void;
  }
}

/**
 * Capture fixes `Date` at 0 (Playwright's clock) and lets timers run, which
 * React and the bundler's client need; the live page does the same, so a
 * component that reads the clock shows in the viewer what the render shows.
 * Lint reports it either way. Blocked requests are kept for the viewer,
 * which attaches its listeners only once the page has booted.
 */
export function goLive(): void {
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(0);
      else super(...(args as [number]));
    }
    static override now(): number {
      return 0;
    }
  }
  window.Date = FixedDate as DateConstructor;
  const blocked: string[] = (window.__reelBlocked = []);
  document.addEventListener("securitypolicyviolation", (event) => blocked.push(event.blockedURI));
}

/**
 * Calls `changed` once after each hot update has been applied: for a
 * stylesheet, once the bundler has swapped it; for a module, once React
 * Refresh has re-rendered with it, which it does synchronously, 16 ms after
 * the last module arrived (the bundler's own "after" comes before that).
 * `beforeRefresh` runs first, so a video that failed to render can be told
 * it may have recovered. (A page whose video never booted gets no updates:
 * the viewer loads it again on the next save.)
 */
export function followUpdates(
  hot: HotContext,
  beforeRefresh: () => void,
  changed: () => Promise<void>,
): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A macrotask: it runs after the refresh's synchronous render, which
  // follows the hook in the same task.
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void changed(), 0);
  };
  // A module other than a stylesheet (which updates itself, even imported
  // from JavaScript) is re-rendered by React Refresh; should no refresh
  // come (a module of the author's that accepts itself), the fallback runs.
  let fallback: ReturnType<typeof setTimeout> | undefined;
  hot.on("vite:afterUpdate", (payload) => {
    const refreshes = (payload.updates ?? []).some(
      (update) => update.type === "js-update" && !STYLESHEET.test(update.path),
    );
    if (!refreshes) return later();
    clearTimeout(fallback);
    fallback = setTimeout(later, 100);
  });
  window.__registerBeforePerformReactRefresh?.(() => {
    clearTimeout(fallback);
    beforeRefresh();
    later();
  });
}

const STYLESHEET = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:\?|$)/;

/**
 * The live page's media: what the viewer's soundtrack needs to know of every
 * `<video>` and `<audio>`, and each `<video>` played natively by the
 * transport (see `MediaHold`, which keeps them silent). Read again after
 * every hot update.
 */
export class LiveMedia {
  info: MediaInfo[] = [];
  private videos: LiveVideo[] = [];
  private playing = false;
  private speed = 1;
  private readonly sheet = new CSSStyleSheet();

  constructor(private readonly container: HTMLElement) {
    reelSheets.add(this.sheet);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.sheet];
  }

  /**
   * Reads the media of the tree as it is now; returns findings for files
   * reel cannot reach, which play silently here. Throws `TimelineError` for
   * markup reel cannot place.
   */
  read(clips: Map<Element, ClipInfo>, frames: number, fps: number): PageFinding[] {
    const { info, videos, findings } = readMedia(
      this.container.querySelectorAll<HTMLMediaElement>("video, audio"),
      clips,
      { frames, fps },
    );
    for (const video of this.videos) video.stop();
    while (this.sheet.cssRules.length > 0) this.sheet.deleteRule(0);
    const all = [...clips.values()];
    const windows = clipWindows(all, frames);
    const starts = new Map(all.map((clip) => [clip.id, clip.start]));
    this.info = info;
    this.videos = videos.map(({ element, info }, i) => {
      const id = String(i + 1);
      element.setAttribute("data-reel-live", id);
      const index = this.sheet.insertRule(`video[data-reel-live="${id}"] {}`);
      return new LiveVideo(
        element,
        this.sheet.cssRules[index] as CSSStyleRule,
        info.clip === null ? 0 : starts.get(info.clip)!,
        info.clip === null ? { first: 0, end: frames } : windows.get(info.clip)!,
        info,
        fps,
        this.speed,
      );
    });
    return findings;
  }

  seek(frame: number): void {
    for (const video of this.videos) video.seek(frame, this.playing);
  }

  setPlaying(playing: boolean, speed: number): void {
    this.playing = playing;
    this.speed = speed;
    for (const video of this.videos) video.setSpeed(speed);
    // Seeks only reach a video while its clip shows; one hidden since plays on otherwise.
    if (!playing) for (const video of this.videos) video.stop();
  }
}

/** One `<video>`, playing natively while the transport plays and set by `currentTime` otherwise. */
class LiveVideo {
  // Playback drifts from the transport's clock by a few frames; correcting
  // every frame would stutter, so only a larger gap is corrected.
  private static readonly DRIFT = 0.25;
  /** The source time the picture holds at since the last seek; `undefined` when it does not hold. */
  private heldAt: number | undefined;

  constructor(
    private readonly element: HTMLVideoElement,
    private readonly rule: CSSStyleRule,
    private readonly start: number,
    private readonly window: Window,
    private readonly trim: Trim,
    private readonly fps: number,
    /** The preview's: the video plays this many times as fast. */
    private speed: number,
  ) {
    element.playbackRate = nativeRate(trim.speed * speed);
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.element.playbackRate = nativeRate(this.trim.speed * speed);
  }

  seek(frame: number, playing: boolean): void {
    const video = this.element;
    const wasHeldAt = this.heldAt;
    this.heldAt = undefined;
    const s = sourceTime(frame, this.start, this.window, this.trim, this.fps);
    // Before its metadata has loaded, `duration` is NaN and the video shows.
    const ended = s !== undefined && (s >= video.duration || s === this.trim.end);
    const held = ended && this.trim.hold;
    const showing = s !== undefined && (!ended || held);
    if (showing) this.rule.style.removeProperty("visibility");
    else this.rule.style.setProperty("visibility", "hidden", "important");
    if (!showing) {
      this.stop();
    } else if (held) {
      this.stop();
      // Just short of the duration: at it, a browser may show no frame.
      // Before metadata the duration is NaN: hold at the fragment's end until it is known.
      const at = Number.isFinite(video.duration) ? Math.min(s, video.duration - 0.001) : s;
      // Sought exactly once on entering the hold: the frame before it may lie
      // within any tolerance, and the hold must show the frame at its time.
      if (wasHeldAt !== at) video.currentTime = at;
      this.heldAt = at;
    } else if (!playing) {
      this.stop();
      if (Math.abs(video.currentTime - s) > 1e-3) video.currentTime = s;
    } else if (video.paused) {
      video.currentTime = s;
      // Rejected when the browser blocks playback; the picture still follows seeks.
      video.play().catch(() => {});
    } else if (Math.abs(video.currentTime - s) > LiveVideo.DRIFT * this.trim.speed * this.speed) {
      video.currentTime = s;
    }
  }

  stop(): void {
    if (!this.element.paused) this.element.pause();
  }
}
