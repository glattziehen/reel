// Timing findings over the whole sample sequence: read time per line of text,
// dead stretches, an empty first frame, and a long video without sound. The
// rules are in the plan (Checks: What the measured checks measure).

import type { MediaInfo } from "../runtime/index.ts";
import type { Rect } from "../runtime/probe.ts";
import type { ExtraFrame, FrameCheck, FrameRecord } from "./check.ts";
import { finding, type Finding, type Observation } from "./findings.ts";
import type { CheckContext } from "./layout.ts";
import { quote } from "./layout.ts";
import { decodePng } from "./png.ts";
import { countWords, px, rounded, textBlocks } from "./text.ts";

export type ReadData = {
  /** Readable text per element (mount and selector), with where it shows. */
  texts: { key: string; file: string; selector: string; text: string; rect: Rect }[];
};

export type StillData = {
  /** A `data-hold` element (or something inside a module whose host has it) shows on screen. */
  held: boolean;
};

/** Longest stretch without any pixel change, in seconds. */
const DEAD_STRETCH = 3;
/** A colour within this many levels per channel of frame 0's first pixel counts as the same colour. */
const SAME_COLOUR = 2;
/** At most this many frames between samples confirm one still stretch. */
const CONFIRM = 16;

/** Seconds a line needs on screen: 0.75 × (0.5 s + 0.3 s per word). */
export function readTime(words: number): number {
  return 0.75 * (0.5 + 0.3 * words);
}

/** `line_too_brief`, from geometry alone. */
export function readTimeCheck(context: CheckContext): FrameCheck<ReadData> {
  const canvas = { x: 0, y: 0, w: context.width, h: context.height };
  return {
    name: "read time",
    async frame(frame) {
      const elements = await frame.probe();
      const texts = textBlocks(elements, context.modules, canvas)
        .filter((block) => block.words.length > 0 && block.text !== "")
        .map((block) => ({
          key: `${block.module} ${block.selector}`,
          file: block.file,
          selector: block.selector,
          text: block.text,
          rect: rounded(block.rect),
        }));
      return { data: { texts } };
    },
    sequence: (frames) => briefLines(frames, context),
  };
}

/** `dead_stretch` and `first_frame_empty`, from the captures. */
export function stillnessCheck(context: CheckContext): FrameCheck<StillData> {
  return {
    name: "stillness",
    async frame(frame) {
      const elements = await frame.probe();
      // The marker counts while something it covers shows: not hidden, not off the canvas.
      const held = elements.some(
        (element) =>
          element.allows.hold &&
          element.visibility &&
          element.visible.w > 0 &&
          element.visible.h > 0 &&
          (element.paints.length > 0 || element.words.length > 0),
      );
      const observations: Observation[] = [];
      // The video's first frame is its poster and thumbnail; a chapter's first
      // frame is usually mid-transition, so only the root is judged.
      if (context.root && frame.t === 0 && frame.png !== undefined && singleColour(frame.png)) {
        observations.push({
          ...finding("first_frame_empty", {
            message:
              "frame 0 is a single colour: the video's first frame, its thumbnail, shows nothing",
            fix: "show something on the first frame: have the background or title visible at t = 0 instead of fading in from an empty frame",
          }),
          t: 0,
        });
      }
      return { observations, data: { held } };
    },
    refine: (frames) => between(stillRuns(frames.map(point)), context.fps),
    sequence: (frames, extra) => deadStretches(frames, extra),
  };
}

type Point = { t: number; hash: string; held: boolean; sampled: boolean };

function point(frame: FrameRecord<StillData>): Point {
  // A frame without data failed; treating it as held ends any stretch there.
  return { t: frame.t, hash: frame.hash, held: frame.data?.held ?? true, sampled: true };
}

/** Runs of equal, unheld points longer than `DEAD_STRETCH` from first to last. */
function stillRuns(points: Point[]): Point[][] {
  const runs: Point[][] = [];
  let run: Point[] = [];
  const close = () => {
    if (run.length > 1 && run.at(-1)!.t - run[0]!.t > DEAD_STRETCH + 1e-9) runs.push(run);
    run = [];
  };
  for (const one of points) {
    if (one.held) {
      close();
      continue;
    }
    if (run.length > 0 && run[0]!.hash !== one.hash) close();
    run.push(one);
  }
  close();
  return runs;
}

/**
 * Frames between the samples of each candidate stretch, off the sampling
 * phase: something that repeats with the sampling period (a pulse every
 * 0.25 s) looks still at every sample and moves between them. The frames a
 * third and two thirds of the way between consecutive samples, at most
 * `CONFIRM` per stretch, spread evenly.
 */
function between(runs: Point[][], fps: number): number[] {
  return runs.flatMap((run) => {
    // Thirds, not halves: a motion symmetric about the sampling phase (a sine
    // pulse) repeats itself at the midpoint.
    const mids = run.slice(1).flatMap((one, i) =>
      [1 / 3, 2 / 3].flatMap((part) => {
        const t = Math.round((run[i]!.t + (one.t - run[i]!.t) * part) * fps) / fps;
        return t > run[i]!.t + 1e-9 && t < one.t - 1e-9 ? [t] : [];
      }),
    );
    const step = Math.max(1, Math.ceil(mids.length / CONFIRM));
    return mids.filter((_, i) => i % step === 0);
  });
}

/**
 * Stretches with identical pixels and no visible `data-hold` lasting more
 * than `DEAD_STRETCH`, over the samples and the frames `between` captured
 * off the sampling phase. The span is bounded by captured frames, so the
 * stillness reported is certain.
 */
function deadStretches(frames: FrameRecord<StillData>[], extra: ExtraFrame[]): Observation[] {
  const points = [
    ...frames.map(point),
    ...extra.map((one) => ({ ...one, held: false, sampled: false })),
  ].sort((a, b) => a.t - b.t);
  return stillRuns(points).flatMap((run) => {
    const t0 = run[0]!.t;
    const t1 = run.at(-1)!.t;
    return run
      .filter((one) => one.sampled)
      .map((one) => ({
        ...finding("dead_stretch", {
          message: `nothing on screen changes for ${px(t1 - t0)} s (${px(t0)}–${px(t1)} s, also between the samples), longer than ${DEAD_STRETCH} s`,
          fix: "add motion in that stretch (a slow drift or scale on the background, a new element, a cut) or shorten it; put data-hold on the module or the held element if the stillness is meant",
        }),
        t: one.t,
      }));
  });
}

function singleColour(png: Buffer): boolean {
  const { data, channels } = decodePng(png);
  const first = [...data.subarray(0, Math.min(3, channels))];
  for (let at = 0; at < data.length; at += channels) {
    for (let channel = 0; channel < first.length; channel++) {
      if (Math.abs(data[at + channel]! - first[channel]!) > SAME_COLOUR) return false;
    }
  }
  return true;
}

/**
 * Each element's lines of text and how long each stays readable. A line
 * continues from sample to sample while the element shows text that equals
 * the last, contains it or lies within it once digits are ignored, so a
 * counter, a typewriter and a per-letter entrance or exit are each one line.
 * The samples bound when a line shows: it is visible from its first to its
 * last sample at least, and between the samples around those at most. A
 * line is reported only when even that longest extent is shorter than its
 * read time, so no line that might have been long enough is reported. The
 * first sample's frame 0 and the module's last frame bound the extent too;
 * a line at the edge of a `--range` is not judged.
 */
function briefLines(frames: FrameRecord<ReadData>[], context: CheckContext): Observation[] {
  const observations: Observation[] = [];
  const lastFrame = (context.total - 1) / context.fps;
  type Line = {
    start: number;
    end: number;
    text: string;
    longest: string;
    rect: Rect;
    file: string;
    selector: string;
  };
  const open = new Map<string, Line>();
  const close = (line: Line) => {
    const before =
      line.start === 0 ? (frames[0]!.t === 0 ? 0 : -Infinity) : frames[line.start - 1]!.t;
    const after =
      line.end === frames.length - 1
        ? Math.abs(frames[line.end]!.t - lastFrame) < 1e-9
          ? frames[line.end]!.t + 1 / context.fps
          : Infinity
        : frames[line.end + 1]!.t;
    // A failed sample next to the line leaves its extent unknown.
    if (line.start > 0 && frames[line.start - 1]!.data === undefined) return;
    if (line.end < frames.length - 1 && frames[line.end + 1]!.data === undefined) return;
    const words = countWords(line.longest);
    const needed = readTime(words);
    const longest = after - before;
    if (!(longest < needed - 1e-9)) return;
    const brief = finding("line_too_brief", {
      file: line.file,
      selector: line.selector,
      rect: line.rect,
      message: `"${quote(line.longest)}" is readable for at most ${(Math.floor(longest * 100 + 1e-6) / 100).toFixed(2)} s (seen from ${px(frames[line.start]!.t)} to ${px(frames[line.end]!.t)} s); ${words} word${words === 1 ? "" : "s"} need ${(Math.ceil(needed * 100 - 1e-9) / 100).toFixed(2)} s`,
      fix: `keep it on screen for at least ${px(needed / 0.75)} s (0.5 s + 0.3 s per word), or shorten it`,
    });
    // One observation per sample it shows on, so its span is the time it was seen.
    for (let index = line.start; index <= line.end; index++) {
      observations.push({ ...brief, t: frames[index]!.t });
    }
  };
  frames.forEach((frame, index) => {
    const seen = new Set<string>();
    for (const text of frame.data?.texts ?? []) {
      seen.add(text.key);
      const line = open.get(text.key);
      if (line !== undefined && line.end === index - 1 && sameLine(line.text, text.text)) {
        line.end = index;
        line.text = text.text;
        if (text.text.length > line.longest.length) line.longest = text.text;
        continue;
      }
      if (line !== undefined) close(line);
      open.set(text.key, {
        start: index,
        end: index,
        text: text.text,
        longest: text.text,
        rect: text.rect,
        file: text.file,
        selector: text.selector,
      });
    }
    for (const [key, line] of open) {
      if (!seen.has(key)) {
        close(line);
        open.delete(key);
      }
    }
  });
  for (const line of open.values()) close(line);
  return observations;
}

function sameLine(a: string, b: string): boolean {
  const x = a.replace(/\d+/g, "#");
  const y = b.replace(/\d+/g, "#");
  return x.includes(y) || y.includes(x);
}

/**
 * `silent_film` for the video itself (the root module) longer than 15 s
 * with no `<audio>` or `<video data-audio>` anywhere in it. A chapter checked
 * alone is not judged: its music is usually placed by the root.
 */
export function silentFilm(context: CheckContext, duration: number, media: MediaInfo[]): Finding[] {
  if (!context.root || duration <= 15 || media.some((one) => one.audio)) return [];
  return [
    finding("silent_film", {
      message: `the video is ${px(duration)} s long and has no audio: no <audio>, and no <video data-audio>`,
    }),
  ];
}
