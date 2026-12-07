// Layout findings over the probe of each sampled frame: text overflow,
// overlap, clipping, canvas and safe-zone bounds, and text size. They read
// geometry only. Contrast and occlusion, which need pixels, are in
// src/checks/contrast.ts. Decisions are in the plan (Checks: What the
// measured checks measure).

import type { ClipInfo } from "../runtime/index.ts";
import { MIN_TEXT } from "../runtime/fit.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
import type { FrameCheck } from "./check.ts";
import { finding, type Code, type Observation } from "./findings.ts";
import {
  area,
  intersect,
  located,
  places,
  px,
  quote,
  READABLE_OPACITY,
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
  /** Each text block's and image's geometry, opacity, size and filters, keyed by place. */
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

/** Two ink boxes overlap when they share this fraction of the smaller one's height, both ways. */
const OVERLAP = 0.15;

/**
 * The safe zones leave out this fraction of the canvas on each side, for text
 * and for images; text a camera move carries out of its zone still keeps out
 * of the image margin.
 */
const TEXT_MARGIN = 0.1;
const IMAGE_MARGIN = 0.05;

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
 * computed once per probe: layout's subjects are blocks and images,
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
        // Text cut by a clipping ancestor because it spills out of its own box is one problem: the spill.
        if (!overflow(block, elements, add)) clipped(block, elements, add);
        if (!outOfCanvas(block, canvas, add)) safeZone(block, elements, canvas, add);
        tooSmall(block, short, add);
      }
      overlaps(elements, readable, (a, b) => inTransition(windows, frame.frame, a, b), add);
      const where = places(elements);
      for (const index of imageRows(elements)) {
        imageBounds(elements[index]!, where[index]!, canvas, add);
      }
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

/** Text whose ink reaches outside its own padding box. Returns whether it does. */
function overflow(block: TextBlock, elements: ProbedElement[], add: Add): boolean {
  const box = elements[block.root]!.padding;
  const out = block.opaque.filter((word) => !word.allows.overflow && spill(word, box) > 0);
  if (out.length === 0) return false;
  const text = union(block.opaque.map((word) => word.ink))!;
  add("text_overflow", [block.place], block.place, {
    ...block.at,
    rect: rounded(union(out.map((word) => word.ink))!),
    message: `the ink of "${quote(block.text)}" is ${px(text.w)}×${px(text.h)} px but its box is ${px(box.w)}×${px(box.h)} px; it spills out by ${px(Math.max(...out.map((word) => beyond(word.ink, box))))} px`,
    fix: "add data-fit to the element, which shrinks its text until it fits, down to the minimum text size; if it has data-fit and still spills: give the box room (remove a fixed width or height, or enlarge it) or shorten the text; add data-allow-overflow if the spill is meant",
  });
  return true;
}

/**
 * How far a word's ink spills out of `box`, beyond what tight leading does:
 * descenders and accents may hang up to 0.3 em above or below a box set
 * with a line height under 1, while a box too small for its text spills by
 * a line or more. Sideways, 5% of the size (at least 1 px) is tolerated.
 */
function spill(word: Word, box: Rect): number {
  const side = Math.max(1, word.size * 0.05);
  const vertical = Math.max(1, word.size * 0.3);
  const over = Math.max(
    box.x - word.ink.x - side,
    word.ink.x + word.ink.w - (box.x + box.w) - side,
    box.y - word.ink.y - vertical,
    word.ink.y + word.ink.h - (box.y + box.h) - vertical,
  );
  return Math.max(0, over);
}

/** Text partly cut off by an ancestor whose `overflow` (or an `inset()` clip path) clips. */
function clipped(block: TextBlock, elements: ProbedElement[], add: Add): void {
  const cut = block.opaque.filter((word) => {
    const clip = elements[word.element]!.clipping;
    return (
      !word.allows.overflow &&
      clip !== null &&
      beyond(word.ink, clip) > Math.max(1, word.ink.h * 0.1)
    );
  });
  if (cut.length === 0) return;
  const by = elements[cut[0]!.element]!.clippedBy ?? "overflow";
  add("clipped_by_ancestor", [block.place], block.place, {
    ...block.at,
    rect: rounded(union(cut.map((word) => word.ink))!),
    message: `"${quote(block.text)}" is cut off by an ancestor with ${by}; ${cut.length} of its ${block.opaque.length} words reach outside it`,
    fix: "make the clipping ancestor large enough for the text, or move the text inside it; add data-allow-overflow if the cut is meant",
  });
}

/** Text partly outside the canvas. Returns whether it was. */
function outOfCanvas(block: TextBlock, canvas: Rect, add: Add): boolean {
  const out = block.opaque.filter(
    (word) => !word.allows.overflow && beyond(word.ink, canvas) > Math.max(1, word.ink.h * 0.1),
  );
  if (out.length === 0) return false;
  add("out_of_canvas", [block.place], block.place, {
    ...block.at,
    rect: rounded(union(out.map((word) => word.ink))!),
    message: `"${quote(block.text)}" reaches ${px(Math.max(...out.map((word) => beyond(word.ink, canvas))))} px outside the ${canvas.w}×${canvas.h} canvas`,
    fix: "move the text inside the canvas, or make it smaller; add data-allow-overflow if it is meant to run off the edge",
  });
  return true;
}

/**
 * Text outside the text safe zone. A full-frame layer carries the zone with
 * it: text inside its layer's zone, mapped to the screen as the layer is, was
 * placed inside and only a camera move (a push-in, a pan) takes it out, so
 * it is judged there, but never closer to the edge than `IMAGE_MARGIN`.
 */
function safeZone(block: TextBlock, elements: ProbedElement[], canvas: Rect, add: Add): void {
  const zone = inset(canvas, TEXT_MARGIN);
  const edge = inset(canvas, IMAGE_MARGIN);
  const centred = `the centred ${100 - 200 * TEXT_MARGIN}%`;
  const tolerance = Math.max(1, Math.min(canvas.w, canvas.h) * 0.002);
  const out = block.words.filter((word) => {
    if (word.allows.overflow || beyond(word.shown, zone) <= tolerance) return false;
    return (
      beyond(word.shown, edge) > tolerance ||
      beyond(word.shown, inset(elements[word.element]!.layer, TEXT_MARGIN)) > tolerance
    );
  });
  if (out.length === 0) return;
  add("outside_safe_zone", [block.place], block.place, {
    ...block.at,
    rect: rounded(union(out.map((word) => word.shown))!),
    message: `"${quote(block.text)}" reaches ${px(Math.max(...out.map((word) => beyond(word.shown, zone))))} px outside the text safe zone, ${centred} (x ${zone.x}–${zone.x + zone.w}, y ${zone.y}–${zone.y + zone.h})`,
    fix: `move the text towards the centre or make it smaller, so it stays inside ${centred} of the frame; add data-allow-overflow if it is meant to sit at the edge`,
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
      fix: "raise line-height (or add space between the lines) until the glyphs of one line clear the next",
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

/** Rows that show an image: `out_of_canvas` and `outside_safe_zone` apply to them as to text. */
function imageRows(elements: ProbedElement[]): number[] {
  return elements.flatMap((element, index) =>
    element.paints.includes("image") &&
    element.visibility &&
    element.opacity >= READABLE_OPACITY &&
    element.visible.w > 0 &&
    element.visible.h > 0
      ? [index]
      : [],
  );
}

/**
 * An image is out of the canvas when it crosses an edge without spanning
 * that whole edge or crossing the opposite one too: a full-bleed background,
 * a Ken Burns zoom, a panel bleeding off one side or a band bleeding off two
 * is deliberate; a logo half off a corner is not. It is outside the safe
 * zone when it reaches into the outer `IMAGE_MARGIN` on a side without
 * bleeding off that side.
 */
function imageBounds(element: ProbedElement, place: string, canvas: Rect, add: Add): void {
  if (element.allows.overflow) return;
  const shown = intersect(element.rect, element.clipping ?? element.rect);
  const tolerance = 1;
  const left = shown.x < canvas.x - tolerance;
  const top = shown.y < canvas.y - tolerance;
  const right = shown.x + shown.w > canvas.x + canvas.w + tolerance;
  const bottom = shown.y + shown.h > canvas.y + canvas.h + tolerance;
  const spansX = shown.x <= canvas.x + tolerance && shown.x + shown.w >= canvas.w - tolerance;
  const spansY = shown.y <= canvas.y + tolerance && shown.y + shown.h >= canvas.h - tolerance;
  // A band past both opposite edges (zoomed footage in a strip) bleeds on purpose.
  const sideways = (left || right) && !spansY && !(left && right);
  const upright = (top || bottom) && !spansX && !(top && bottom);
  if (sideways || upright) {
    add("out_of_canvas", [place], place, {
      ...located(element),
      rect: rounded(element.rect),
      message: `the ${element.tag} reaches ${px(beyond(shown, canvas))} px outside the ${canvas.w}×${canvas.h} canvas, off one edge without covering that whole edge`,
      fix: "move it inside the canvas, or let it cover the whole edge it crosses or cross the opposite edge too; add data-allow-overflow if the cut is meant",
    });
    return;
  }
  const zone = inset(canvas, IMAGE_MARGIN);
  const sides = [
    shown.x < zone.x - tolerance && shown.x > canvas.x + tolerance,
    shown.y < zone.y - tolerance && shown.y > canvas.y + tolerance,
    shown.x + shown.w > zone.x + zone.w + tolerance && shown.x + shown.w < canvas.w - tolerance,
    shown.y + shown.h > zone.y + zone.h + tolerance && shown.y + shown.h < canvas.h - tolerance,
  ];
  if (!sides.some(Boolean)) return;
  add("outside_safe_zone", [place], place, {
    ...located(element),
    rect: rounded(element.visible),
    message: `the ${element.tag} reaches into the outer ${IMAGE_MARGIN * 100}% of the frame (the safe zone is x ${zone.x}–${zone.x + zone.w}, y ${zone.y}–${zone.y + zone.h})`,
    fix: `move it inside the centred ${100 - 200 * IMAGE_MARGIN}% of the frame, or let it bleed off the edge; add data-allow-overflow if it is meant to sit there`,
  });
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

function inset(box: Rect, fraction: number): Rect {
  const dx = Math.round(box.w * fraction);
  const dy = Math.round(box.h * fraction);
  return { x: box.x + dx, y: box.y + dy, w: box.w - 2 * dx, h: box.h - 2 * dy };
}

/**
 * A transition (`enter`): the frames `[from, to)` two clips of a sequence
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
