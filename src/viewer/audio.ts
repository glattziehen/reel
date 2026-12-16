// Sound in the viewer, placed as the render's mix places it: the same
// `audioTracks` over the page's clips and media. The page's own <audio>
// never plays and its <video> plays at volume 0; each track plays here, from
// an element of the viewer's own, kept in step with the transport.
import { audioTracks, gainAt, sourceAt, type AudioTrack } from "../media/clips.ts";
import type { ReelPage } from "../runtime/index.ts";
import { nativeRate } from "../runtime/frames.ts";

// Leave small offsets alone so clock jitter cannot change the picture speed.
const DRIFT = 0.06;
const SECONDARY_DRIFT = 0.2;
const PERSISTENCE = 0.5;

type Playing = {
  track: AudioTrack;
  element: HTMLAudioElement;
  offset: number | undefined;
  waitingSince: number | undefined;
  drift: { since: number; direction: number; clock: Playing } | undefined;
};

export class Soundtrack {
  private playing: Playing[] = [];
  private muted = false;
  private clock: Playing | undefined;

  /** `container` holds the elements, hidden, so they can be inspected. `failed` hears of a track that does not load. */
  constructor(
    private readonly container: HTMLElement,
    private readonly failed: (track: AudioTrack) => void,
  ) {}

  /** Places the tracks of the page as it is now; elements for unchanged files are kept. */
  set(page: ReelPage): void {
    const tracks = audioTracks(page, { first: 0, end: page.frames });
    // One element per track: two tracks may play the same file at once.
    const spare = Map.groupBy(this.playing, (one) => one.track.src);
    this.stop();
    this.playing = tracks.map((track) => {
      let element = spare.get(track.src)?.pop()?.element;
      if (element === undefined) {
        // `src` is the URL path the page loads, without its leading `/`.
        element = new Audio(`/${track.src}`);
        element.preload = "auto";
        const failed = element;
        failed.addEventListener("error", () => {
          const playing = this.playing.find((one) => one.element === failed);
          if (playing !== undefined) this.failed(playing.track);
        });
      }
      // Only a whole file may wrap itself: the element would wrap a fragment to the file's start.
      // A fragment that runs to the file's end stops there, and sync restarts it at its start.
      element.loop = track.loop?.start === 0 && track.loop.end === undefined;
      element.playbackRate = nativeRate(track.speed);
      return { track, element, offset: undefined, waitingSince: undefined, drift: undefined };
    });
    this.container.replaceChildren(...this.playing.map((one) => one.element));
  }

  mute(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
  }

  /** Sync the mix and return the clock track’s sustained lag in seconds. */
  sync(t: number, playing: boolean): number {
    let ready: Playing | undefined;
    for (const one of this.playing) {
      const { track, element } = one;
      one.offset = undefined;
      const local = t - track.start;
      if (!playing || this.muted || local < 0 || local >= track.duration) {
        if (!element.paused) element.pause();
        continue;
      }
      const volume = Math.min(1, gainAt(track, local));
      if (element.volume !== volume) element.volume = volume;
      const want = sourceAt(track, local, element.duration);
      if (want === undefined || want >= element.duration) {
        if (!element.paused) element.pause();
      } else if (element.paused) {
        one.drift = undefined;
        one.waitingSince = undefined;
        if (element.currentTime !== want) element.currentTime = want;
        // Rejected until the user has interacted with the page; the next sync retries.
        element.play().catch(() => {});
      } else if (track.loop?.end !== undefined && element.currentTime >= track.loop.end) {
        // The browser does not know where a fragment ends.
        one.drift = undefined;
        one.waitingSince = undefined;
        element.currentTime = want;
      } else if (element.seeking || element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
        one.drift = undefined;
        if (!element.seeking) one.waitingSince ??= t;
      } else {
        const offset = (want - element.currentTime) / track.speed;
        // Catch up once after a long interruption. A constant output delay
        // alone must never trigger repeated seeks on the clock track.
        const waited = t - (one.waitingSince ?? t);
        one.waitingSince = undefined;
        if (waited > 1 && offset > 1) {
          element.currentTime = want;
          continue;
        }
        one.offset = offset;
        ready ??= one;
      }
    }

    // Keep the clock until it stops or stalls. A newly started effect may
    // precede the music in document order and still be buffering.
    if (this.clock?.offset === undefined) this.clock = ready;
    const clock = this.clock;
    if (clock?.offset === undefined) return 0;
    let lag = 0;
    for (const one of this.playing) {
      if (one.offset === undefined) continue;
      const first = one === clock;
      const error = first ? one.offset : one.offset - clock.offset;
      if (Math.abs(error) <= (first ? DRIFT : SECONDARY_DRIFT)) {
        one.drift = undefined;
      } else if (one.drift?.clock !== clock || one.drift.direction !== Math.sign(error)) {
        one.drift = { since: t, direction: Math.sign(error), clock };
      } else if (t - one.drift.since >= PERSISTENCE) {
        if (first) lag = error;
        else {
          one.drift = undefined;
          const { track, element } = one;
          const target = sourceAt(
            track,
            Math.max(0, t - track.start - clock.offset),
            element.duration,
          );
          if (target !== undefined && target < element.duration) element.currentTime = target;
        }
      }
    }
    return lag;
  }

  stop(): void {
    this.clock = undefined;
    for (const { element } of this.playing) if (!element.paused) element.pause();
  }
}
