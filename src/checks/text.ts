// The text model the layout, contrast and timing checks share: which probed
// elements form one piece of text, and which of its glyphs a viewer can read.
// The rules are in the plan (Checks: What the measured checks measure).

import type { ProbedElement, Rect } from "../runtime/probe.ts";

/** Below this composited opacity text is not meant to be read: it is fading in or out, or a ghost. */
export const READABLE_OPACITY = 0.5;

/** One run of non-space characters on one line, as the probe measured it. */
export type Word = {
  /** The font's content area (`Range.getClientRects`). */
  box: Rect;
  /** The glyphs' ink bounds: what every geometry rule measures. */
  ink: Rect;
  /** The ink inside the canvas and every clipping ancestor. */
  shown: Rect;
  /** Index of the element whose text node holds it. */
  element: number;
  /** Font size on screen. */
  size: number;
  /** Its element's opt-outs, inherited: a marked span inside a sentence keeps its own. */
  allows: ProbedElement["allows"];
};

/**
 * A text block: an element that is not inline-level, with the text of its
 * own text nodes and of every inline-level descendant (inline spans,
 * inline-blocks such as per-letter animation spans). `<p>a <b>b</b></p>` is
 * one block, and so is a word split into forty spans.
 */
export type TextBlock = {
  root: number;
  /** The root element's place: its JSX line and which of that line's elements it is. */
  place: string;
  /** Where the root element was written, for findings. */
  at: Located;
  /** `ClipInfo.id` of the innermost clip holding the root. */
  clipId: string | undefined;
  /** The root and its folded inline-level descendants. */
  members: Set<number>;
  /** Readable words: visible, opacity at least `READABLE_OPACITY`, some ink shown. */
  words: Word[];
  /**
   * Words that would be readable if they were on the canvas and inside
   * their clipping ancestors: what the bounds checks judge, since a word
   * entirely off the edge is as cut as one half off.
   */
  opaque: Word[];
  /** Every word, readable or not, for telling motion from rest. */
  all: Word[];
  /** The readable text, whitespace collapsed; a `<br>` or a nested block separates words. */
  text: string;
  /** Smallest on-screen font size among the readable words. */
  fontSize: number;
  /** Bounds of the readable words' shown ink. */
  rect: Rect;
  /** Largest composited opacity among members with words. */
  opacity: number;
  /** The filters on its members, for telling a blur entrance from rest. */
  filter: string;
};

/** A finding's location fields for an element: its JSX line and its clip. */
export type Located = { file?: string; line?: number; clip?: string };

/** `src/scenes/intro.tsx:9` as file and line, with the element's named clip. */
export function located(element: ProbedElement): Located {
  const match = /^(.*):(\d+)$/.exec(element.source);
  const where: Located =
    match === null
      ? element.source === ""
        ? {}
        : { file: element.source }
      : { file: match[1]!, line: Number(match[2]) };
  return element.clip === undefined ? where : { ...where, clip: element.clip };
}

const placeCache = new WeakMap<ProbedElement[], string[]>();

/**
 * Each element's place: its JSX line, its innermost clip and its index among
 * the elements that line rendered in that clip, so the items of a list keep
 * findings of their own. Counting per clip keeps an element's place when
 * another clip rendered from the same line shows or hides beside it, as
 * clips mapped from one line do during a transition.
 */
export function places(elements: ProbedElement[]): string[] {
  const cached = placeCache.get(elements);
  if (cached !== undefined) return cached;
  const counts = new Map<string, number>();
  const list = elements.map((element) => {
    const key = `${element.source}@${element.clipId ?? ""}`;
    const n = counts.get(key) ?? 0;
    counts.set(key, n + 1);
    return `${key}#${n}`;
  });
  placeCache.set(elements, list);
  return list;
}

const cache = new WeakMap<ProbedElement[], TextBlock[]>();

/** The text blocks of a probe, in document order; computed once per probe. */
export function textBlocks(elements: ProbedElement[], canvas: Rect): TextBlock[] {
  const cached = cache.get(elements);
  if (cached !== undefined) return cached;
  const where = places(elements);
  // A `display: contents` wrapper has no box: its parent lays out its text.
  const folds = (element: ProbedElement) => element.inlineLevel || element.contents;
  const rootOf = (index: number): number => {
    let at = index;
    while (folds(elements[at]!) && elements[at]!.parent !== null) at = elements[at]!.parent!;
    return at;
  };
  const byRoot = new Map<number, TextBlock>();
  elements.forEach((element, index) => {
    if (element.words.length === 0) return;
    const root = rootOf(index);
    let block = byRoot.get(root);
    if (block === undefined) {
      const owner = elements[root]!;
      block = {
        root,
        place: where[root]!,
        at: located(owner),
        clipId: owner.clipId,
        members: new Set(),
        words: [],
        opaque: [],
        all: [],
        text: "",
        fontSize: Infinity,
        rect: { x: 0, y: 0, w: 0, h: 0 },
        opacity: 0,
        filter: "",
      };
      byRoot.set(root, block);
    }
    block.opacity = Math.max(block.opacity, element.opacity);
    if (element.filter !== "" && !block.filter.includes(element.filter)) {
      block.filter = `${block.filter} ${element.filter}`.trim();
    }
    const readable = element.visibility && element.opacity >= READABLE_OPACITY;
    for (const probed of element.words) {
      const shown = intersect(intersect(probed.ink, element.clipping ?? probed.ink), canvas);
      const word: Word = {
        box: probed.box,
        ink: probed.ink,
        shown,
        element: index,
        size: probed.size,
        allows: element.allows,
      };
      block.all.push(word);
      if (!readable) continue;
      block.opaque.push(word);
      if (shown.w > 0 && shown.h > 0) {
        block.words.push(word);
        block.fontSize = Math.min(block.fontSize, word.size);
      }
    }
  });
  const blocks = [...byRoot.values()].sort((a, b) => a.root - b.root);
  for (const block of blocks) {
    // Members: the root and the inline-level elements whose words fold into it.
    const collect = (index: number) => {
      block.members.add(index);
      for (const part of elements[index]!.content) {
        if (typeof part === "number" && folds(elements[part]!)) collect(part);
      }
    };
    collect(block.root);
    // Text counts where its element is readable and some of its words show:
    // a span clipped out of sight adds nothing to read.
    const shownIn = new Set(block.words.map((word) => word.element));
    const readable = (index: number) => {
      const element = elements[index]!;
      return (
        element.visibility &&
        element.opacity >= READABLE_OPACITY &&
        (element.words.length === 0 || shownIn.has(index))
      );
    };
    const textOf = (index: number): string =>
      elements[index]!.content.map((part) => {
        if (typeof part === "string") return readable(index) ? part : "";
        if (elements[part]!.tag === "br" || !block.members.has(part)) return " ";
        return textOf(part);
      }).join("");
    block.text = textOf(block.root).replace(/\s+/g, " ").trim();
    block.rect = union(block.words.map((word) => word.shown)) ?? block.rect;
  }
  cache.set(elements, blocks);
  return blocks;
}

/**
 * Words a reader counts, for read time: word-like segments (a number with
 * its separators is one; Chinese and Japanese are split into words by the
 * ICU dictionary) plus each emoji. At least 1 for any text.
 */
export function countWords(text: string): number {
  let words = 0;
  for (const segment of wordSegmenter.segment(text)) {
    if (segment.isWordLike) words++;
    else if (/\p{Extended_Pictographic}/u.test(segment.segment)) words++;
  }
  return Math.max(1, words);
}

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });

export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
}

export function area(rect: Rect): number {
  return rect.w * rect.h;
}

/** The smallest rect holding all `rects`; `undefined` when there are none. */
export function union(rects: Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined;
  // A loop, not Math.min(...): a spread of a few hundred thousand rects overflows the stack.
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const rect of rects) {
    x0 = Math.min(x0, rect.x);
    y0 = Math.min(y0, rect.y);
    x1 = Math.max(x1, rect.x + rect.w);
    y1 = Math.max(y1, rect.y + rect.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Whole pixels, outward, for findings. */
export function rounded(rect: Rect): Rect {
  const x = Math.floor(rect.x);
  const y = Math.floor(rect.y);
  return { x, y, w: Math.ceil(rect.x + rect.w) - x, h: Math.ceil(rect.y + rect.h) - y };
}

/** A number for a message: at most one decimal, no trailing zero. */
export function px(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** At most 40 characters of a text, for messages. */
export function quote(text: string): string {
  const chars = [...text];
  return chars.length <= 40 ? text : `${chars.slice(0, 39).join("")}…`;
}
