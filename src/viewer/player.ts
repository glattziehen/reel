// The transport: real-time playback that drops frames a slow seek cannot
// keep up with, or, frame-exact, every frame in turn at most at the project's
// rate. Time is in the seconds of the module the viewer shows.
import { framesOf, nearestFrame } from "../runtime/frames.ts";
import type { Soundtrack } from "./audio.ts";
import type { Stage } from "./stage.ts";

export class Player {
  t = 0;
  duration = 0;
  playing = false;
  /** Shows every frame in turn instead of the frame for the wall clock. */
  exact = false;
  private anchor = { wall: 0, t: 0 };
  private lastStep = 0;
  /** Frame-exact playback: the frame shown last. */
  private next = 0;

  constructor(
    private readonly fps: number,
    private readonly stage: Stage,
    private readonly sound: Soundtrack,
    /** Native `<video>` playback in the page follows real-time playback. */
    private readonly setPlaying: (playing: boolean) => void,
    /** After every change of time or play state. */
    private readonly changed: () => void,
  ) {}

  /** The last frame's time: playback stops there. */
  get end(): number {
    return this.duration > 0 ? (framesOf(this.duration, this.fps) - 1) / this.fps : 0;
  }

  play(): void {
    if (this.playing) return;
    if (this.t >= this.end) this.t = 0;
    this.playing = true;
    this.setPlaying(!this.exact);
    this.sound.mute(this.exact);
    this.anchor = { wall: performance.now(), t: this.t };
    this.next = this.frame;
    this.lastStep = performance.now();
    requestAnimationFrame(this.tick);
    this.changed();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.setPlaying(false);
    this.sound.stop();
    this.seek(this.t);
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** The frame shown, or nearest the playhead while playing. */
  get frame(): number {
    return nearestFrame(this.t, this.fps);
  }

  /**
   * Shows `t`; while playing, playback continues from there. Paused, it shows
   * the nearest frame `reel render` encodes, at exactly the time it seeks.
   */
  seek(t: number): void {
    const clamped = Math.min(Math.max(0, t), this.end);
    this.t = this.playing ? clamped : nearestFrame(clamped, this.fps) / this.fps;
    this.anchor = { wall: performance.now(), t: this.t };
    this.next = this.frame;
    this.stage.seek(this.t);
    this.sound.sync(this.t, this.playing);
    this.changed();
  }

  /** Moves by `frames` whole frames, paused. */
  step(frames: number): void {
    this.playing = false;
    this.setPlaying(false);
    this.sound.stop();
    this.seek((this.frame + frames) / this.fps);
  }

  setExact(exact: boolean): void {
    this.exact = exact;
    if (!this.playing) return;
    this.setPlaying(!exact);
    this.sound.mute(exact);
    this.anchor = { wall: performance.now(), t: this.t };
    this.next = this.frame;
  }

  private readonly tick = (now: number) => {
    if (!this.playing) return;
    if (this.exact) {
      // The next frame only once the last one is drawn and its time is up.
      if (!this.stage.busy && now - this.lastStep >= 1000 / this.fps - 1) {
        this.lastStep = now;
        this.next++;
        this.t = this.next / this.fps;
        this.stage.seek(this.t);
      }
    } else {
      this.t = this.anchor.t + (now - this.anchor.wall) / 1000;
      this.stage.seek(Math.min(this.t, this.end));
    }
    if (this.t >= this.end) {
      this.t = this.end;
      this.pause();
      return;
    }
    this.sound.sync(this.t, true);
    this.changed();
    requestAnimationFrame(this.tick);
  };
}
