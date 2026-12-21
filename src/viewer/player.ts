// The transport: real-time playback on the soundtrack's clock, its picture
// from a chunk's background draft where one is ready and from the live page
// elsewhere, dropping frames a slow seek cannot keep up with; or,
// frame-exact, every sample of the live page in turn at most at the
// playback rate times the speed. Paused, the live page shows the exact frame.
// Positions are in the video's frames; at a rate above the video's fps, playback shows the frames between them, as a render at that
// rate does. Sped up, the video plays faster at the same pictures per
// second, so the live page draws only the frames shown: at 2x every second;
// frame-exact skips none, and plays faster as far as the page keeps up.
// Slowed down, each picture shows longer; none are added between them.
import { sampleAt, sampleIndices } from "../runtime/frames.ts";
import type { Soundtrack } from "./audio.ts";
import type { DraftPicture } from "./drafts.ts";
import type { Stage } from "./stage.ts";

const LIVE_WHILE_RENDERING = 15;

/** The speeds the preview offers, evenly spaced for a slider: slower to study a moment, faster to see it again. */
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/** One clock reading, in video frames. Exact playback waits for the current
 * picture and advances by one sample. Real time can skip samples to catch up. */
export function playbackStep(
  player: Pick<Player, "position" | "fps" | "frames" | "rate" | "speed" | "exact">,
  elapsedMs: number,
  heardSeconds?: number,
) {
  const { fps, frames, speed, position, exact } = player;
  const rate = player.rate ?? fps;
  // Speeds are multiples of 1/4. Keep both sides of the grid integral:
  // dividing 25 fps by 1.5 first rounds 20 samples up to 21.
  const stride = exact ? 1 : Math.max(1, speed);
  const grid = { origin: 0, fps: fps * stride * 4, rate: rate * 4 };
  const samples = { first: 0, end: frames, grid };
  // A position a float error short of a sample is on it.
  const indexAt = (frame: number) => Math.floor((frame * grid.rate) / grid.fps + 1e-9);
  const previous = indexAt(position);
  if (exact && elapsedMs < 1000 / (rate * speed) - 1) return;
  // Until the browser allows audio, advance by elapsed time. Never rewind
  // when the sound clock takes over.
  const next = exact
    ? sampleAt(samples, previous + 1)
    : heardSeconds === undefined
      ? position + (elapsedMs / 1000) * fps * speed
      : Math.max(position, heardSeconds * fps);
  const index = exact ? previous + 1 : indexAt(next);
  return {
    position: next,
    picture: exact ? next : sampleAt(samples, index),
    changed: index !== previous,
    ended: index >= sampleIndices(samples).to,
  };
}

export class Player {
  /** Playback position in frames; fractional while playing in real time. */
  position = 0;
  /** The video's length in frames. */
  frames = 0;
  fps = 30;
  /** Pictures per second while playing; the video's fps unless chosen. */
  rate: number | undefined;
  playing = false;
  /** Shows every frame in turn instead of the frame for the wall clock. */
  exact = false;
  /** Video seconds per second of playback, one of `SPEEDS`; set with `setSpeed`. */
  speed = 1;
  private lastStep = 0;
  /** Whether the picture comes from a draft now, not the live page. */
  private drafted = false;
  /** When the live page was last asked for a picture while playing. */
  private lastLive = 0;

  constructor(
    private readonly stage: Stage,
    private readonly sound: Soundtrack,
    private readonly drafts: DraftPicture,
    /** Native `<video>` playback in the page follows real-time playback. */
    private readonly setPlayingAt: (playing: boolean, speed: number) => void,
    /** After every change of position or play state. */
    private readonly changed: () => void,
  ) {}

  /** The last frame: playback stops there. */
  get end(): number {
    return Math.max(0, this.frames - 1);
  }

  /** The frame shown, or under the playhead while playing. */
  get frame(): number {
    return Math.min(this.end, Math.floor(this.position));
  }

  /** Pictures per second while playing. */
  private get playbackRate(): number {
    return this.rate ?? this.fps;
  }

  private setPlaying(playing: boolean): void {
    this.setPlayingAt(playing, this.speed);
  }

  play(): void {
    if (this.playing || this.frames === 0) return;
    // From the end, playback starts over with frame 0 itself on screen.
    if (this.frame >= this.end) this.seek(0);
    this.playing = true;
    this.setPlaying(!this.exact);
    if (!this.exact) this.sound.start(this.position / this.fps);
    // Read after `start`, which may stretch a file for a while: the picture must not run ahead of it.
    this.lastStep = performance.now();
    requestAnimationFrame(this.tick);
    this.changed();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.setPlaying(false);
    this.sound.stop();
    this.leaveDraft();
    this.seek(this.frame);
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Shows `frame`, clamped to the video; while playing, playback continues from there. */
  seek(frame: number): void {
    if (this.playing && !this.exact && !this.drafted) {
      // Restart native playback even for a one-frame scrub.
      this.setPlaying(false);
      this.setPlaying(true);
    }
    // A draft takes over again on the next tick, seeked exactly to the new position.
    this.leaveDraft();
    this.position = Math.min(Math.max(0, Math.round(frame)), this.end);
    if (this.playing && !this.exact) this.sound.start(this.position / this.fps);
    this.lastStep = performance.now();
    this.stage.seek(this.position);
    this.changed();
  }

  /** Moves by `frames` whole frames, paused. */
  step(frames: number): void {
    this.playing = false;
    this.setPlaying(false);
    this.sound.stop();
    this.leaveDraft();
    this.seek(this.frame + frames);
  }

  setExact(exact: boolean): void {
    this.exact = exact;
    if (!this.playing) return;
    this.leaveDraft();
    this.setPlaying(!exact);
    if (exact) this.sound.stop();
    else this.sound.start(this.position / this.fps);
    this.lastStep = performance.now();
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.sound.setSpeed(speed);
    if (!this.playing) return;
    this.leaveDraft();
    this.setPlaying(!this.exact);
    if (!this.exact) this.sound.start(this.position / this.fps);
    this.lastStep = performance.now();
  }

  /** The live page shows again; the next seek or tick draws it. */
  private leaveDraft(): void {
    this.drafts.hide();
    // The live page's footage rested under the draft; playing live, it plays again.
    if (this.drafted && this.playing && !this.exact) this.setPlaying(true);
    this.drafted = false;
  }

  private readonly tick = (now: number) => {
    if (!this.playing) return;
    const heard = this.exact ? undefined : this.sound.time();
    const wall = this.exact ? now : performance.now();
    const step =
      this.exact && this.stage.busy ? undefined : playbackStep(this, wall - this.lastStep, heard);
    if (step) {
      this.lastStep = wall;
      if (step.ended) {
        this.position = this.end;
        this.pause();
        return;
      }
      this.position = step.position;
      if (this.exact) this.stage.seek(step.picture);
      else {
        // Drafts hold the video's own frames only.
        const draft =
          this.playbackRate === this.fps
            ? this.drafts.show(this.position, this.fps, this.speed)
            : false;
        if (!draft) this.drafts.hide();
        const left = this.drafted && !draft;
        if (draft !== this.drafted) {
          this.drafted = draft;
          // The live page's footage rests while a draft shows.
          this.setPlaying(!draft);
        }
        // A display faster than the playback rate sees one sample several times.
        // While drafts render, live pictures come at most LIVE_WHILE_RENDERING
        // a second: a heavy page drawn every frame takes the CPU the renders need.
        // Only where drafts can show: at another rate the live page is all there is.
        const capped = this.drafts.rendering && this.playbackRate === this.fps;
        const due = !capped || wall - this.lastLive >= 1000 / LIVE_WHILE_RENDERING;
        if (!draft && (left || (step.changed && due))) {
          this.lastLive = wall;
          this.stage.seek(step.picture);
        }
      }
    }
    this.changed();
    requestAnimationFrame(this.tick);
  };
}
