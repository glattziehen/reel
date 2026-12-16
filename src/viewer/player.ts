// The transport: real-time playback that drops frames a slow seek cannot
// keep up with, or, frame-exact, every sample in turn at most at the
// playback rate. Positions are in the video's frames; at a rate above the
// video's fps, playback shows the frames between them, as a render at that
// rate does.
import { sampleAt, sampleIndices, type Samples } from "../runtime/frames.ts";
import type { Soundtrack } from "./audio.ts";
import type { Stage } from "./stage.ts";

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
  private lastStep = 0;
  private lag = 0;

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

  /** Pictures per second while playing. */
  private get playbackRate(): number {
    return this.rate ?? this.fps;
  }

  /** The pictures playback shows: the whole video on the playback rate's grid, as a render at that rate samples it. */
  private get samples(): Samples {
    const grid = { origin: 0, fps: this.fps, rate: this.playbackRate };
    return { first: 0, end: this.frames, grid };
  }

  /** The index of the sample under the playhead: the last one at or before it. */
  private get sample(): number {
    // A position a float error short of a sample is on it.
    return Math.floor((this.position * this.playbackRate) / this.fps + 1e-9);
  }

  play(): void {
    if (this.playing || this.frames === 0) return;
    // From the end, playback starts over with frame 0 itself on screen.
    if (this.frame >= this.end) this.seek(0);
    this.playing = true;
    this.setPlaying(!this.exact);
    this.sound.mute(this.exact);
    this.lag = 0;
    this.lastStep = performance.now();
    this.sound.sync(this.position / this.fps, true);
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
      // Restart native playback even for a one-frame scrub.
      this.sound.stop();
      this.setPlaying(false);
      this.setPlaying(true);
    }
    this.position = Math.min(Math.max(0, Math.round(frame)), this.end);
    this.lag = 0;
    this.lastStep = performance.now();
    this.sound.sync(this.position / this.fps, this.playing);
    this.stage.seek(this.position);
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
    this.lag = 0;
    this.lastStep = performance.now();
  }

  private readonly tick = (now: number) => {
    if (!this.playing) return;
    const samples = this.samples;
    const count = sampleIndices(samples).to;
    if (this.exact) {
      // The next sample only once the last one is drawn and its time is up.
      if (!this.stage.busy && now - this.lastStep >= 1000 / this.playbackRate - 1) {
        this.lastStep = now;
        const next = this.sample + 1;
        this.position = sampleAt(samples, next);
        if (next < count) this.stage.seek(this.position);
      }
    } else {
      const shown = this.sample;
      // Ease toward the primary track without rewinding the picture or
      // interrupting the audio, even when output latency exceeds 200 ms.
      const wall = performance.now();
      const elapsed = (wall - this.lastStep) / 1000;
      const limit = Math.min(elapsed * 0.5, Math.abs(this.lag));
      const correction = Math.max(-limit, Math.min(limit, this.lag * elapsed * 2));
      this.position += (elapsed - correction) * this.fps;
      this.lastStep = wall;
      // A display faster than the playback rate sees one sample several times.
      const index = this.sample;
      if (index < count) {
        // Start new tracks before a slow frame can delay them.
        this.lag = this.sound.sync(this.position / this.fps, true);
        if (index !== shown) this.stage.seek(sampleAt(samples, index));
      }
    }
    // The last sample shows for its whole duration, its sound included; paused, a whole frame.
    if (this.sample >= count) {
      this.position = this.end;
      this.pause();
      return;
    }
    this.changed();
    requestAnimationFrame(this.tick);
  };
}
