// Whether a track is speech, from its sound alone, so a voice needs no
// markup. Speech differs from music and effects in two ways that survive
// tempo changes, band limits, room tone and level: its pitch glides almost
// all the time (a note holds one), and it pauses between words and phrases
// (music under a song does not).

/** Analysis rate: enough for pitches of 70–400 Hz, cheap to correlate. */
export const VOICE_RATE = 8000;
/** At most this much sound is analysed: a long narration is decided in its first stretch. */
export const VOICE_SECONDS = 20;

/**
 * Thresholds, measured in slice "ears for the mix" on two synthetic voices
 * (Kokoro) and a recorded one (whisper.cpp's jfk.wav), each also at 1.5×,
 * band-limited to 300–3000 Hz, with a −40 dB noise floor and with echo;
 * against pads, arpeggios, a legato lead, sparse and staccato notes, drums,
 * a voice sung over pads and drums, and one-shot effects:
 * - gliding share of pitched frames: speech 0.56–0.76, notes ≤ 0.02, drums
 *   0.39 (a kick's falling pitch), the voice over music 0.47;
 * - quiet share (15 dB under the loud level): speech 0.16 (echo) to 0.59,
 *   music under a song 0.
 * The gliding cut sits between drums and the lowest voice; the quiet cut
 * under the echoed voice.
 */
const MIN_GLIDE = 0.5;
const MIN_QUIET = 0.12;
const MIN_PITCHED = 0.3;
/**
 * Shorter sound is not judged: in one-second cuts of the material above,
 * 1–2 of 10 drum cuts passed as speech; at 1.5 s none did, and every cut of
 * the synthetic voices still passed (the recorded one, with long pauses, 7 of 10).
 */
const MIN_SECONDS = 1.5;

/** True when `samples`, mono at VOICE_RATE, sound like speech. */
export function isVoice(samples: Float32Array): boolean {
  const rate = VOICE_RATE;
  const hop = rate / 100;
  const size = rate * 0.04;
  const minLag = Math.floor(rate / 400);
  const maxLag = Math.ceil(rate / 70);
  const levels: number[] = [];
  for (let i = 0; i + size <= samples.length; i += hop) {
    let energy = 0;
    for (let j = 0; j < size; j++) energy += samples[i + j]! ** 2;
    levels.push(10 * Math.log10(energy / size + 1e-12));
  }
  if (levels.length === 0) return false;
  const loud = levels.toSorted((a, b) => a - b)[Math.floor(0.95 * levels.length)]!;
  // The sound's own span: from the first to the last frame within 40 dB of its loud level.
  const first = levels.findIndex((level) => level > loud - 40);
  let last = levels.length - 1;
  while (last > first && levels[last]! <= loud - 40) last--;
  const frames = last - first + 1;
  // The sound runs from its first window's start to its last window's end.
  if (first < 0 || (last - first) / 100 + size / rate < MIN_SECONDS) return false;

  let quiet = 0;
  let pitched = 0;
  let gliding = 0;
  let previous: number | undefined;
  for (let k = first; k <= last; k++) {
    if (levels[k]! < loud - 15) quiet++;
    const pitch =
      levels[k]! >= loud - 30 ? pitchAt(samples, k * hop, size, minLag, maxLag) : undefined;
    if (pitch !== undefined) {
      pitched++;
      if (previous !== undefined) {
        // Semitones between 10 ms frames: a held note moves under 0.05; a jump of
        // 2 or more is a new note or a pitch error, not a glide.
        const step = Math.abs(Math.log2(pitch / previous)) * 12;
        if (step >= 0.05 && step < 2) gliding++;
      }
    }
    previous = pitch;
  }
  return (
    pitched / frames >= MIN_PITCHED &&
    gliding / Math.max(1, pitched) >= MIN_GLIDE &&
    quiet / frames >= MIN_QUIET
  );
}

/**
 * The pitch in Hz of the window at `at`, by normalised autocorrelation with
 * the peak's lag interpolated (a whole-sample lag at 8 kHz is too coarse to
 * tell a glide from a held note); undefined when the window is not periodic.
 */
function pitchAt(
  samples: Float32Array,
  at: number,
  size: number,
  minLag: number,
  maxLag: number,
): number | undefined {
  if (at + size + maxLag + 1 > samples.length) return undefined;
  let energy = 0;
  for (let j = 0; j < size; j++) energy += samples[at + j]! ** 2;
  const correlation = (lag: number) => {
    let sum = 0;
    let lagged = 0;
    for (let j = 0; j < size; j++) {
      sum += samples[at + j]! * samples[at + j + lag]!;
      lagged += samples[at + j + lag]! ** 2;
    }
    return sum / Math.sqrt(energy * lagged + 1e-12);
  };
  let best = 0;
  let bestLag = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const value = correlation(lag);
    if (value > best) {
      best = value;
      bestLag = lag;
    }
  }
  if (best <= 0.6) return undefined;
  const before = correlation(bestLag - 1);
  const after = correlation(bestLag + 1);
  const curve = before - 2 * best + after;
  return VOICE_RATE / (bestLag + (curve < 0 ? (0.5 * (before - after)) / curve : 0));
}
