// Playback from background drafts: where a chunk's draft is ready, the
// picture while playing comes from it, a muted <video> over the stage that
// follows the transport, which follows the sound. Elsewhere, and whenever
// paused, the stage's live page shows the exact frame.
import type { ChunkState } from "./protocol.ts";
import { el } from "./stage.ts";

// A draft this far from the transport seeks; nearer, its rate leans toward it.
const SEEK = 0.25;
const LEAN = 2;
const MAX_LEAN = 0.1;

export class DraftPicture {
  private chunks: ChunkState[] = [];
  /** Two, so the next chunk's draft has loaded before the transport reaches it. */
  private readonly videos: HTMLVideoElement[];
  private shown: HTMLVideoElement | undefined;

  constructor(layer: HTMLElement) {
    this.videos = [0, 1].map(() => {
      const video = el("video", "stage-draft absolute inset-0 size-full object-fill");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.hidden = true;
      layer.append(video);
      return video;
    });
  }

  /** The chunks as the server sent them last. */
  set(chunks: ChunkState[]): void {
    this.chunks = chunks;
    if (this.shown !== undefined && !chunks.some((one) => this.holds(this.shown!, one))) {
      this.hide();
    }
  }

  /** A file changed: no draft is trusted until the server has planned again. */
  drop(): void {
    this.set([]);
  }

  get states(): readonly ChunkState[] {
    return this.chunks;
  }

  /** Whether drafts are still to come. */
  get rendering(): boolean {
    return this.chunks.some((one) => one.state === "rendering" || one.state === "stale");
  }

  /**
   * Shows `position` (in frames, fractional) from its chunk's draft, playing
   * `speed` times as fast; false when no ready draft covers it, or it has no
   * picture for it yet.
   */
  show(position: number, fps: number, speed: number): boolean {
    const index = this.chunks.findIndex(
      (one) => one.state === "ready" && one.first <= position && position < one.end,
    );
    const chunk = this.chunks[index];
    if (chunk === undefined) {
      this.hide();
      return false;
    }
    const at = (position - chunk.first) / fps;
    const video = this.load(chunk);
    if (video !== this.shown) {
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.seeking) {
        // The live page shows until it can: never the chunk before, frozen over it.
        this.hide();
        if (video.error === null && Math.abs(video.currentTime - at) > SEEK) video.currentTime = at;
        return false;
      }
      this.hide();
      // A draft preloaded for this boundary is at its start already.
      if (Math.abs(video.currentTime - at) > 0.5 / fps) video.currentTime = at;
      video.hidden = false;
      this.shown = video;
      video.playbackRate = speed;
      // Rejected only when the browser blocks playback; drift correction then seeks.
      video.play().catch(() => {});
    } else if (!video.seeking) {
      const drift = video.currentTime - at;
      if (Math.abs(drift) > SEEK) video.currentTime = at;
      else video.playbackRate = speed * (1 - Math.max(-MAX_LEAN, Math.min(MAX_LEAN, drift * LEAN)));
    }
    // The next draft loads while this one plays, even one that turned ready meanwhile.
    const next = this.chunks[index + 1];
    if (next?.state === "ready" && next.first === chunk.end) this.load(next);
    return true;
  }

  hide(): void {
    for (const video of this.videos) {
      video.hidden = true;
      if (!video.paused) video.pause();
    }
    this.shown = undefined;
  }

  /** The element holding `chunk`'s draft, loading it into the one not shown if neither does. */
  private load(chunk: ChunkState): HTMLVideoElement {
    const have = this.videos.find((video) => this.holds(video, chunk));
    if (have !== undefined) return have;
    const free = this.videos.find((video) => video !== this.shown)!;
    free.src = chunk.url!;
    // For tests and inspection: the video frame its time counts from.
    free.dataset["first"] = String(chunk.first);
    return free;
  }

  private holds(video: HTMLVideoElement, chunk: ChunkState): boolean {
    return chunk.url !== undefined && video.src.endsWith(chunk.url);
  }
}
