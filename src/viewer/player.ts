// The transport: real-time playback that drops frames a slow seek cannot
// keep up with, or, frame-exact, every frame in turn at most at the project's
// rate. Time is in the seconds of the module the viewer shows.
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
  private frame = 0;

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
    return Math.max(0, Math.ceil(this.duration * this.fps - 1e-9) - 1) / this.fps;
  }

  play(): void {
    if (this.playing) return;
    if (this.t >= this.end) this.t = 0;
    this.playing = true;
    this.setPlaying(!this.exact);
    this.sound.mute(this.exact);
    this.anchor = { wall: performance.now(), t: this.t };
    this.frame = Math.round(this.t * this.fps);
    this.lastStep = performance.now();
    requestAnimationFrame(this.tick);
    this.changed();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.setPlaying(false);
    this.sound.stop();
    // A paused viewer shows a frame the render encodes.
    this.seek(Math.floor(this.t * this.fps + 1e-9) / this.fps);
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Shows `t`; while playing, playback continues from there. */
  seek(t: number): void {
    this.t = Math.min(Math.max(0, t), this.end);
    this.anchor = { wall: performance.now(), t: this.t };
    this.frame = Math.round(this.t * this.fps);
    this.stage.seek(this.t);
    this.sound.sync(this.t, this.playing);
    this.changed();
  }

  /** Moves by `frames` whole frames, paused. */
  step(frames: number): void {
    this.playing = false;
    this.setPlaying(false);
    this.sound.stop();
    this.seek((Math.round(this.t * this.fps) + frames) / this.fps);
  }

  setExact(exact: boolean): void {
    this.exact = exact;
    if (!this.playing) return;
    this.setPlaying(!exact);
    this.sound.mute(exact);
    this.anchor = { wall: performance.now(), t: this.t };
    this.frame = Math.round(this.t * this.fps);
  }

  private readonly tick = (now: number) => {
    if (!this.playing) return;
    if (this.exact) {
      // The next frame only once the last one is drawn and its time is up.
      if (!this.stage.busy && now - this.lastStep >= 1000 / this.fps - 1) {
        this.lastStep = now;
        this.frame++;
        this.t = this.frame / this.fps;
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
