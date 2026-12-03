// Loudness as ITU-R BS.1770 measures it, on 48 kHz stereo held in memory.
// The K-weighted power of each sample is summed into a prefix, so the energy
// of any stretch, a 100 ms block or a scene's exact samples, is one
// subtraction. The mix analysis needs it per track and per stretch, which
// FFmpeg's meter does not give.

import { MIX_RATE } from "../render/audio.ts";

/** Samples per block, 100 ms at the mix's rate; four make the meter's 400 ms window, its hop one. */
export const BLOCK = MIX_RATE / 10;

/** BS.1770's K-weighting at 48 kHz, the mix's rate: a high shelf, then a high-pass. Coefficients from its table. */
const SHELF = {
  b: [1.53512485958697, -2.69169618940638, 1.19839281085285],
  a: [-1.69065929318241, 0.73248077421585],
};
const HIGH_PASS = { b: [1, -2, 1], a: [-1.99004745483398, 0.99007225036621] };

/**
 * Running sums of the K-weighted power of interleaved stereo at MIX_RATE: entry `i` is
 * the sum over samples `[0, i)` of both channels' squares, as BS.1770 weighs
 * left and right. `energy` reads a stretch's mean from it.
 */
export function powerSums(stereo: Float32Array): Float64Array {
  const frames = stereo.length >> 1;
  const left = [0, 0, 0, 0, 0, 0, 0, 0];
  const right = [0, 0, 0, 0, 0, 0, 0, 0];
  const sums = new Float64Array(frames + 1);
  for (let i = 0; i < frames; i++) {
    const l = kWeight(stereo[2 * i]!, left);
    const r = kWeight(stereo[2 * i + 1]!, right);
    sums[i + 1] = sums[i]! + l * l + r * r;
  }
  return sums;
}

/** Mean K-weighted power of samples `[from, to)`; 0 for an empty stretch. */
export function energy(sums: Float64Array, from: number, to: number): number {
  const a = Math.max(0, Math.min(from, sums.length - 1));
  const b = Math.max(a, Math.min(to, sums.length - 1));
  return b > a ? (sums[b]! - sums[a]!) / (b - a) : 0;
}

/** One sample through both biquads; `s` holds each stage's last two inputs and outputs. */
function kWeight(x: number, s: number[]): number {
  const y1 =
    SHELF.b[0]! * x +
    SHELF.b[1]! * s[0]! +
    SHELF.b[2]! * s[1]! -
    SHELF.a[0]! * s[2]! -
    SHELF.a[1]! * s[3]!;
  s[1] = s[0]!;
  s[0] = x;
  s[3] = s[2]!;
  s[2] = y1;
  const y2 =
    HIGH_PASS.b[0]! * y1 +
    HIGH_PASS.b[1]! * s[4]! +
    HIGH_PASS.b[2]! * s[5]! -
    HIGH_PASS.a[0]! * s[6]! -
    HIGH_PASS.a[1]! * s[7]!;
  s[5] = s[4]!;
  s[4] = y1;
  s[7] = s[6]!;
  s[6] = y2;
  return y2;
}

/** LUFS of a K-weighted energy; -Infinity for silence. */
export function lufs(power: number): number {
  return power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity;
}

/** Momentary energy: the 400 ms of blocks centred on block `i`, cut at the ends. */
export function momentary(blocks: ArrayLike<number>, i: number): number {
  const from = Math.max(0, i - 2);
  const to = Math.min(blocks.length, i + 2);
  let sum = 0;
  for (let k = from; k < to; k++) sum += blocks[k]!;
  return to > from ? sum / (to - from) : 0;
}

/**
 * Integrated loudness of samples `[from, to)`, gated as BS.1770
 * gates it: complete 400 ms windows from `from` at a 100 ms hop, those under
 * -70 LUFS dropped, then those 10 LU under the mean of the rest. A stretch
 * shorter than one window has its plain K-weighted level instead. Undefined
 * when nothing is above -70 LUFS.
 */
export function integrated(sums: Float64Array, from: number, to: number): number | undefined {
  const windows: number[] = [];
  for (let start = from; start + 4 * BLOCK <= to; start += BLOCK) {
    windows.push(energy(sums, start, start + 4 * BLOCK));
  }
  if (windows.length === 0) windows.push(energy(sums, from, to));
  const loud = windows.filter((power) => lufs(power) > -70);
  if (loud.length === 0) return undefined;
  const gate = lufs(mean(loud)) - 10;
  return round(lufs(mean(loud.filter((power) => lufs(power) > gate))));
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** To a tenth of a dB, as levels are printed. */
export function round(db: number): number {
  return Math.round(db * 10) / 10;
}
