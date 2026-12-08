// Layout findings over the probe of each sampled frame: text overflow,
// overlap, canvas bounds and text size. They read geometry only. Contrast
// and occlusion, which need pixels, are in src/checks/contrast.ts.
// Decisions are in the plan (Checks: What the measured checks measure).

import type { ClipInfo } from "../runtime/index.ts";
import { MIN_TEXT } from "../runtime/fit.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
import type { FrameCheck } from "./check.ts";
import { finding, type Code, type Observation } from "./findings.ts";
import {
  area,
  intersect,
  places,
  px,
  quote,
  rounded,
  textBlocks,
  union,
  type Located,
  type TextBlock,
  type Word,
} from "./text.ts";

/** What the measured checks know about the checked video. */
export type CheckContext = {
  width: number;
  height: number;
  fps: number;
  /** The checked frames `[first, end)` of the video: all of it, or the `--scene` clip's. */
  first: number;
  end: number;
  /** The video's length in frames. */
  frames: number;
  clips: ClipInfo[];
  /** The whole video is checked, not one clip with `--scene`. */
  video: boolean;
  /** The frames were given with `--at`: hand-picked, they say nothing of the frames between. */
  exact: boolean;
  /** Something in the tree is in the mix: an `<audio>`, or a `<video>` without `muted`. */
  audio: boolean;
};

/**
 * A finding at one sample, with the elements it is about (`subjects`, their
 * places), so motion can be told from rest.
 */
export type Candidate = Observation & { subjects: string[] };

export type LayoutData = {
  /** Each text block's and painting element's geometry, opacity, size and filters, keyed by place. */
  states: Record<string, string>;
  candidates: Candidate[];
};

/**
 * A finding whose elements are moving at every sample of its span (their
 * ink, opacity, size or filters differ from the samples beside it) is an
 * entrance, exit or other transition, and is reported only when it lasts
 * this long, in seconds. At rest the catalog's persistence applies.
 */
const MOVING_PERSIST = 1.5;

/** Text at least this large (fraction of the short side) needs contrast 3 instead of 4.5. */
export const LARGE_TEXT = 0.04;

/**
 * Two ink boxes overlap when they share this fraction of the smaller one's
 * height, both ways. Ink boxes are word bounds, not glyphs: display type at
 * `line-height: 0.78` puts one line's descender boxes a sixth of a line into
 * the next line's ascender boxes without a glyph touching; `0.53` puts them
 * nearly half a line in.
 */
const OVERLAP = 1 / 3;

type Add = (
  code: Code,
  subjects: string[],
  place: string,
  fields: Parameters<typeof finding>[1],
) => void;

/** Collects candidates at sampled `frame`. */
export function collector(frame: number, into: Candidate[]): Add {
  return (code, subjects, place, fields) =>
    into.push({ ...finding(code, fields), frame, place, subjects });
}

/**
 * Every text block's and painting element's state at one frame, by place,
 * computed once per probe: layout's subjects are blocks,
 * contrast's also the boxes that cover text, and all must tell motion from
 * rest the same way.
 */
export function frameStates(
  elements: ProbedElement[],
  blocks: TextBlock[],
): Record<string, string> {
  const cached = stateCache.get(elements);
  if (cached !== undefined) return cached;
  const where = places(elements);
  const states: Record<string, string> = {};
  elements.forEach((element, index) => {
    if (element.paints.length === 0) return;
    states[where[index]!] = JSON.stringify([
      rounded(element.rect),
      Math.round(element.opacity * 50),
      element.filter,
    ]);
  });
  // A block's state, ink included, wins over its root's box.
  for (const block of blocks) states[block.place] = blockState(block);
  stateCache.set(elements, states);
  return states;
}

const stateCache = new WeakMap<ProbedElement[], Record<string, string>>();

export function layoutCheck(context: CheckContext): FrameCheck<LayoutData> {
  const canvas = { x: 0, y: 0, w: context.width, h: context.height };
  const short = Math.min(context.width, context.height);
  const windows = transitionWindows(context.clips);
  return {
    name: "layout",
    async frame(frame) {
      const elements = await frame.probe();
      const blocks = textBlocks(elements, canvas);
      const candidates: Candidate[] = [];
      const add = collector(frame.frame, candidates);
      const readable = blocks.filter((block) => block.words.length > 0);
      for (const block of readable) {
        overflow(block, elements, add);
        outOfCanvas(block, elements, canvas, add);
        tooSmall(block, short, add);
      }
      overlaps(elements, readable, (a, b) => inTransition(windows, frame.frame, a, b), add);
      return { data: { states: frameStates(elements, blocks), candidates } };
    },
    sequence: (frames) => settle(frames, context.fps),
  };
}

/** Ink, opacity, size and filters, rounded, so that equal strings mean the block did not move. */
function blockState(block: TextBlock): string {
  const all = union(block.all.map((word) => word.ink)) ?? block.rect;
  // What clipping leaves of it too: a wipe moves the edge, not the text.
  const shown = union(block.all.map((word) => word.shown)) ?? block.rect;
  return JSON.stringify([
    rounded(all),
    rounded(shown),
    block.all.length,
    Math.round(block.opacity * 50),
    Math.round(block.fontSize * 10),
    block.filter,
  ]);
}

/** `src/scenes/intro.tsx:9`, for messages that name a second element. */
export function lineOf(at: Located): string {
  return at.file === undefined
    ? "the stage"
    : `${at.file}${at.line === undefined ? "" : `:${at.line}`}`;
}

/**
 * Text that spills out of its own padding box where nothing clips it. Text
 * an `overflow` or clip path cuts (a marquee, a scrolling list, an
 * ellipsis) is cut on purpose and is not judged, nor is text inside a
 * displaced inline span (a word scaled up for emphasis, a badge nudged up
 * with `position: relative`): its offset, not layout, places it.
 */
function overflow(block: TextBlock, elements: ProbedElement[], add: Add): void {
  const cut = block.opaque.some((word) => spills(word, elements[word.element]!.clipping));
  if (cut) return;
  // The root is an ancestor of every word's element: the walk ends there.
  const displaced = (index: number | null): boolean =>
    index !== null &&
    index !== block.root &&
    (elements[index]!.displaced || displaced(elements[index]!.parent));
  const box = elements[block.root]!.padding;
  const out = block.opaque.filter(
    (word) => !word.allows.overflow && !displaced(word.element) && spills(word, box),
  );
  if (out.length === 0) return;
  const most = Math.max(
    ...out.map((word) => {
      const { side, down } = reach(word, box);
      return Math.max(side, down);
    }),
  );
  add("text_overflow", [block.place], block.place, {
    ...block.at,
    rect: rounded(union(out.map((word) => word.ink))!),
    message: `"${quote(block.text)}" runs ${px(most)} px past its ${px(box.w)}×${px(box.h)} px box`,
    fix: "add data-fit to the element, which shrinks its text until it fits, down to the minimum text size; if it has data-fit and still spills: give the box room (remove a fixed width or height, or enlarge it) or shorten the text; add data-allow-overflow if the spill is meant",
  });
}

/**
 * How far a word reaches out of `box`: sideways its content area, the
 * advance widths layout gives it, so an italic's overhang (ink past the
 * advance) counts in no box sized to its text; above and below its ink.
 */
function reach(word: Word, box: Rect): { side: number; down: number } {
  return {
    side: Math.max(0, box.x - word.box.x, word.box.x + word.box.w - (box.x + box.w)),
    down: Math.max(0, box.y - word.ink.y, word.ink.y + word.ink.h - (box.y + box.h)),
  };
}

/**
 * Whether a word reaches out of `box` beyond what layout does on purpose:
 * sideways 5% of the size (at least 1 px; rotated boxes are axis-aligned
 * bounds), above and below 0.3 em: descenders and accents hang that far out
 * of a box set with a line height under 1, while a box too small for its
 * text spills by a line.
 */
function spills(word: Word, box: Rect): boolean {
  const { side, down } = reach(word, box);
  return side > Math.max(1, word.size * 0.05) || down > Math.max(1, word.size * 0.3);
}

/**
 * Text partly outside the canvas, after its clipping: a ticker inside a
 * centred bar is inside, and a word clipped out of sight is nowhere.
 */
function outOfCanvas(block: TextBlock, elements: ProbedElement[], canvas: Rect, add: Add): void {
  const outside = (word: Word) => {
    const kept = intersect(word.ink, elements[word.element]!.clipping);
    return kept.w > 0 && kept.h > 0 ? beyond(kept, canvas) : 0;
  };
  const out = block.opaque.filter(
    (word) => !word.allows.overflow && outside(word) > Math.max(1, word.ink.h * 0.1),
  );
  if (out.length === 0) return;
  add("out_of_canvas", [block.place], block.place, {
    ...block.at,
    rect: rounded(union(out.map((word) => word.ink))!),
    message: `"${quote(block.text)}" reaches ${px(Math.max(...out.map(outside)))} px outside the ${canvas.w}×${canvas.h} canvas`,
    fix: "move the text inside the canvas, or make it smaller; add data-allow-overflow if it is meant to run off the edge",
  });
}

function tooSmall(block: TextBlock, short: number, add: Add): void {
  const minimum = short * MIN_TEXT;
  if (block.fontSize >= minimum) return;
  const small = block.words.filter((word) => word.size < minimum);
  add("text_too_small", [block.place], block.place, {
    ...block.at,
    rect: rounded(union(small.map((word) => word.shown))!),
    message: `font size ${px(block.fontSize)} px on screen, minimum ${px(minimum)} px (${MIN_TEXT} × the frame's short side) for "${quote(block.text)}"`,
    fix: `raise the font size to at least ${Math.ceil(minimum)} px as it shows on screen, after any scale or perspective on the text or its ancestors`,
  });
}

/** Whether two ink boxes overlap by `OVERLAP` of the smaller height or more, both ways. */
function inkOverlap(one: Rect, two: Rect): Rect | undefined {
  const both = intersect(one, two);
  const least = Math.min(one.h, two.h) * OVERLAP;
  return both.w >= least && both.h >= least && both.w > 0 && both.h > 0 ? both : undefined;
}

/**
 * Whether two words of one block sit on different lines: their content
 * areas start and end a third of a line or more apart. Lines set at half
 * their font size are still a quarter of a content area apart; words of
 * two sizes on one line share a baseline, so their content areas end
 * close together though they start apart.
 */
function differentLines(one: Word, two: Word): boolean {
  const third = Math.min(one.box.h, two.box.h) / 3;
  return (
    Math.abs(one.box.y - two.box.y) > third &&
    Math.abs(one.box.y + one.box.h - (two.box.y + two.box.h)) > third
  );
}

/**
 * Ink of two different text blocks that overlaps, and ink of two lines of
 * one block (leading set tighter than the glyphs). Words of one line touch
 * by design (kerning, per-letter spans) and are not compared.
 */
function overlaps(
  elements: ProbedElement[],
  blocks: TextBlock[],
  crossing: (a: string | undefined, b: string | undefined) => boolean,
  add: Add,
): void {
  const usable = (block: TextBlock) => block.words.filter((word) => !word.allows.overlap);
  for (const block of blocks) {
    const words = usable(block);
    const hits: Rect[] = [];
    for (let i = 0; i < words.length; i++) {
      for (let j = i + 1; j < words.length; j++) {
        if (!differentLines(words[i]!, words[j]!)) continue;
        const hit = inkOverlap(words[i]!.shown, words[j]!.shown);
        if (hit !== undefined) hits.push(hit);
      }
    }
    if (hits.length === 0) continue;
    add("text_overlap", [block.place], block.place, {
      ...block.at,
      rect: rounded(union(hits)!),
      message: `the lines of "${quote(block.text)}" overlap each other: the line height is less than the glyphs need`,
      fix: "raise line-height until the glyphs of one line clear the next; add data-allow-overlap if the lines are meant to touch",
    });
  }
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i]!;
      const b = blocks[j]!;
      if (area(intersect(a.rect, b.rect)) === 0 || crossing(a.clipId, b.clipId)) continue;
      const hits: Rect[] = [];
      for (const one of usable(a)) {
        for (const two of usable(b)) {
          const hit = inkOverlap(one.shown, two.shown);
          if (hit !== undefined) hits.push(hit);
        }
      }
      if (hits.length === 0) continue;
      // The block that paints later (the probe's paint order) is the subject; the other is named.
      const [top, under] = elements[a.root]!.z > elements[b.root]!.z ? [a, b] : [b, a];
      // Keyed by the pair: the same text over another label is another finding.
      add("text_overlap", [top.place, under.place], `${top.place}|${under.place}`, {
        ...top.at,
        rect: rounded(union(hits)!),
        message: `"${quote(top.text)}" overlaps "${quote(under.text)}" (${lineOf(under.at)})`,
        fix: "move one of the two texts, or shorten or shrink one so they no longer meet; add data-allow-overlap to either if the overlap is meant",
      });
    }
  }
}

/** How far `rect` reaches outside `box`, in pixels, on its worst side. */
function beyond(rect: Rect, box: Rect): number {
  return Math.max(
    0,
    box.x - rect.x,
    box.y - rect.y,
    rect.x + rect.w - (box.x + box.w),
    rect.y + rect.h - (box.y + box.h),
  );
}

/**
 * A transition (`enter`): the frames `[from, to)` two clips of a montage
 * share, and the clips inside each of the two (by `ClipInfo.id`).
 */
export type Transition = { from: number; to: number; before: Set<string>; after: Set<string> };

/** Every transition window, with the clips inside each of the two sides. */
export function transitionWindows(clips: ClipInfo[]): Transition[] {
  const subtree = (id: string): Set<string> => {
    const ids = new Set([id]);
    // Parents come before children.
    for (const clip of clips) {
      if (clip.parentId !== null && ids.has(clip.parentId)) ids.add(clip.id);
    }
    return ids;
  };
  return clips.flatMap((clip, index) => {
    if (clip.overlap <= 0) return [];
    const end = clip.start + clip.overlap;
    const previous = clips
      .slice(0, index)
      .findLast((one) => one.parentId === clip.parentId && one.start + one.frames === end);
    if (previous === undefined) return [];
    return [{ from: clip.start, to: end, before: subtree(previous.id), after: subtree(clip.id) }];
  });
}

/** Whether clips `a` and `b` sit on the two sides of a transition that shows at `frame`. */
export function inTransition(
  windows: Transition[],
  frame: number,
  a: string | undefined,
  b: string | undefined,
): boolean {
  if (a === undefined || b === undefined) return false;
  return windows.some(
    (window) =>
      frame >= window.from &&
      frame < window.to &&
      ((window.before.has(a) && window.after.has(b)) ||
        (window.before.has(b) && window.after.has(a))),
  );
}

/** Whether clip `id` is on either side of a transition that shows at `frame`. */
export function inAnyTransition(
  windows: Transition[],
  frame: number,
  id: string | undefined,
): boolean {
  if (id === undefined) return false;
  return windows.some(
    (window) =>
      frame >= window.from && frame < window.to && (window.before.has(id) || window.after.has(id)),
  );
}

/**
 * Turns per-sample candidates into observations. Candidates of one finding
 * (code and place) on consecutive samples form a run. A run is kept when, at
 * one of its samples or more, every element it is about is at rest: its
 * state equals its state at a neighbouring sample, or no neighbouring
 * sample shows it. A run whose elements move at every sample is a
 * transition, kept only when it lasts `MOVING_PERSIST`.
 */
export function settle(frames: { frame: number; data?: LayoutData }[], fps: number): Observation[] {
  const runs = new Map<string, { index: number; candidate: Candidate }[][]>();
  frames.forEach((frame, index) => {
    for (const candidate of frame.data?.candidates ?? []) {
      const key = JSON.stringify([candidate.code, candidate.place]);
      const list = runs.get(key) ?? [];
      const previous = list.at(-1)?.at(-1);
      if (previous !== undefined && previous.index >= index - 1) {
        list.at(-1)!.push({ index, candidate });
      } else list.push([{ index, candidate }]);
      runs.set(key, list);
    }
  });
  const atRest = (subject: string, index: number): boolean => {
    const state = frames[index]?.data?.states[subject];
    const before = frames[index - 1]?.data?.states[subject];
    const after = frames[index + 1]?.data?.states[subject];
    if (before === undefined && after === undefined) return true;
    return state === before || state === after;
  };
  const observations: Observation[] = [];
  for (const list of runs.values()) {
    for (const run of list) {
      const rests = run.some(({ index, candidate }) =>
        candidate.subjects.every((subject) => atRest(subject, index)),
      );
      const span = (frames[run.at(-1)!.index]!.frame - frames[run[0]!.index]!.frame) / fps;
      if (!rests && span < MOVING_PERSIST - 1e-9) continue;
      for (const { candidate } of run) {
        const { subjects: _, ...observation } = candidate;
        observations.push(observation);
      }
    }
  }
  return observations;
}
