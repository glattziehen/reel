// Sound in the viewer, placed as the render's mix places it: the same
// `audioTracks` over the page's clips and media. The page's own <audio>
// never plays and its <video> plays at volume 0; each track plays here, from
// an element of the viewer's own, kept in step with the transport.
import { audioTracks, type AudioTrack } from "../media/clips.ts";
import type { ReelPage } from "../runtime/index.ts";
import { nativeRate } from "../runtime/frames.ts";

// The element's clock and the transport's drift apart slowly; a jump this
// large is a scrub or a stall, which a seek corrects.
const DRIFT = 0.08;

type Playing = { track: AudioTrack; element: HTMLAudioElement };

export class Soundtrack {
  private playing: Playing[] = [];
  private muted = false;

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
      element.volume = Math.min(1, track.volume);
      element.playbackRate = nativeRate(track.speed);
      return { track, element };
    });
    this.container.replaceChildren(...this.playing.map((one) => one.element));
  }

  mute(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
  }

  /** Plays every track that sounds at second `t` from the matching point, and stops the rest. */
  sync(t: number, playing: boolean): void {
    for (const { track, element } of this.playing) {
      const local = t - track.start;
      if (!playing || this.muted || local < 0 || local >= track.duration) {
        if (!element.paused) element.pause();
        continue;
      }
      const want = track.from + local * track.speed;
      if (want >= element.duration) {
        if (!element.paused) element.pause();
      } else if (element.paused) {
        element.currentTime = want;
        // Rejected until the user has interacted with the page; the next sync retries.
        element.play().catch(() => {});
      } else if (Math.abs(element.currentTime - want) > DRIFT * track.speed) {
        element.currentTime = want;
      }
    }
  }

  stop(): void {
    for (const { element } of this.playing) if (!element.paused) element.pause();
  }
}
