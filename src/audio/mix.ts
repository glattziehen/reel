// What the video's mix sounds like, for an agent that cannot hear it: each
// track decoded as the render's mix hears it (`src/audio/track.ts`), summed
// here before the limiter, and measured. Nothing is encoded.
import { availableParallelism } from "node:os";
import { relative } from "node:path";
import { finding, type Finding } from "../checks/findings.ts";
import type { VideoInfo } from "../browser/session.ts";
import type { Scope } from "../frames/pick.ts";
import { audioTracks } from "../media/clips.ts";
import { limiter } from "../media/video.ts";
import { LIMIT, MIX_RATE, readyTracks, type ReadyTrack } from "../render/audio.ts";
import type { FrameSources } from "../runtime/media.ts";
import { clipWindows, type Window } from "../runtime/frames.ts";
import type { ClipInfo } from "../runtime/index.ts";
import { BLOCK, energy, integrated, lufs, momentary, powerSums, round } from "./loudness.ts";
import { applyGain, decodeTrack, levelGain } from "./track.ts";
import { isVoice, VOICE_RATE, VOICE_SECONDS } from "./voice.ts";

/** Frames `[first, last]`, both included, as findings give them. */
export type Span = [first: number, last: number];

export type MixReport = {
  /** Integrated loudness of the whole mix, LUFS; absent for silence. */
  loudness?: number;
  /** The loudest sample of the sum before the limiter; above 0 dBFS the limiter cuts it. */
  peak?: { frame: number; db: number };
  tracks: {
    src: string;
    file?: string;
    line?: number;
    /** Recognised as speech; see `src/audio/voice.ts`. */
    voice: boolean;
    /** Where it sounds; absent when it never does (a trim past the file's end). */
    frames?: Span;
    loudness?: number;
    peak?: number;
    /** dB that levels it to its `data-loudness`, before its `data-volume`; absent without one, or silent. */
    gain?: number;
    /** Its sound ends a second or more before its clip stops showing. */
    ranOut?: boolean;
  }[];
  /** The mix between the starts of top-level clips; `voice`: the voice's lead over the rest, dB. */
  segments: { frames: Span; clip?: string; loudness?: number; voice?: number }[];
  /** Where the sum's peaks need at least 1 dB of limiting, and the most they need. */
  limiter: { frames: Span; db: number }[];
  /** Stretches of a second or more under −60 LUFS, and the track that ran out into one. */
  silences: { frames: Span; after?: string }[];
  findings: Finding[];
};

type MixOptions = {
  root: string;
  fps: number;
  /** Frames the mix covers: the scope's length. Every frame reported counts from its first. */
  frames: number;
  /** Where segments start, ascending, the first 0. */
  segments: { frame: number; clip?: string }[];
  /**
   * The same tracks placed over the whole video, as written: a track cut
   * short by `--scene` is told a voice or not, and levelled to its
   * `data-loudness`, from all of it.
   */
  authored: ReadyTrack[];
};

/**
 * The mix of `scope`'s frames: its files checked as the render checks them,
 * and the report, in frames from the scope's first. `pictures` are the
 * probed frames of held footage, whose sound stops with its picture.
 */
export async function videoMix(
  root: string,
  info: VideoInfo,
  scope: Scope,
  pictures: FrameSources,
): Promise<{ findings: Finding[]; report: MixReport }> {
  const { ready, findings } = await readyTracks(root, audioTracks(info, scope, pictures));
  const files = new Map(ready.map((one) => [one.track.src, one.file]));
  const authored = audioTracks(info, { first: 0, end: info.frames }, pictures).flatMap((track) => {
    const file = files.get(track.src);
    return file === undefined ? [] : [{ track, file }];
  });
  const report = await analyseMix(ready, {
    root,
    fps: info.fps,
    frames: scope.end - scope.first,
    segments: segmentStarts(info.clips, info.frames, scope),
    authored,
  });
  return { findings, report };
}

/**
 * Where the report's segments start, in frames from the scope's first: the
 * clips directly inside the scope (the video, or the clip `--scene` names),
 * or inside its only clip, as the scenes a viewer sees.
 */
function segmentStarts(
  clips: ClipInfo[],
  frames: number,
  scope: Window & { clip?: ClipInfo },
): MixOptions["segments"] {
  const windows = clipWindows(clips, frames);
  const inside = (id: string | null) => clips.filter((clip) => clip.parentId === id);
  let level = inside(scope.clip?.id ?? null);
  while (level.length === 1 && inside(level[0]!.id).length > 0) level = inside(level[0]!.id);
  const starts = new Map<number, string | undefined>([[0, undefined]]);
  for (const clip of level) {
    const window = windows.get(clip.id)!;
    if (window.end <= Math.max(window.first, scope.first) || window.first >= scope.end) continue;
    const frame = Math.max(window.first, scope.first) - scope.first;
    starts.set(frame, starts.get(frame) ?? clip.name);
  }
  return [...starts]
    .sort((a, b) => a[0] - b[0])
    .map(([frame, clip]) => (clip === undefined ? { frame } : { frame, clip }));
}

/** A voice should lead everything else by this much; the fix aims for it. */
const VOICE_TARGET = 10;
/**
 * Under this lead, music and effects compete with the words. Practice keeps
 * beds 10–20 dB under narration (the skill's voiceover topic asks 10); 6
 * leaves room for a deliberately present bed while catching one at or near
 * the voice's level, the usual mistake of mixing both at full volume.
 */
const VOICE_BURIED = 6;
/** The limiter flattens peaks it cuts by more than this audibly; a cut of 1–3 dB passes. */
const OVERLOAD_DB = 3;
/** Shortest stretch, in blocks, a mix finding must last: as the catalog's 0.5 s persistence. */
const PERSIST = 5;
/** Blocks of clear speech a buried stretch may skip and stay one finding: 2 s. */
const BRIDGE = 20;
const SILENT_LUFS = -60;
/** Below this, a sample is silence: a track's sound ends at its last sample above it. */
const SILENT_SAMPLE = 1e-5;

type Measured = {
  ready: ReadyTrack;
  name: string;
  /** How a finding names it: its file, and its line when another track plays the same file. */
  label: string;
  /** Samples of the output: where it is placed, its first audible one, and the one after its last. */
  start: number;
  first: number;
  end: number;
  /** K-weighted energy in each block of the output, averaged over the block. */
  blocks: Float64Array;
  loudness?: number;
  peak: number;
  voice: boolean;
  /** Linear gain that levels it to its `data-loudness`; absent without one, or silent. */
  level?: number;
};

/** Decodes every track as the mix hears it and measures the sum. */
async function analyseMix(ready: ReadyTrack[], options: MixOptions): Promise<MixReport> {
  const { fps, frames } = options;
  const segments = options.segments.map((segment, i) => ({
    frames: [segment.frame, (options.segments[i + 1]?.frame ?? frames) - 1] as Span,
    ...(segment.clip === undefined ? {} : { clip: segment.clip }),
  }));
  // Nothing to hear: no PCM timeline to fill and scan.
  if (ready.length === 0) {
    return {
      tracks: [],
      segments,
      limiter: [],
      silences: [],
      findings: [],
    };
  }
  const total = Math.round((frames / fps) * MIX_RATE);
  const size = BLOCK;
  const count = Math.ceil(total / size);
  const bounds = (block: number): [number, number] => [
    block * size,
    Math.min(total, (block + 1) * size),
  ];
  // Voices and the rest are summed apart: a voice is compared with the real
  // sum of everything else, which may reinforce or cancel.
  const voices = new Float32Array(total * 2);
  const rest = new Float32Array(total * 2);
  const judge = judgeTrack(options.authored);
  const limit = limiter(availableParallelism());
  const measure = async (one: ReadyTrack): Promise<Measured> => {
    const decoded = await decodeTrack(one);
    const { voice, level } = await judge(one, decoded);
    applyGain(decoded, one.track, level ?? 1);
    const start = Math.round(one.track.start * MIX_RATE);
    const length = Math.max(0, Math.min(decoded.length >> 1, total - start));
    const stereo = decoded.subarray(0, length * 2);
    const into = voice ? voices : rest;
    let peak = 0;
    let first = -1;
    let end = 0;
    for (let i = 0; i < stereo.length; i++) {
      const value = stereo[i]!;
      into[start * 2 + i]! += value;
      peak = Math.max(peak, Math.abs(value));
      if (Math.abs(value) > SILENT_SAMPLE) {
        if (first < 0) first = i >> 1;
        end = (i >> 1) + 1;
      }
    }
    const sums = powerSums(stereo);
    const blocks = new Float64Array(count);
    for (let block = 0; block < count; block++) {
      const [from, to] = bounds(block);
      const covered = overlap(from, to, start, start + length);
      if (covered > 0)
        blocks[block] = (energy(sums, from - start, to - start) * covered) / (to - from);
    }
    const loudness = integrated(sums, 0, length);
    return {
      ready: one,
      name: relative(options.root, one.file),
      label: relative(options.root, one.file),
      start,
      first: start + Math.max(0, first),
      end: start + end,
      blocks,
      ...(loudness === undefined ? {} : { loudness }),
      peak,
      voice,
      ...(level === undefined ? {} : { level }),
    };
  };
  const measured = await Promise.all(ready.map((one) => limit(() => measure(one))));
  for (const one of measured) {
    const line = one.ready.track.at.line;
    if (line !== undefined && measured.some((other) => other !== one && other.name === one.name))
      one.label = `${one.name} (line ${line})`;
  }

  const restSums = powerSums(rest);
  const mix = voices;
  for (let i = 0; i < mix.length; i++) mix[i]! += rest[i]!;
  const mixSums = powerSums(mix);
  const blocksOf = (sums: Float64Array) =>
    Float64Array.from({ length: count }, (_, block) => energy(sums, ...bounds(block)));
  const mixBlocks = blocksOf(mixSums);
  const restBlocks = blocksOf(restSums);
  const peaks = new Float64Array(count);
  let peak = 0;
  let peakAt = 0;
  for (let i = 0; i < total; i++) {
    const value = Math.max(Math.abs(mix[2 * i]!), Math.abs(mix[2 * i + 1]!));
    const block = Math.floor(i / size);
    peaks[block] = Math.max(peaks[block]!, value);
    if (value > peak) {
      peak = value;
      peakAt = i;
    }
  }

  // The mix places frame f at sample round(f / fps × rate), within half a
  // sample of it; these invert that rounding.
  const frameAt = (sample: number) =>
    Math.min(frames - 1, Math.floor(((sample + 0.5) / MIX_RATE) * fps));
  const lastFrameBefore = (sample: number) =>
    Math.min(frames - 1, Math.ceil(((sample - 0.5) / MIX_RATE) * fps) - 1);
  const samples = (from: number, to: number): Span => [frameAt(from), lastFrameBefore(to)];
  const span = (from: number, to: number): Span => samples(from * size, bounds(to - 1)[1]);
  const speeches = measured
    .filter((one) => one.voice)
    .map((voice) => speech(voice, restBlocks, count));
  const leads = Array.from({ length: count }, (_, i) => {
    const values = speeches.flatMap((one) => (one.speaking[i] ? [one.lead[i]!] : []));
    const finite = values.filter(Number.isFinite);
    return finite.length === 0 ? Number.NaN : Math.min(...finite);
  });
  const ranOut = (one: Measured) =>
    Math.round((one.ready.track.start + one.ready.track.duration) * MIX_RATE) - one.end >= MIX_RATE;

  const loudness = integrated(mixSums, 0, total);
  const audible = (one: Measured) => one.end > one.first;
  return {
    ...(loudness === undefined ? {} : { loudness }),
    ...(peak > 0 ? { peak: { frame: frameAt(peakAt), db: round(dbfs(peak)) } } : {}),
    tracks: measured.map((one) => ({
      src: one.name,
      ...one.ready.track.at,
      voice: one.voice,
      ...(audible(one) ? { frames: samples(one.first, one.end) } : {}),
      ...(one.loudness === undefined ? {} : { loudness: one.loudness }),
      ...(one.peak > 0 ? { peak: round(dbfs(one.peak)) } : {}),
      ...(one.level === undefined ? {} : { gain: round(dbfs(one.level)) }),
      ...(ranOut(one) ? { ranOut: true } : {}),
    })),
    segments: segments.map((segment) => {
      const [first, last] = segment.frames;
      const from = Math.round((first / fps) * MIX_RATE);
      const to = Math.round(((last + 1) / fps) * MIX_RATE);
      const level = integrated(mixSums, from, to);
      const inside = range(Math.ceil(from / size), Math.ceil(to / size));
      const lead = median(inside.map((block) => leads[block]!).filter((v) => !Number.isNaN(v)));
      return {
        ...segment,
        ...(level === undefined ? {} : { loudness: level }),
        ...(lead === undefined ? {} : { voice: round(lead) }),
      };
    }),
    limiter: runs(count, (i) => cut(peaks[i]!) >= 1, 2).map(([from, to]) => ({
      frames: span(from, to),
      db: round(Math.max(...range(from, to).map((i) => cut(peaks[i]!)))),
    })),
    // Judged whenever something was heard, however quiet: the gate that
    // leaves a whisper without integrated loudness must not hide its gaps.
    silences: !measured.some(audible)
      ? []
      : runs(count, (i) => lufs(mixBlocks[i]!) < SILENT_LUFS, 0)
          .filter(([from, to]) => bounds(to - 1)[1] - from * size >= MIX_RATE)
          .map(([from, to]) => {
            // A track that stopped short of its clip within a block of the silence's start.
            const out = measured.find(
              (one) => audible(one) && ranOut(one) && Math.abs(one.end - from * size) <= size,
            );
            return { frames: span(from, to), ...(out === undefined ? {} : { after: out.name }) };
          }),
    findings: [
      ...speeches.flatMap((one) => buried(one, measured, span, bounds)),
      ...overloads(measured, peaks, count, span, bounds),
    ],
  };
}

/** Samples of `[from, to)` that `[start, end)` covers. */
function overlap(from: number, to: number, start: number, end: number): number {
  return Math.max(0, Math.min(to, end) - Math.max(from, start));
}

/**
 * Tells each track a voice or not, and the gain that levels it to its
 * `data-loudness`, from the track as written (`authored`), before its
 * gain: a scene that cuts a line short neither makes it too short to tell
 * nor changes its level. Matched by element: an uncut track is judged from
 * its own samples; a cut one decodes its authored first VOICE_SECONDS, or
 * all of it when it is levelled.
 */
function judgeTrack(authored: ReadyTrack[]) {
  const byMedia = new Map(authored.map((one) => [one.track.media, one]));
  return async (
    one: ReadyTrack,
    stereo: Float32Array,
  ): Promise<{ voice: boolean; level?: number }> => {
    const whole = byMedia.get(one.track.media);
    const target = one.track.loudness;
    let samples = stereo;
    if (
      whole !== undefined &&
      (whole.track.from !== one.track.from || whole.track.duration !== one.track.duration)
    ) {
      const duration =
        target === undefined ? Math.min(whole.track.duration, VOICE_SECONDS) : whole.track.duration;
      samples = await decodeTrack({ ...whole, track: { ...whole.track, duration } });
    }
    const level = target === undefined ? undefined : levelGain(target, samples);
    return { voice: isVoice(downmix(samples)), ...(level === undefined ? {} : { level }) };
  };
}

/** dB the limiter must take off a peak of `peak`. */
function cut(peak: number): number {
  return peak > LIMIT ? 20 * Math.log10(peak / LIMIT) : 0;
}

function dbfs(value: number): number {
  return 20 * Math.log10(value);
}

type Speech = { voice: Measured; speaking: boolean[]; lead: number[] };

/**
 * Blocks where `voice` speaks: its 400 ms level within 10 dB of its loud
 * level, and the block itself not silent, so a window reaching into a line
 * does not count before it starts. And its lead there over the sum of the
 * tracks that are not voices; two voices at once are a script problem, not
 * a mix one.
 */
function speech(voice: Measured, rest: Float64Array, count: number): Speech {
  const level = Array.from({ length: count }, (_, i) => lufs(momentary(voice.blocks, i)));
  const loud = percentile(
    level.filter((value) => value > -70),
    0.9,
  );
  return {
    voice,
    speaking: level.map(
      (value, i) => loud !== undefined && value >= loud - 10 && lufs(voice.blocks[i]!) >= loud - 20,
    ),
    lead: level.map((value, i) => value - lufs(momentary(rest, i))),
  };
}

/** `voice_buried`: a voice under 6 dB above the rest for 0.5 s of its speech. */
function buried(
  { voice, speaking, lead }: Speech,
  measured: Measured[],
  span: (from: number, to: number) => Span,
  bounds: (block: number) => [number, number],
): Finding[] {
  const others = measured.filter((one) => !one.voice);
  const isBuried = (i: number) => speaking[i]! && lead[i]! < VOICE_BURIED;
  // Pauses between sentences do not split a line that stays buried.
  return runs(speaking.length, isBuried, BRIDGE).flatMap(([from, to]) => {
    const blocks = range(from, to).filter(isBuried);
    if (blocks.length < PERSIST) return [];
    const leads = blocks.map((i) => lead[i]!).toSorted((a, b) => a - b);
    const by = median(leads)!;
    // Enough to bring the median to the target, and to lift all but a
    // finding's worth of blocks over the threshold.
    const needed = Math.max(VOICE_TARGET - by, VOICE_BURIED - leads[PERSIST - 1]!);
    // Every track in the 400 ms windows of those blocks.
    const playing = sounding(
      others,
      bounds(Math.max(0, from - 2))[0],
      bounds(Math.min(speaking.length, to + 2) - 1)[1],
    );
    const quieter = by >= 0 ? `only ${round(by)} dB louder than` : `${round(-by)} dB quieter than`;
    return [
      finding("voice_buried", {
        frames: span(from, to),
        ...voice.ready.track.at,
        message: `the voice in ${voice.label} is ${quieter} the other sound (${loudest(playing, blocks)}) while it speaks; under ${VOICE_BURIED} dB it competes with the words`,
        fix: `${lower(playing, 10 ** (-needed / 20))}, so the voice's median lead over the rest is ${VOICE_TARGET} dB; or raise the voice`,
      }),
    ];
  });
}

/** `mix_overload`: the summed tracks peak over 3 dB above the limiter's ceiling. */
function overloads(
  measured: Measured[],
  peaks: Float64Array,
  count: number,
  span: (from: number, to: number) => Span,
  bounds: (block: number) => [number, number],
): Finding[] {
  return runs(count, (i) => cut(peaks[i]!) > OVERLOAD_DB, 2).map(([from, to]) => {
    const blocks = range(from, to);
    const worst = Math.max(...blocks.map((i) => peaks[i]!));
    const playing = sounding(measured, bounds(from)[0], bounds(to - 1)[1]);
    return finding("mix_overload", {
      frames: span(from, to),
      ...playing.toSorted((a, b) => b.peak - a.peak)[0]!.ready.track.at,
      message: `the tracks playing here (${loudest(playing, blocks)}) sum to a peak of +${round(dbfs(worst))} dBFS; the limiter must cut ${round(cut(worst))} dB, which flattens the sound`,
      // One gain for every track in the sum scales the sum by it.
      fix: lower(playing, LIMIT / worst),
    });
  });
}

/** The tracks whose sound overlaps samples `[from, to)`. */
function sounding(tracks: Measured[], from: number, to: number): Measured[] {
  return tracks.filter((one) => overlap(from, to, one.first, one.end) > 0);
}

/** The tracks with a quarter or more of the energy in `blocks`, loudest first; at least the loudest. */
function loudest(tracks: Measured[], blocks: number[]): string {
  const power = tracks.map((one) => blocks.reduce((sum, i) => sum + one.blocks[i]!, 0));
  const total = power.reduce((sum, value) => sum + value, 0);
  const order = tracks.map((_, i) => i).sort((a, b) => power[b]! - power[a]!);
  return order
    .filter((i, k) => k === 0 || power[i]! >= 0.25 * total)
    .map((i) => tracks[i]!.label)
    .join(", ");
}

/**
 * One factor, rounded down so it is enough, for every track, so their sum
 * scales by it: "set a's data-volume to 0.28 (now 1)", or "multiply each
 * data-volume by 0.55: a to 1.38 (now 2.5), b to …". A data-volume of
 * points scales every point's gain.
 */
function lower(tracks: Measured[], scale: number): string {
  const factor = volume(scale);
  const to = (one: Measured) => {
    const points = one.ready.track.volume;
    if (points.length > 1) return `with every point's gain times ${factor}`;
    const gain = points[0]!.gain;
    return `to ${volume(gain * factor, 4)} (now ${gain})`;
  };
  if (tracks.length === 1) return `set ${tracks[0]!.label}'s data-volume ${to(tracks[0]!)}`;
  return `multiply each data-volume by ${factor}: ${tracks.map((one) => `${one.label} ${to(one)}`).join(", ")}`;
}

/** A volume as an agent writes it: `digits` significant digits, rounded down so the fix is enough. */
function volume(value: number, digits = 2): number {
  if (value <= 0) return 0;
  const step = 10 ** (Math.floor(Math.log10(value)) - digits + 1);
  return Number((Math.floor(value / step) * step).toPrecision(digits));
}

/** Runs `[from, to)` of indices where `test` holds, joined across gaps of up to `gap`. */
function runs(count: number, test: (i: number) => boolean, gap: number): [number, number][] {
  const found: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    if (!test(i)) continue;
    const last = found.at(-1);
    if (last !== undefined && i - last[1] <= gap) last[1] = i + 1;
    else found.push([i, i + 1]);
  }
  return found;
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);
}

function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function percentile(values: number[], p: number): number | undefined {
  if (values.length === 0) return undefined;
  return values.toSorted((a, b) => a - b)[Math.floor(p * (values.length - 1))];
}

/**
 * Mono at VOICE_RATE, from the first VOICE_SECONDS: the mean of each six
 * samples, a low-pass good enough for pitches under 400 Hz.
 */
function downmix(stereo: Float32Array): Float32Array {
  const factor = MIX_RATE / VOICE_RATE;
  const length = stereo.length >> 1;
  const out = new Float32Array(Math.min(Math.floor(length / factor), VOICE_SECONDS * VOICE_RATE));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let j = 0; j < factor; j++) {
      const at = 2 * (i * factor + j);
      sum += stereo[at]! + stereo[at + 1]!;
    }
    out[i] = sum / (2 * factor);
  }
  return out;
}
