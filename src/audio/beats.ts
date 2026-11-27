import { decodeMono } from "./decode.ts";
import { createFft } from "./fft.ts";

export type Beats = {
  /** Beats per minute; absent when no steady pulse was found. */
  tempo?: number;
  /** Beat times in seconds, ascending. */
  beats: number[];
};

/** Clicks and drum transients keep their onsets well below 11 kHz. */
const RATE = 22050;
/** 23 ms analysis window, 5.8 ms hop. */
const WINDOW = 512;
const HOP = 128;
/** Mel bands the onset detector compares; fewer at low frequencies, where bins are wide. */
const BANDS = 40;
/** Scale inside log(1 + x) of band magnitudes, relative to the peak sample. */
const COMPRESSION = 10;
const MIN_BPM = 60;
const MAX_BPM = 200;
/** A period counts when its autocorrelation is at least this share of the strongest. */
const STRONG_PEAK = 0.5;
/** Every other beat this much weaker than its neighbours marks an off-beat. */
const SUBDIVISION = 0.5;
/**
 * Below this autocorrelation (relative to lag 0) there is no steady pulse.
 * Measured: white noise 0.07, randomly spaced clicks 0.05, steady drums 0.9.
 */
const MIN_PERIODICITY = 0.15;
/** How hard the beat tracker resists intervals that differ from the period. */
const TIGHTNESS = 100;
/** Peak amplitude below which a file counts as silent (-80 dBFS). */
const SILENCE = 1e-4;

export async function analyseBeats(file: string): Promise<Beats> {
  return detectBeats(await decodeMono(file, RATE));
}

/**
 * Onsets by spectral flux, tempo by autocorrelation of the onset envelope,
 * beats by dynamic programming over that envelope (Ellis 2007).
 */
function detectBeats(samples: Float32Array): Beats {
  const envelope = onsetEnvelope(samples);
  if (envelope === undefined) return { beats: [] };
  const frameRate = RATE / HOP;
  let period = estimatePeriod(envelope, frameRate);
  if (period === undefined) return { beats: [] };
  let frames = trackBeats(envelope, period);
  while (2 * period <= (60 / MIN_BPM) * frameRate && isSubdivision(envelope, frames)) {
    period *= 2;
    frames = trackBeats(envelope, period);
  }
  // Refining a beat on the first frame can land just before 0; a time in the file cannot.
  const beats = frames.map((frame) =>
    Math.max(0, round(refine(envelope, frame) / frameRate, 1000)),
  );
  const tempo = fitTempo(beats);
  return tempo === undefined ? { beats } : { tempo: round(tempo, 100), beats };
}

/**
 * Half-wave rectified increase of log magnitude per frame, minus its local
 * mean, normalised to unit standard deviation. Frame `i` is centred on
 * sample `i * HOP`. Undefined for silence.
 */
function onsetEnvelope(samples: Float32Array): Float64Array | undefined {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  if (peak < SILENCE) return undefined;

  const fft = createFft(WINDOW);
  const hann = Float64Array.from(
    { length: WINDOW },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW),
  );
  const edges = bandEdges();
  const bands = edges.length - 1;
  const frameCount = Math.floor(samples.length / HOP) + 1;
  const re = new Float64Array(WINDOW);
  const im = new Float64Array(WINDOW);
  // The file starts from silence, so a sound already playing at 0 is an onset.
  let previous = new Float64Array(bands);
  let current = new Float64Array(bands);
  const flux = new Float64Array(frameCount);
  // Relative to the peak, so any playback level compresses alike. Mild
  // compression keeps a hi-hat weaker than a kick, which isSubdivision needs.
  const gain = COMPRESSION / (peak * WINDOW);
  for (let frame = 0; frame < frameCount; frame++) {
    const start = frame * HOP - WINDOW / 2;
    for (let i = 0; i < WINDOW; i++) {
      re[i] = (samples[start + i] ?? 0) * hann[i]!;
      im[i] = 0;
    }
    fft(re, im);
    let sum = 0;
    for (let band = 0; band < bands; band++) {
      let power = 0;
      for (let k = edges[band]!; k < edges[band + 1]!; k++) power += re[k]! ** 2 + im[k]! ** 2;
      current[band] = Math.log1p(gain * Math.sqrt(power));
      sum += Math.max(0, current[band]! - previous[band]!);
    }
    flux[frame] = sum;
    [previous, current] = [current, previous];
  }

  // Subtracting the local mean removes slow swells, so only attacks remain.
  const radius = Math.round((0.25 * RATE) / HOP);
  const prefix = new Float64Array(frameCount + 1);
  for (let i = 0; i < frameCount; i++) prefix[i + 1] = prefix[i]! + flux[i]!;
  const envelope = new Float64Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(frameCount, i + radius + 1);
    envelope[i] = Math.max(0, flux[i]! - (prefix[hi]! - prefix[lo]!) / (hi - lo));
  }
  let squares = 0;
  for (const value of envelope) squares += value * value;
  const deviation = Math.sqrt(squares / frameCount);
  if (deviation === 0) return undefined;
  for (let i = 0; i < frameCount; i++) envelope[i]! /= deviation;
  return envelope;
}

/**
 * FFT bin boundaries of bands equally spaced on the mel scale, at least one
 * bin wide. Per-bin flux would let broadband hi-hats, which light up most
 * bins, outweigh kicks and snares; mel bands weigh them as the ear does.
 */
function bandEdges(): number[] {
  const mel = (hz: number) => 2595 * Math.log10(1 + hz / 700);
  const top = mel(RATE / 2);
  const edges = [0];
  for (let band = 1; band <= BANDS; band++) {
    const hz = 700 * (10 ** (((band / BANDS) * top) / 2595) - 1);
    const bin = Math.min(WINDOW / 2 + 1, Math.round((hz / RATE) * WINDOW));
    if (bin > edges.at(-1)!) edges.push(bin);
  }
  return edges;
}

/**
 * The fastest beat period in frames whose autocorrelation is a strong peak.
 * Steady material correlates equally at every multiple of its pulse, so the
 * fastest strong peak is the pulse, not the bar; `isSubdivision` later
 * undoes the cases where it is an off-beat instead.
 */
function estimatePeriod(envelope: Float64Array, frameRate: number): number | undefined {
  const minLag = Math.floor((60 / MAX_BPM) * frameRate);
  const maxLag = Math.ceil((60 / MIN_BPM) * frameRate);
  if (envelope.length <= 2 * maxLag) return undefined;
  // Smoothing widens each onset to a few frames, so a period that falls
  // between two frames still correlates fully. Without its mean, an
  // envelope with no pulse (noise) correlates near 0.
  const mean = envelope.reduce((sum, value) => sum + value, 0) / envelope.length;
  const smooth = new Float64Array(envelope.length);
  for (let i = 0; i < envelope.length; i++) {
    smooth[i] =
      0.25 * (envelope[i - 1] ?? mean) +
      0.5 * envelope[i]! +
      0.25 * (envelope[i + 1] ?? mean) -
      mean;
  }
  const correlation = new Float64Array(maxLag + 2);
  for (let lag = 0; lag < correlation.length; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < smooth.length; i++) sum += smooth[i]! * smooth[i + lag]!;
    // Per overlapping frame, so long lags are not penalised for overlapping less.
    correlation[lag] = sum / (smooth.length - lag);
  }
  let strongest = 0;
  for (let lag = minLag; lag <= maxLag; lag++) strongest = Math.max(strongest, correlation[lag]!);
  if (strongest < MIN_PERIODICITY * correlation[0]!) return undefined;
  for (let lag = minLag + 1; lag <= maxLag; lag++) {
    const value = correlation[lag]!;
    if (
      value >= STRONG_PEAK * strongest &&
      value >= correlation[lag - 1]! &&
      value >= correlation[lag + 1]!
    ) {
      return interpolatePeak(correlation, lag);
    }
  }
  return undefined;
}

/**
 * Whether every other beat is much weaker than both its neighbours: the
 * tracker then follows off-beats (hi-hats between kick and snare), and the
 * pulse is twice as slow. Accented downbeats do not count, because the beats
 * next to the accent are as weak as each other.
 */
function isSubdivision(envelope: Float64Array, frames: number[]): boolean {
  const strength = frames.map((frame) => envelope[peakNear(envelope, frame)]!);
  const ratios: [number[], number[]] = [[], []];
  for (let i = 1; i + 1 < frames.length; i++) {
    const neighbours = Math.min(strength[i - 1]!, strength[i + 1]!);
    ratios[i % 2]!.push(neighbours === 0 ? 1 : strength[i]! / neighbours);
  }
  if (ratios[0].length < 4 || ratios[1].length < 4) return false;
  return Math.min(median(ratios[0]), median(ratios[1])) < SUBDIVISION;
}

/** The local maximum within two frames of `lag`. */
function peakNear(values: Float64Array, lag: number): number {
  let best = Math.round(lag);
  for (let i = Math.max(1, Math.round(lag) - 2); i <= Math.round(lag) + 2; i++) {
    if (i < values.length && values[i]! > values[best]!) best = i;
  }
  return best;
}

/** Sub-frame position of the peak at `index`, from a parabola through its neighbours. */
function interpolatePeak(values: Float64Array, index: number): number {
  const left = values[index - 1] ?? values[index]!;
  const right = values[index + 1] ?? values[index]!;
  const centre = values[index]!;
  const curvature = left - 2 * centre + right;
  if (curvature >= 0) return index;
  return index + (0.5 * (left - right)) / curvature;
}

/**
 * Picks the beat frames that maximise onset strength minus a penalty for
 * each interval that deviates from `period`, then drops beats at either end
 * that land on no onset (silence before the music starts or after it ends).
 */
function trackBeats(envelope: Float64Array, period: number): number[] {
  const count = envelope.length;
  const score = new Float64Array(count);
  const back = new Int32Array(count).fill(-1);
  const near = Math.round(period / 2);
  const far = Math.round(2 * period);
  for (let t = 0; t < count; t++) {
    let bestScore = 0;
    let bestFrom = -1;
    for (let from = Math.max(0, t - far); from <= t - near; from++) {
      const penalty = TIGHTNESS * Math.log((t - from) / period) ** 2;
      const candidate = score[from]! - penalty;
      if (bestFrom === -1 || candidate > bestScore) {
        bestScore = candidate;
        bestFrom = from;
      }
    }
    score[t] = envelope[t]! + Math.max(0, bestScore);
    back[t] = bestScore > 0 ? bestFrom : -1;
  }

  // Start from the best-scoring frame of the last period, so the final beat is not cut off.
  let last = Math.max(0, count - Math.round(period));
  for (let t = last; t < count; t++) if (score[t]! > score[last]!) last = t;
  const frames: number[] = [];
  for (let t = last; t !== -1; t = back[t]!) frames.push(t);
  frames.reverse();

  const strengths = frames.map((frame) => envelope[peakNear(envelope, frame)]!);
  const threshold = 0.2 * median(strengths);
  let first = 0;
  let end = frames.length;
  while (first < end && strengths[first]! < threshold) first++;
  while (end > first && strengths[end - 1]! < threshold) end--;
  return frames.slice(first, end);
}

/** Moves a beat frame to the sub-frame peak of the onset nearest to it. */
function refine(envelope: Float64Array, frame: number): number {
  return interpolatePeak(envelope, peakNear(envelope, frame));
}

/**
 * Tempo from a least-squares line through the beat times, numbered by the
 * median interval so that a skipped beat does not shift later indices.
 */
function fitTempo(beats: number[]): number | undefined {
  if (beats.length < 4) return undefined;
  const interval = median(beats.slice(1).map((beat, i) => beat - beats[i]!));
  const first = beats[0]!;
  const index = beats.map((beat) => Math.round((beat - first) / interval));
  const n = beats.length;
  const meanIndex = index.reduce((a, b) => a + b, 0) / n;
  const meanTime = beats.reduce((a, b) => a + b, 0) / n;
  let covariance = 0;
  let variance = 0;
  for (let i = 0; i < n; i++) {
    covariance += (index[i]! - meanIndex) * (beats[i]! - meanTime);
    variance += (index[i]! - meanIndex) ** 2;
  }
  return 60 / (covariance / variance);
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function round(value: number, scale: number): number {
  return Math.round(value * scale) / scale;
}
