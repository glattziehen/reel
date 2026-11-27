// Layout findings over the probe of each sampled frame: text overflow,
// overlap, clipping, canvas and safe-zone bounds, and text size. They read
// geometry only, so `reel watch` reports them without capturing pixels.
// Contrast and occlusion, which need pixels, are in src/checks/contrast.ts.
// Decisions are in the plan (Checks: What the measured checks measure).

import type { ModuleInfo } from "../runtime/index.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
import type { FrameCheck } from "./check.ts";
import { finding, type Code, type Observation } from "./findings.ts";
import {
  fileOf,
  intersect,
  px,
  READABLE_OPACITY,
  rounded,
  textBlocks,
  union,
  type TextBlock,
  type Word,
} from "./text.ts";

/** What the measured checks know about the checked module. */
export type CheckContext = {
  width: number;
  height: number;
  fps: number;
  /** Frames of the checked module. */
  total: number;
  modules: ModuleInfo[];
  /** The checked module is the project's root module: the video itself. */
  root: boolean;
};

/**
 * A finding at one sample, with the elements it is about (`subjects`), so
 * motion can be told from rest; `place` is the mount it belongs to.
 */
export type Candidate = Observation & { subjects: string[] };

export type LayoutData = {
  /** Each text block's and image's geometry, opacity, size and filters, keyed by subject. */
  states: Record<string, string>;
  candidates: Candidate[];
};

/**
 * A finding whose elements are moving at every sample of its span (their
 * ink, opacity, size or filters differ from the samples beside it) is an
 * entrance, exit or other transition, and is reported only when it lasts
 * this long. At rest the catalog's persistence applies.
 */
export const MOVING_PERSIST = 1.5;

/** Minimum text size, as a fraction of the frame's short side. */
export const MIN_TEXT = 0.026;
/** Text at least this large (fraction of the short side) needs contrast 3 instead of 4.5. */
export const LARGE_TEXT = 0.04;

/** Two ink boxes overlap when they share this fraction of the smaller one's height, both ways. */
const OVERLAP = 0.15;

const REPLACED = new Set(["img", "svg", "canvas", "video", "iframe", "object", "embed"]);

export type Add = (
  code: Code,
  subjects: string[],
  place: string,
  fields: Parameters<typeof finding>[1],
) => void;

/** Collects candidates at sample `t`. */
export function collector(t: number, into: Candidate[]): Add {
  return (code, subjects, place, fields) =>
    into.push({ ...finding(code, fields), t, place, subjects });
}

/** Every text block's and image's state at one frame, by subject. */
export function frameStates(
  elements: ProbedElement[],
  blocks: TextBlock[],
): Record<string, string> {
  const states: Record<string, string> = {};
  for (const block of blocks) states[subjectOf(block)] = blockState(block);
  for (const index of imageRows(elements)) {
    const element = elements[index]!;
    states[elementSubject(element)] = JSON.stringify([
      rounded(element.rect),
      Math.round(element.opacity * 50),
      element.filter,
    ]);
  }
  return states;
}

export function layoutCheck(context: CheckContext): FrameCheck<LayoutData> {
  const canvas = { x: 0, y: 0, w: context.width, h: context.height };
  const short = Math.min(context.width, context.height);
  const windows = transitionWindows(context.modules);
  return {
    name: "layout",
    async frame(frame) {
      const elements = await frame.probe();
      const blocks = textBlocks(elements, context.modules, canvas);
      const candidates: Candidate[] = [];
      const add = collector(frame.t, candidates);
      const readable = blocks.filter((block) => block.words.length > 0);
      for (const block of readable) {
        // Text cut by a clipping ancestor because it spills out of its own box is one problem: the spill.
        if (!overflow(block, elements, add)) clipped(block, elements, add);
        if (!outOfCanvas(block, canvas, add)) safeZone(block, canvas, add);
        tooSmall(block, short, add);
      }
      overlaps(readable, (a, b) => inTransition(windows, frame.t, a, b), add);
      for (const index of imageRows(elements)) {
        const element = elements[index]!;
        imageBounds(element, canvas, fileOf(element.module, context.modules, "scene.html"), add);
      }
      return { data: { states: frameStates(elements, blocks), candidates } };
    },
    sequence: (frames) => settle(frames),
  };
}

export function subjectOf(block: TextBlock): string {
  return `${block.module} ${block.selector}`;
}

export function elementSubject(element: ProbedElement): string {
  return `${element.module} ${element.selector}`;
}

/** Ink, opacity, size and filters, rounded, so that equal strings mean the block did not move. */
function blockState(block: TextBlock): string {
  const all = union(block.all.map((word) => word.ink)) ?? block.rect;
  return JSON.stringify([
    rounded(all),
    block.all.length,
    Math.round(block.opacity * 50),
    Math.round(block.fontSize * 10),
    block.filter,
  ]);
}

/** Text whose ink reaches outside its own padding box. Returns whether it does. */
function overflow(block: TextBlock, elements: ProbedElement[], add: Add): boolean {
  const box = elements[block.root]!.padding;
  const out = block.opaque.filter((word) => !word.allows.overflow && spill(word, box) > 0);
  if (out.length === 0) return false;
  const text = union(block.opaque.map((word) => word.ink))!;
  add("text_overflow", [subjectOf(block)], block.module, {
    file: block.file,
    selector: block.selector,
    rect: rounded(union(out.map((word) => word.ink))!),
    message: `the ink of "${quote(block.text)}" is ${px(text.w)}×${px(text.h)} px but its box is ${px(box.w)}×${px(box.h)} px; it spills out by ${px(Math.max(...out.map((word) => beyond(word.ink, box))))} px`,
    fix: "give the box room for its text (remove a fixed width or height, or enlarge it), shorten the text, or make the font smaller; add data-allow-overflow if the spill is meant",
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

/** Text partly cut off by an ancestor whose `overflow` clips. */
function clipped(block: TextBlock, elements: ProbedElement[], add: Add): void {
  const cut = block.opaque.filter((word) => {
    const clip = elements[word.element]!.clip;
    return (
      !word.allows.overflow &&
      clip !== null &&
      beyond(word.ink, clip) > Math.max(1, word.ink.h * 0.1)
    );
  });
  if (cut.length === 0) return;
  const by = elements[cut[0]!.element]!.clipBy ?? "overflow";
  add("clipped_by_ancestor", [subjectOf(block)], block.module, {
    file: block.file,
    selector: block.selector,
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
  add("out_of_canvas", [subjectOf(block)], block.module, {
    file: block.file,
    selector: block.selector,
    rect: rounded(union(out.map((word) => word.ink))!),
    message: `"${quote(block.text)}" reaches ${px(Math.max(...out.map((word) => beyond(word.ink, canvas))))} px outside the ${canvas.w}×${canvas.h} canvas`,
    fix: "move the text inside the canvas, or make it smaller; add data-allow-overflow if it is meant to run off the edge",
  });
  return true;
}

/** Text outside the centred 80% of the canvas. */
function safeZone(block: TextBlock, canvas: Rect, add: Add): void {
  const zone = inset(canvas, 0.1);
  const tolerance = Math.max(1, Math.min(canvas.w, canvas.h) * 0.002);
  const out = block.words.filter(
    (word) => !word.allows.overflow && beyond(word.shown, zone) > tolerance,
  );
  if (out.length === 0) return;
  add("outside_safe_zone", [subjectOf(block)], block.module, {
    file: block.file,
    selector: block.selector,
    rect: rounded(union(out.map((word) => word.shown))!),
    message: `"${quote(block.text)}" reaches ${px(Math.max(...out.map((word) => beyond(word.shown, zone))))} px outside the text safe zone, the centred 80% (x ${zone.x}–${zone.x + zone.w}, y ${zone.y}–${zone.y + zone.h})`,
    fix: "move the text towards the centre or make it smaller, so it stays inside the centred 80% of the frame; add data-allow-overflow if it is meant to sit at the edge",
  });
}

function tooSmall(block: TextBlock, short: number, add: Add): void {
  const minimum = short * MIN_TEXT;
  if (block.fontSize >= minimum) return;
  const small = block.words.filter((word) => word.size < minimum);
  add("text_too_small", [subjectOf(block)], block.module, {
    file: block.file,
    selector: block.selector,
    rect: rounded(union(small.map((word) => word.shown))!),
    message: `font size ${px(block.fontSize)} px on screen, minimum ${px(minimum)} px (0.026 × the frame's short side) for "${quote(block.text)}"`,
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
 * areas start a third of a line or more apart. Lines set at half their
 * font size are still a quarter of a content area apart.
 */
function differentLines(one: Word, two: Word): boolean {
  return Math.abs(one.box.y - two.box.y) > Math.min(one.box.h, two.box.h) / 3;
}

/**
 * Ink of two different text blocks that overlaps, and ink of two lines of
 * one block (leading set tighter than the glyphs). Words of one line touch
 * by design (kerning, per-letter spans) and are not compared.
 */
function overlaps(
  blocks: TextBlock[],
  crossing: (a: string, b: string) => boolean,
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
    add("text_overlap", [subjectOf(block)], block.module, {
      file: block.file,
      selector: block.selector,
      rect: rounded(union(hits)!),
      message: `the lines of "${quote(block.text)}" overlap each other: the line height is less than the glyphs need`,
      fix: "raise line-height (or add space between the lines) until the glyphs of one line clear the next",
    });
  }
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i]!;
      const b = blocks[j]!;
      if (intersect(a.rect, b.rect).w === 0 || crossing(a.module, b.module)) continue;
      const hits: Rect[] = [];
      for (const one of usable(a)) {
        for (const two of usable(b)) {
          const hit = inkOverlap(one.shown, two.shown);
          if (hit !== undefined) hits.push(hit);
        }
      }
      if (hits.length === 0) continue;
      // The block that paints later is the subject; the other is named.
      const [top, under] = a.root > b.root ? [a, b] : [b, a];
      add("text_overlap", [subjectOf(top), subjectOf(under)], top.module, {
        file: top.file,
        selector: top.selector,
        rect: rounded(union(hits)!),
        message: `"${quote(top.text)}" overlaps "${quote(under.text)}" (${under.selector}${under.file === top.file ? "" : ` in ${under.file}`})`,
        fix: "move one of the two texts, or shorten or shrink one so they no longer meet; add data-allow-overlap to either if the overlap is meant",
      });
    }
  }
}

/** Rows that show an image: `out_of_canvas` and `outside_safe_zone` apply to them as to text. */
export function imageRows(elements: ProbedElement[]): number[] {
  return elements.flatMap((element, index) =>
    REPLACED.has(element.tag) &&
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
 * is deliberate; a logo half off a corner is not. It
 * is outside the safe zone when it reaches into the outer 5% on a side
 * without bleeding off that side.
 */
function imageBounds(element: ProbedElement, canvas: Rect, file: string, add: Add): void {
  if (element.allows.overflow) return;
  const shown = intersect(element.rect, element.clip ?? element.rect);
  const tolerance = 1;
  const left = shown.x < canvas.x - tolerance;
  const top = shown.y < canvas.y - tolerance;
  const right = shown.x + shown.w > canvas.x + canvas.w + tolerance;
  const bottom = shown.y + shown.h > canvas.y + canvas.h + tolerance;
  const spansX = shown.x <= canvas.x + tolerance && shown.x + shown.w >= canvas.w - tolerance;
  const spansY = shown.y <= canvas.y + tolerance && shown.y + shown.h >= canvas.h - tolerance;
  const subject = [elementSubject(element)];
  // A band past both opposite edges (zoomed footage in a strip) bleeds on purpose.
  const sideways = (left || right) && !spansY && !(left && right);
  const upright = (top || bottom) && !spansX && !(top && bottom);
  if (sideways || upright) {
    add("out_of_canvas", subject, element.module, {
      file,
      selector: element.selector,
      rect: rounded(element.rect),
      message: `the ${element.tag} reaches ${px(beyond(shown, canvas))} px outside the ${canvas.w}×${canvas.h} canvas, off one edge without covering that whole edge`,
      fix: "move it inside the canvas, or let it cover the whole edge it crosses or cross the opposite edge too; add data-allow-overflow if the cut is meant",
    });
    return;
  }
  const zone = inset(canvas, 0.05);
  const sides = [
    shown.x < zone.x - tolerance && shown.x > canvas.x + tolerance,
    shown.y < zone.y - tolerance && shown.y > canvas.y + tolerance,
    shown.x + shown.w > zone.x + zone.w + tolerance && shown.x + shown.w < canvas.w - tolerance,
    shown.y + shown.h > zone.y + zone.h + tolerance && shown.y + shown.h < canvas.h - tolerance,
  ];
  if (!sides.some(Boolean)) return;
  add("outside_safe_zone", subject, element.module, {
    file,
    selector: element.selector,
    rect: rounded(element.visible),
    message: `the ${element.tag} reaches into the outer 5% of the frame (the safe zone is x ${zone.x}–${zone.x + zone.w}, y ${zone.y}–${zone.y + zone.h})`,
    fix: "move it inside the centred 90% of the frame, or let it bleed off the edge; add data-allow-overflow if it is meant to sit there",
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

function inset(canvas: Rect, fraction: number): Rect {
  const dx = Math.round(canvas.w * fraction);
  const dy = Math.round(canvas.h * fraction);
  return { x: canvas.x + dx, y: canvas.y + dy, w: canvas.w - 2 * dx, h: canvas.h - 2 * dy };
}

export function describe(element: ProbedElement, modules: ModuleInfo[]): string {
  return `${element.selector} (${fileOf(element.module, modules, "scene.html")})`;
}

/** At most 40 characters of a text, for messages. */
export function quote(text: string): string {
  const chars = [...text];
  return chars.length <= 40 ? text : `${chars.slice(0, 39).join("")}…`;
}

/** A declared `overlap`: the window two siblings share, and the mounts on each side. */
export type Transition = { from: number; to: number; before: Set<string>; after: Set<string> };

/** Every declared overlap window, with the mounts inside each of the two siblings. */
export function transitionWindows(modules: ModuleInfo[]): Transition[] {
  const subtree = (id: string): Set<string> => {
    const ids = new Set([id]);
    for (const module of modules) {
      if (module.parentId !== null && ids.has(module.parentId)) ids.add(module.id);
    }
    return ids;
  };
  return modules.flatMap((module, index) => {
    if (module.overlap <= 0) return [];
    const previous = modules
      .slice(0, index)
      .findLast((one) => one.parentId === module.parentId && one.end > module.start);
    if (previous === undefined) return [];
    return [
      {
        from: module.start,
        to: module.start + module.overlap,
        before: subtree(previous.id),
        after: subtree(module.id),
      },
    ];
  });
}

/** Whether mounts `a` and `b` sit on the two sides of a declared overlap that shows at `t`. */
export function inTransition(windows: Transition[], t: number, a: string, b: string): boolean {
  return windows.some(
    (window) =>
      t >= window.from - 1e-9 &&
      t < window.to - 1e-9 &&
      ((window.before.has(a) && window.after.has(b)) ||
        (window.before.has(b) && window.after.has(a))),
  );
}

/**
 * Turns per-sample candidates into observations. Candidates of one finding
 * (code, file, selector) on consecutive samples form a run. A run is kept
 * when, at one of its samples or more, every element it is about is at rest:
 * its state equals its state at a neighbouring sample, or no neighbouring
 * sample shows it. A run whose elements move at every sample is a
 * transition, kept only when it lasts `MOVING_PERSIST`.
 */
export function settle(frames: { t: number; data?: LayoutData }[]): Observation[] {
  const runs = new Map<string, { index: number; candidate: Candidate }[][]>();
  frames.forEach((frame, index) => {
    for (const candidate of frame.data?.candidates ?? []) {
      const key = JSON.stringify([
        candidate.code,
        candidate.file,
        candidate.selector,
        candidate.place,
      ]);
      const list = runs.get(key) ?? [];
      const last = list.at(-1);
      const previous = last?.at(-1);
      if (previous !== undefined && previous.index === index) last!.push({ index, candidate });
      else if (previous !== undefined && previous.index === index - 1)
        last!.push({ index, candidate });
      else list.push([{ index, candidate }]);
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
      const span = frames[run.at(-1)!.index]!.t - frames[run[0]!.index]!.t;
      if (!rests && span < MOVING_PERSIST - 1e-9) continue;
      for (const { candidate } of run) {
        const { subjects: _, ...observation } = candidate;
        observations.push(observation);
      }
    }
  }
  return observations;
}
