// Timing findings over the whole sample sequence: read time per line of text,
// dead stretches, a mostly still video, an empty first frame, and a long video
// without sound. The rules are in the plan (Checks: What the measured checks
// measure).

import type { Rect } from "../runtime/probe.ts";
import type { ExtraFrame, FrameCheck, FrameRecord } from "./check.ts";
import { finding, type Finding, type Observation } from "./findings.ts";
import type { CheckContext } from "./layout.ts";
import { clipWindows } from "../runtime/frames.ts";
import { decodePng } from "./png.ts";
import { countWords, readSeconds } from "../lib/read.ts";
import { intersect, px, quote, rounded, textBlocks, type Located } from "./text.ts";

type ReadData = {
  /** Readable text per text block (by place), with where it shows. */
  texts: {
    place: string;
    /** The JSX line, without the clip and index `place` adds. */
    source: string;
    clipId: string | undefined;
    at: Located;
    text: string;
    rect: Rect;
  }[];
};

type StillData = {
  /** A `data-hold` element, or something inside one, shows on screen. */
  held: boolean;
};

/** Longest stretch without any pixel change, in seconds. */
const DEAD_STRETCH = 3;
/** A colour within this many levels per channel of frame 0's first pixel counts as the same colour. */
const SAME_COLOUR = 2;
/** At most this many frames per offset in `PARTS` confirm one still stretch. */
const PER_PART = 6;
/** At most this many pairs of equal samples are looked between to confirm how still the video is. */
const CONFIRM_PAIRS = 8;
/** Spreads the pair chosen in each stratum over the stratum's positions. */
const GOLDEN = 0.618034;
/** Above this share of the video unchanged between neighbouring captures, it is `mostly_still`. */
const MOSTLY_STILL = 0.4;
/** A video longer than this, in seconds, with no sound is `silent_film`. */
const SILENT_FILM = 15;

/** A line must show for this share of its read time. */
const READ_SHARE = 0.75;

/** `line_too_brief`, from geometry alone. */
export function readTimeCheck(context: CheckContext): FrameCheck<ReadData> {
  const canvas = { x: 0, y: 0, w: context.width, h: context.height };
  return {
    name: "read time",
    async frame(frame) {
      const elements = await frame.probe();
      const texts = textBlocks(elements, canvas)
        .filter((block) => block.words.length > 0 && block.text !== "")
        .map((block) => ({
          place: block.place,
          source: elements[block.root]!.source,
          clipId: block.clipId,
          at: block.at,
          text: block.text,
          rect: rounded(block.rect),
        }));
      return { data: { texts } };
    },
    sequence: (frames) => briefLines(frames, context),
  };
}

/** `dead_stretch`, `mostly_still` and `first_frame_empty`, from the captures. */
export function stillnessCheck(context: CheckContext): FrameCheck<StillData> {
  const canvas = { x: 0, y: 0, w: context.width, h: context.height };
  // Frames to capture between samples: for `dead_stretch`, and for `mostly_still` when it judges.
  const wanted = (frames: FrameRecord<StillData>[]) => ({
    dead: between(stillRuns(frames.map(point), context.fps)),
    still: judgesVideo(frames, context) ? pairsBetween(frames) : undefined,
  });
  return {
    name: "stillness",
    async frame(frame) {
      const elements = await frame.probe();
      // The marker counts while something it covers shows: not hidden, not off the canvas.
      const held = elements.some((element) => {
        if (!element.allows.hold || !element.visibility) return false;
        const boxShows = element.visible.w > 0 && element.visible.h > 0;
        // Text counts where its ink shows, not its box: ink pushed out of a clip shows nothing.
        const inkShows = element.words.some((word) => {
          const shown = intersect(intersect(word.ink, element.clipping ?? word.ink), canvas);
          return shown.w > 0 && shown.h > 0;
        });
        return (boxShows && element.paints.length > 0) || inkShows;
      });
      const observations: Observation[] = [];
      // The video's first frame is its poster and thumbnail; a clip's first
      // frame is usually mid-transition, so only the video is judged.
      if (
        context.video &&
        frame.frame === 0 &&
        (await singleColour(await frame.view.screenshot(frame.signal)))
      ) {
        observations.push({
          ...finding("first_frame_empty", {
            message:
              "frame 0 is a single colour: the video's first frame, its thumbnail, shows nothing",
            fix: "show something on the first frame: have the background or title visible at frame 0 instead of fading in from an empty frame",
          }),
          frame: 0,
        });
      }
      return { observations, data: { held } };
    },
    // Hand-picked frames (--at) say nothing of the frames between them.
    refine: (frames) => {
      if (context.exact) return [];
      const { dead, still } = wanted(frames);
      return [...new Set([...dead, ...(still ?? [])])].sort((a, b) => a - b);
    },
    // Each rule reads only the frames it asked for, so a `data-hold`, which
    // changes what `dead_stretch` asks for, cannot change `mostly_still`.
    sequence: (frames, extra) => {
      if (context.exact) return [];
      const own = (asked: number[]) => {
        const set = new Set(asked);
        return extra.filter((one) => set.has(one.frame));
      };
      const { dead, still } = wanted(frames);
      return [
        ...deadStretches(frames, own(dead), context),
        ...(still === undefined ? [] : mostlyStill(frames, own(still), context)),
      ];
    },
  };
}

type Point = { frame: number; hash: string; held: boolean; sampled: boolean };

function point(record: FrameRecord<StillData>): Point {
  // A frame without data failed; treating it as held ends any stretch there.
  return {
    frame: record.frame,
    hash: record.hash,
    held: record.data?.held ?? true,
    sampled: true,
  };
}

/** Runs of equal, unheld points longer than `DEAD_STRETCH` from first to last. */
function stillRuns(points: Point[], fps: number): Point[][] {
  const runs: Point[][] = [];
  let run: Point[] = [];
  const close = () => {
    if (run.length > 1 && (run.at(-1)!.frame - run[0]!.frame) / fps > DEAD_STRETCH + 1e-9) {
      runs.push(run);
    }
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
 * How far between two samples the frames that confirm stillness lie.
 * Thirds, for a motion symmetric about the sampling phase (a sine pulse
 * repeats itself at the midpoint), and the midpoint, for one that moves only
 * there: motion that repeats with the sampling period, or with half of it,
 * looks still at the samples and at one midpoint alike. Quarters, for one
 * that moves only at its own midpoint and repeats with half the sampling
 * period: a blink four times a second, between samples two a second apart.
 */
const PARTS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4];

/** The frame `part` of the way from `a` to `b`, when one lies strictly between them. */
function partway(a: number, b: number, part: number): number[] {
  const frame = Math.round(a + (b - a) * part);
  return frame > a && frame < b ? [frame] : [];
}

/**
 * Frames between the samples of each candidate stretch, off the sampling
 * phase: something that repeats with the sampling period (a pulse every
 * 0.25 s) looks still at every sample and moves between them. The frames at
 * each of `PARTS` between consecutive samples, at most `PER_PART` per part
 * and stretch, spread over the stretch, so a long one keeps its midpoints as
 * well as its thirds.
 */
function between(runs: Point[][]): number[] {
  return runs.flatMap((run) =>
    [
      ...new Set(
        PARTS.flatMap((part) =>
          spread(
            run.slice(1).flatMap((one, i) => partway(run[i]!.frame, one.frame, part)),
            PER_PART,
          ),
        ),
      ),
    ].sort((x, y) => x - y),
  );
}

/**
 * At most `count` of `items`, one from each of `count` equal strata, at a
 * position that varies from stratum to stratum: a fixed one can fall on
 * every resting interval of a motion that recurs every other interval.
 */
function spread<T>(items: T[], count: number): T[] {
  const step = Math.max(1, Math.ceil(items.length / count));
  return items.filter(
    (_, i) => i % step === Math.floor(((Math.floor(i / step) * GOLDEN) % 1) * step),
  );
}

/**
 * Stretches with identical pixels and no visible `data-hold` lasting more
 * than `DEAD_STRETCH`, over the samples and the frames `between` captured
 * off the sampling phase. The span is bounded by captured frames, so the
 * stillness reported is certain.
 */
function deadStretches(
  frames: FrameRecord<StillData>[],
  extra: ExtraFrame[],
  { fps, first: offset }: CheckContext,
): Observation[] {
  const points = [
    ...frames.map(point),
    // A frame whose capture failed may have changed: it ends a stretch, as a held one does.
    ...extra.map((one) => ({
      frame: one.frame,
      hash: one.hash ?? "",
      held: one.hash === undefined,
      sampled: false,
    })),
  ].sort((a, b) => a.frame - b.frame);
  return stillRuns(points, fps).flatMap((run) => {
    const first = run[0]!.frame;
    const last = run.at(-1)!.frame;
    return run
      .filter((one) => one.sampled)
      .map((one) => ({
        ...finding("dead_stretch", {
          message: `nothing on screen changes for ${px((last - first) / fps)} s (f${first - offset}–f${last - offset}, on every frame checked there, samples and frames between them), longer than ${DEAD_STRETCH} s`,
          fix: "add motion in that stretch (a slow drift or scale on the scene, a new element entering) or shorten it",
        }),
        frame: one.frame,
      }));
  });
}

/** `mostly_still` judges the whole video: not a `--scene`, nor a `--range` that leaves some out. */
function judgesVideo(frames: FrameRecord<StillData>[], context: CheckContext): boolean {
  return (
    context.video &&
    frames.length > 1 &&
    frames[0]!.frame === context.first &&
    frames.at(-1)!.frame === context.end - 1
  );
}

/**
 * Frames between neighbouring samples with equal pixels and frames left
 * unseen between them, for at most `CONFIRM_PAIRS` such pairs spread over
 * the video. A video that changes between every two samples needs none.
 */
function pairsBetween(frames: FrameRecord<StillData>[]): number[] {
  const pairs = frames
    .slice(1)
    .map((one, i) => [frames[i]!, one] as const)
    .filter(([a, b]) => a.hash === b.hash && b.frame - a.frame > 1);
  return spread(pairs, CONFIRM_PAIRS).flatMap(([a, b]) => [
    ...new Set(PARTS.flatMap((part) => partway(a.frame, b.frame, part))),
  ]);
}

/**
 * `mostly_still`: the share of the video whose frames show no change, from
 * the captures: the frames between two neighbouring samples with equal
 * pixels count as still, the others as moving. Adjacent equal samples are
 * known still. Frames captured between two equal samples confirm them
 * (all equal too) or refute them; equal pairs nobody looked between count
 * as still in the share the confirmed ones hold. A cut or a stepped value counts its whole sample interval as
 * moving, so the share leans low. `data-hold` does not count: it excuses a
 * stretch, and this judges the whole video.
 */
function mostlyStill(
  frames: FrameRecord<StillData>[],
  extra: ExtraFrame[],
  context: CheckContext,
): Observation[] {
  let known = 0;
  let confirmed = 0;
  let refuted = 0;
  let unconfirmed = 0;
  for (let i = 1; i < frames.length; i++) {
    const [a, b] = [frames[i - 1]!, frames[i]!];
    // A failed sample is unknown: the frames on either side of it count as moving.
    if (a.data === undefined || b.data === undefined || a.hash !== b.hash) continue;
    const length = b.frame - a.frame;
    const inside = extra.filter((one) => one.frame > a.frame && one.frame < b.frame);
    if (length === 1) known += 1;
    else if (inside.length === 0) unconfirmed += length;
    else if (inside.every((one) => one.hash === a.hash)) confirmed += length;
    else refuted += length;
  }
  const looked = confirmed + refuted;
  const still =
    known + confirmed + (looked === 0 ? unconfirmed : (unconfirmed * confirmed) / looked);
  const span = frames.at(-1)!.frame - frames[0]!.frame;
  const share = still / span;
  // A short video still for under `DEAD_STRETCH` in all is a sting, not a slideshow.
  if (!(share > MOSTLY_STILL) || !(still / context.fps > DEAD_STRETCH)) return [];
  const percent = Math.round(share * 100);
  const message = `the picture does not change for ${percent}% of the video (${px(still / context.fps)} s of ${px(span / context.fps)} s), more than ${MOSTLY_STILL * 100}%: it plays like a slideshow. This is a warning: if the user asked for a still look, keep it and tell them`;
  // One observation per sample, so the span is the whole video.
  return frames.map((one) => ({
    ...finding("mostly_still", {
      message,
      fix: "keep something moving in every scene: enter elements in turn with appear(), give each scene a slow drift or push-in, interpolate values instead of stepping them, and join scenes with a transition",
    }),
    frame: one.frame,
  }));
}

async function singleColour(png: Buffer): Promise<boolean> {
  const { data, channels } = await decodePng(png);
  const first = [...data.subarray(0, Math.min(3, channels))];
  for (let at = 0; at < data.length; at += channels) {
    for (let channel = 0; channel < first.length; channel++) {
      if (Math.abs(data[at + channel]! - first[channel]!) > SAME_COLOUR) return false;
    }
  }
  return true;
}

/**
 * Each text block's lines of text and how long each stays readable. A line
 * continues from sample to sample while the block shows text that equals
 * the last, contains it or lies within it once digits are ignored, so a
 * counter, a typewriter and a per-letter entrance or exit are each one line.
 * The samples bound when a line shows: it is visible from its first to its
 * last sample at least, and between the samples around those at most. A
 * line is reported only when even that longest extent is shorter than its
 * read time, so no line that might have been long enough is reported. The
 * video's first and last frames bound the extent too, and inside the checked
 * frames the windows of the clips the line was seen in; a line at the edge
 * of a `--range` or `--scene` that is not the video's is not judged. A cut to another clip from the
 * same JSX line that shows the same text in place continues the line.
 */
function briefLines(frames: FrameRecord<ReadData>[], context: CheckContext): Observation[] {
  const observations: Observation[] = [];
  const { fps } = context;
  const windows = clipWindows(context.clips, context.frames);
  type Line = {
    place: string;
    source: string;
    start: number;
    end: number;
    text: string;
    longest: string;
    rect: Rect;
    /** Where it was last seen, for a cut that carries it to another clip. */
    lastRect: Rect;
    at: Located;
    /** The frames its clips show: it cannot show outside them. */
    first: number;
    last: number;
  };
  const open = new Map<string, Line>();
  const close = (line: Line) => {
    // Frames: the line shows at least from `frames[start]` to `frames[end]`, at most from `before` to `after` (exclusive).
    // Past the first or last sample only the video's own edges, and its
    // clips', bound it: a line at the edge of a `--range` or `--scene` may
    // show on beyond it.
    // A clip's edge bounds it only inside the checked frames, where a cut
    // that carries it to another clip would have been seen.
    const before = Math.max(
      line.start === 0 ? (frames[0]!.frame === 0 ? -1 : -Infinity) : frames[line.start - 1]!.frame,
      line.first > context.first ? line.first - 1 : -Infinity,
    );
    const after = Math.min(
      line.end === frames.length - 1
        ? frames[line.end]!.frame === context.frames - 1
          ? context.frames
          : Infinity
        : frames[line.end + 1]!.frame,
      line.last + 1 < context.end ? line.last + 1 : Infinity,
    );
    // A failed sample next to the line leaves its extent unknown.
    if (line.start > 0 && frames[line.start - 1]!.data === undefined) return;
    if (line.end < frames.length - 1 && frames[line.end + 1]!.data === undefined) return;
    const words = countWords(line.longest);
    const needed = READ_SHARE * readSeconds(words);
    // Frames strictly between `before` and `after` can show it.
    const longest = (after - before - 1) / fps;
    if (!(longest < needed - 1e-9)) return;
    const brief = finding("line_too_brief", {
      ...line.at,
      rect: line.rect,
      message: `"${quote(line.longest)}" is readable for at most ${(Math.floor(longest * 100 + 1e-6) / 100).toFixed(2)} s (seen from f${frames[line.start]!.frame - context.first} to f${frames[line.end]!.frame - context.first}); ${words} word${words === 1 ? "" : "s"} need ${(Math.ceil(needed * 100 - 1e-9) / 100).toFixed(2)} s`,
      fix: `keep it on screen for at least ${Math.ceil((needed / READ_SHARE) * fps)} frames (0.5 s + 0.3 s per word), or shorten it`,
    });
    // One observation per sample it shows on, so its span is the frames it was seen.
    for (let index = line.start; index <= line.end; index++) {
      observations.push({
        ...brief,
        frame: frames[index]!.frame,
        place: `${line.place}@${line.start}`,
      });
    }
  };
  type Text = ReadData["texts"][number];
  const extend = (line: Line, text: Text, index: number) => {
    line.end = index;
    line.text = text.text;
    if (text.text.length > line.longest.length) line.longest = text.text;
    line.lastRect = text.rect;
    const window = text.clipId === undefined ? undefined : windows.get(text.clipId);
    line.first = Math.min(line.first, window?.first ?? -Infinity);
    line.last = Math.max(line.last, window === undefined ? Infinity : window.end - 1);
  };
  frames.forEach((frame, index) => {
    const texts = frame.data?.texts ?? [];
    const seen = new Set<string>();
    const rest: Text[] = [];
    // First each block that goes on where it was.
    for (const text of texts) {
      seen.add(text.place);
      const line = open.get(text.place);
      if (line !== undefined && line.end === index - 1 && sameLine(line.text, text.text)) {
        extend(line, text, index);
      } else {
        rest.push(text);
      }
    }
    for (const text of rest) {
      const line = open.get(text.place);
      if (line !== undefined && line.end < index) {
        close(line);
        open.delete(text.place);
      }
      // A cut to another clip rendered from the same JSX line, showing the
      // same text where it was, continues the line: one caption across clips.
      const carried = [...open].find(
        ([key, one]) =>
          !seen.has(key) &&
          one.source === text.source &&
          one.end === index - 1 &&
          sameLine(one.text, text.text) &&
          intersect(one.lastRect, text.rect).w > 0 &&
          intersect(one.lastRect, text.rect).h > 0,
      );
      if (carried !== undefined) {
        open.delete(carried[0]);
        open.set(text.place, carried[1]);
        extend(carried[1], text, index);
        continue;
      }
      const window = text.clipId === undefined ? undefined : windows.get(text.clipId);
      open.set(text.place, {
        place: text.place,
        source: text.source,
        start: index,
        end: index,
        text: text.text,
        longest: text.text,
        rect: text.rect,
        lastRect: text.rect,
        at: text.at,
        first: window?.first ?? -Infinity,
        last: window === undefined ? Infinity : window.end - 1,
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
 * `silent_film` for the whole video longer than `SILENT_FILM` seconds with
 * no `<audio>` and no unmuted `<video>`. A clip checked alone with `--scene`
 * is not judged: its music is usually placed around it.
 */
export function silentFilm(context: CheckContext): Finding[] {
  const seconds = (context.end - context.first) / context.fps;
  if (!context.video || seconds <= SILENT_FILM || context.audio) return [];
  return [
    finding("silent_film", {
      message: `the video is ${px(seconds)} s long and has no audio: no <audio>, and no <video> without muted`,
    }),
  ];
}
