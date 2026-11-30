// The transport: real-time playback that drops frames a slow seek cannot
// keep up with, or, frame-exact, every frame in turn at most at the video's
// rate. Positions are in the video's frames.
import type { Soundtrack } from "./audio.ts";
import type { Stage } from "./stage.ts";

export class Player {
  /** Playback position in frames; fractional while playing in real time. */
  position = 0;
  /** The video's length in frames. */
  frames = 0;
  fps = 30;
  playing = false;
  /** Shows every frame in turn instead of the frame for the wall clock. */
  exact = false;
  private anchor = { wall: 0, position: 0 };
  private lastStep = 0;

  constructor(
    private readonly stage: Stage,
    private readonly sound: Soundtrack,
    /** Native `<video>` playback in the page follows real-time playback. */
    private readonly setPlaying: (playing: boolean) => void,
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

  play(): void {
    if (this.playing || this.frames === 0) return;
    // From the end, playback starts over with frame 0 itself on screen.
    if (this.frame >= this.end) this.seek(0);
    this.playing = true;
    this.setPlaying(!this.exact);
    this.sound.mute(this.exact);
    this.anchor = { wall: performance.now(), position: this.position };
    this.lastStep = performance.now();
    requestAnimationFrame(this.tick);
    this.changed();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.setPlaying(false);
    this.sound.stop();
    this.seek(this.frame);
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Shows `frame`, clamped to the video; while playing, playback continues from there. */
  seek(frame: number): void {
    if (this.playing && !this.exact) {
      // A jump smaller than the drift media tolerate would leave them where
      // they were; stopped, they start again from the new frame.
      this.sound.stop();
      this.setPlaying(false);
      this.setPlaying(true);
    }
    this.position = Math.min(Math.max(0, Math.round(frame)), this.end);
    this.anchor = { wall: performance.now(), position: this.position };
    this.stage.seek(this.position);
    this.sound.sync(this.position / this.fps, this.playing);
    this.changed();
  }

  /** Moves by `frames` whole frames, paused. */
  step(frames: number): void {
    this.playing = false;
    this.setPlaying(false);
    this.sound.stop();
    this.seek(this.frame + frames);
  }

  setExact(exact: boolean): void {
    this.exact = exact;
    if (!this.playing) return;
    this.setPlaying(!exact);
    this.sound.mute(exact);
    this.anchor = { wall: performance.now(), position: this.position };
  }

  private readonly tick = (now: number) => {
    if (!this.playing) return;
    if (this.exact) {
      // The next frame only once the last one is drawn and its time is up.
      if (!this.stage.busy && now - this.lastStep >= 1000 / this.fps - 1) {
        this.lastStep = now;
        this.position = this.frame + 1;
        this.stage.seek(Math.min(this.position, this.end));
      }
    } else {
      const shown = this.frame;
      this.position = this.anchor.position + ((now - this.anchor.wall) / 1000) * this.fps;
      // A display faster than the video's rate sees one frame several times.
      if (this.frame !== shown) this.stage.seek(this.frame);
    }
    // The last frame shows for its whole duration, its sound included.
    if (this.position >= this.frames) {
      this.position = this.end;
      this.pause();
      return;
    }
    this.sound.sync(this.position / this.fps, true);
    this.changed();
    requestAnimationFrame(this.tick);
  };
}
