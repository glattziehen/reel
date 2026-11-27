// Sound in the viewer, placed as the render's mix places it: the same
// `audioTracks` over the page's mounts and media. The page's own <audio>
// never plays and its <video> stays muted; each track plays here, from an
// element of the viewer's own, kept in step with the transport.
import { audioTracks, type AudioTrack } from "../media/clips.ts";
import type { ReelPage } from "../runtime/index.ts";
import { moduleUrlPath } from "../runtime/protocol.ts";

// The element's clock and the transport's drift apart slowly; a jump this
// large is a scrub or a stall, which a seek corrects.
const DRIFT = 0.08;

type Playing = { track: AudioTrack; element: HTMLAudioElement };

export class Soundtrack {
  private playing: Playing[] = [];
  private muted = false;

  /** `container` holds the elements, hidden, so they can be inspected. */
  constructor(private readonly container: HTMLElement) {}

  /** Places the tracks of the page's current tree; elements for unchanged files are kept. */
  set(page: ReelPage): void {
    const tracks = audioTracks(page.media, page.modules, page.fps);
    const spare = new Map(this.playing.map((one) => [one.track.src, one.element]));
    this.stop();
    this.playing = tracks.map((track) => {
      let element = spare.get(track.src);
      spare.delete(track.src);
      if (element === undefined) {
        const dir = track.src.split("/").slice(0, -1).join("/");
        const name = encodeURIComponent(track.src.split("/").at(-1)!);
        element = new Audio(`${moduleUrlPath(dir)}${name}`);
        element.preload = "auto";
      }
      element.volume = Math.min(1, track.volume);
      return { track, element };
    });
    this.container.replaceChildren(...this.playing.map((one) => one.element));
  }

  mute(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
  }

  /** Plays every track that sounds at `t` from the matching point, and stops the rest. */
  sync(t: number, playing: boolean): void {
    for (const { track, element } of this.playing) {
      const local = t - track.at;
      if (!playing || this.muted || local < 0 || local >= track.duration) {
        if (!element.paused) element.pause();
        continue;
      }
      const want = track.from + local;
      if (want >= element.duration) {
        if (!element.paused) element.pause();
      } else if (element.paused) {
        element.currentTime = want;
        // Rejected until the user has interacted with the page; the next sync retries.
        element.play().catch(() => {});
      } else if (Math.abs(element.currentTime - want) > DRIFT) {
        element.currentTime = want;
      }
    }
  }

  stop(): void {
    for (const { element } of this.playing) if (!element.paused) element.pause();
  }
}
