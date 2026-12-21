// Time-stretch that keeps pitch, by waveform-similarity overlap-add (WSOLA):
// the output is windowed frames of the input at `speed` times the output's
// pace, each shifted a little so its waveform continues the frame before
// in phase. The preview plays faster with it without raising the pitch.
// No imports, so the viewer bundle can use it.

/** Frame length; frames overlap by half. Long enough to hold a low voice's period. */
const FRAME_SECONDS = 0.03;
/** How far a frame may shift from its nominal place to match the frame before. */
const SHIFT_SECONDS = 0.01;
/** The match is searched on every DECIMATE-th sample, then refined around the best. */
const DECIMATE = 8;

/**
 * `channels`, each at `sampleRate`, played `speed` times as fast at the same
 * pitch: each output channel is `ceil(length / speed)` samples.
 */
export function stretch(
  channels: readonly Float32Array[],
  sampleRate: number,
  speed: number,
): Float32Array<ArrayBuffer>[] {
  const length = channels[0]?.length ?? 0;
  const outLength = Math.ceil(length / speed);
  const out = channels.map(() => new Float32Array(outLength));
  const hop = Math.max(1, Math.round((FRAME_SECONDS * sampleRate) / 2));
  const frame = 2 * hop;
  const shift = Math.round(SHIFT_SECONDS * sampleRate);
  // Periodic Hann: two of them half a frame apart sum to one.
  const window = Float32Array.from(
    { length: frame },
    (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / hop),
  );
  const guide = mono(channels, length);
  let previous = 0;
  for (let k = 0; k * hop < outLength + hop; k++) {
    // Every frame lies inside the input: slowed down, the last ones would reach past its end and fade out.
    const last = Math.max(0, length - frame);
    const nominal = Math.min(Math.round(k * hop * speed), last);
    const start = k === 0 ? 0 : bestStart(guide, previous + hop, nominal, hop, shift, last);
    for (let c = 0; c < channels.length; c++) {
      const input = channels[c]!;
      const output = out[c]!;
      for (let i = 0; i < frame; i++) {
        const o = k * hop + i;
        const s = start + i;
        if (o >= outLength) break;
        if (s >= length) break;
        // The first frame's rising half stands alone: no fade-in at the start.
        output[o]! += input[s]! * (k === 0 && i < hop ? 1 : window[i]!);
      }
    }
    previous = start;
  }
  return out;
}

/** The channels' sum, which the match is searched on. */
function mono(channels: readonly Float32Array[], length: number): Float32Array {
  if (channels.length === 1) return channels[0]!;
  const sum = new Float32Array(length);
  for (const channel of channels) for (let i = 0; i < length; i++) sum[i]! += channel[i]!;
  return sum;
}

/**
 * The start within `shift` of `nominal`, and not after `last`, whose first
 * `hop` samples best match those at `natural`, where the frame before would
 * have continued.
 */
function bestStart(
  guide: Float32Array,
  natural: number,
  nominal: number,
  hop: number,
  shift: number,
  last: number,
): number {
  const lowest = Math.max(0, nominal - shift);
  const highest = Math.max(lowest, Math.min(nominal + shift, last));
  let best = Math.min(Math.max(nominal, lowest), highest);
  let bestScore = -Infinity;
  for (let start = lowest; start <= highest; start += DECIMATE) {
    const score = similarity(guide, natural, start, hop, DECIMATE);
    if (score > bestScore) [best, bestScore] = [start, score];
  }
  // Refined on every sample, so the coarse best is scored again on the same scale.
  const coarse = best;
  bestScore = similarity(guide, natural, coarse, hop, 1);
  for (let start = coarse - DECIMATE + 1; start < coarse + DECIMATE; start++) {
    if (start < lowest || start > highest || start === coarse) continue;
    const score = similarity(guide, natural, start, hop, 1);
    if (score > bestScore) [best, bestScore] = [start, score];
  }
  return best;
}

/** The dot product of `hop` samples at `a` and at `b`, every `step`-th; zero past the end. */
function similarity(guide: Float32Array, a: number, b: number, hop: number, step: number): number {
  const count = Math.min(hop, guide.length - a, guide.length - b);
  let sum = 0;
  for (let i = 0; i < count; i += step) sum += guide[a + i]! * guide[b + i]!;
  return sum;
}
