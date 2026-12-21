// What the viewer's soundtrack schedules, read from the outside: every
// buffer source it starts, with its gain's automation, and, on each animation
// frame, the frame on screen against the second of the mix being heard.
import type { Page } from "playwright";

/** One `AudioBufferSourceNode` the viewer started; times are its context's seconds. */
export type Scheduled = {
  /** Its file's length in seconds. */
  length: number;
  when: number;
  /** When `start` was called: a source called after its `when` starts late. */
  called: number;
  offset: number;
  rate: number;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  /** Where it was scheduled to stop. */
  stop?: number;
  /** When it was stopped early, by a pause or a seek. */
  cut?: number;
  /** When it ended, stopped or at its file's end. */
  ended?: number;
  gain: { method: string; value: number; time: number }[];
};

declare global {
  interface Window {
    __scheduled: Scheduled[];
    /** How many files the page's audio contexts have decoded. */
    __decoded: number;
    /** The second of the context's clock the speakers play now. */
    __heard: () => number | undefined;
  }
}

/** Records the viewer's sources from the next navigation of `page` on. */
export async function recordSound(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    window.__scheduled = [];
    window.__decoded = 0;
    const decode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function (this: BaseAudioContext, bytes) {
      return decode.call(this, bytes).then((buffer) => {
        window.__decoded++;
        return buffer;
      });
    };
    let context: BaseAudioContext | undefined;
    window.__heard = () => {
      if (!(context instanceof AudioContext)) return undefined;
      const { contextTime = 0, performanceTime = 0 } = context.getOutputTimestamp();
      return contextTime + (performance.now() - performanceTime) / 1000;
    };
    const automation = new WeakMap<AudioParam, Scheduled["gain"]>();
    const gainOf = new WeakMap<AudioNode, AudioParam>();
    for (const method of ["setValueAtTime", "linearRampToValueAtTime"] as const) {
      const real = AudioParam.prototype[method];
      AudioParam.prototype[method] = function (this: AudioParam, value: number, time: number) {
        if (!automation.has(this)) automation.set(this, []);
        automation.get(this)!.push({ method, value, time });
        return real.call(this, value, time);
      };
    }
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode) {
      if (to instanceof GainNode) gainOf.set(this, to.gain);
      return connect.call(this, to);
    } as typeof AudioNode.prototype.connect;
    const records = new WeakMap<AudioBufferSourceNode, Scheduled>();
    const { start, stop } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0) {
      context = this.context;
      const gain = gainOf.get(this);
      const one: Scheduled = {
        length: this.buffer!.duration,
        when,
        called: this.context.currentTime,
        offset,
        rate: this.playbackRate.value,
        loop: this.loop,
        loopStart: this.loopStart,
        loopEnd: this.loopEnd,
        gain: gain === undefined ? [] : (automation.get(gain) ?? []),
      };
      records.set(this, one);
      window.__scheduled.push(one);
      this.addEventListener("ended", () => (one.ended = this.context.currentTime));
      start.call(this, when, offset);
    };
    AudioBufferSourceNode.prototype.stop = function (when?: number) {
      const one = records.get(this);
      if (one !== undefined && when !== undefined) one.stop = when;
      else if (one !== undefined && one.ended === undefined) one.cut ??= this.context.currentTime;
      stop.call(this, when);
    };
  });
}

/**
 * Waits until the page has decoded `count` files: a file decoded after
 * playback starts joins it late, at the transport's position.
 */
export async function waitForDecoded(page: Page, count: number): Promise<void> {
  await page.waitForFunction((n) => window.__decoded >= n, count);
}

/** Slow frames: `ms` of work on every animation frame from `from` to `to` ms into playback. */
export type Busy = { from: number; to: number; ms: number };

/** The viewer's frame and the second heard on every animation frame for `ms`. */
export function watchPlayback(
  page: Page,
  ms: number,
  busy: Busy = { from: 0, to: 0, ms: 0 },
): Promise<{ frame: number; heard: number | undefined }[]> {
  return page.evaluate(
    ([ms, busy]) =>
      new Promise((resolve) => {
        const seen: { frame: number; heard: number | undefined }[] = [];
        const started = performance.now();
        const read = () => {
          const frame = Number(
            /Frame (\d+)/.exec(document.querySelector(".time")!.textContent!)![1],
          );
          seen.push({ frame, heard: window.__heard() });
          const elapsed = performance.now() - started;
          if (elapsed >= busy.from && elapsed < busy.to) {
            const until = performance.now() + busy.ms;
            while (performance.now() < until) {
              /* a slow frame */
            }
          }
          if (elapsed < ms) requestAnimationFrame(read);
          else resolve(seen);
        };
        requestAnimationFrame(read);
      }),
    [ms, busy] as const,
  );
}

/** The second of `source`'s file heard at context second `heard`; `undefined` before it starts. */
export function fileSecond(source: Scheduled, heard: number): number | undefined {
  return heard < source.when ? undefined : source.offset + (heard - source.when) * source.rate;
}
