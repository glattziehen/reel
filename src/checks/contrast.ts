// Text contrast and occlusion from captured pixels. Three images of the text
// region, all of the same frame:
// - A, the frame as shown: a capture of the region in the forward view;
// - B, the text's fill hidden (shadows and strokes stay): the background
//   behind the glyphs, whatever paints it;
// - M, the glyph mask: the text forced to white on black with nothing else
//   painting, so it shows where ink should be, covered or not.
// B and M are captured in the worker's diagnostic view, so nothing the page
// does in reaction to the forced styles reaches the sweep. The rules are in
// the plan (Checks: What the measured checks measure).

import { MIN_TEXT } from "../runtime/fit.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
import type { Frame, FrameCheck } from "./check.ts";
import {
  collector,
  frameStates,
  inAnyTransition,
  inTransition,
  lineOf,
  settle,
  transitionWindows,
  type Candidate,
  type CheckContext,
  type LayoutData,
} from "./layout.ts";
import { decodePng, type Pixels } from "./png.ts";
import {
  area,
  intersect,
  located,
  places,
  quote,
  READABLE_OPACITY,
  rounded,
  textBlocks,
  union,
  type TextBlock,
  type Word,
} from "./text.ts";

/** A channel difference below this between A and B means hiding the fill changed nothing there. */
const UNCHANGED = 8;
/** A mask pixel at this fraction of its word's expected brightness is ink. */
const INK = 0.6;
/** A word is hidden when this fraction of its ink is unchanged and under a cover. */
const HIDDEN = 0.25;
/**
 * Below this WCAG ratio text is hard to make out at all. Not WCAG AA's 4.5:1
 * or 3:1: muted secondary text (`#9ca3af` on white, 2.5:1) is ordinary
 * design, and flagging it taught agents to dodge the check.
 */
const ILLEGIBLE = 2;

/**
 * `tones`: each element with readable words, by place: its opacity and fill,
 * which a fade or a colour change moves. `failing`: per `low_contrast`
 * candidate's block, the places of the elements whose cells failed.
 */
type ContrastData = LayoutData & {
  tones: Record<string, string>;
  failing: Record<string, string[]>;
};

export function textPixelsCheck(context: CheckContext): FrameCheck<ContrastData> {
  const canvas = { x: 0, y: 0, w: context.width, h: context.height };
  const short = Math.min(context.width, context.height);
  const windows = transitionWindows(context.clips);
  return {
    name: "contrast",
    async frame(frame) {
      const elements = await frame.probe();
      const blocks = textBlocks(elements, canvas);
      const states = frameStates(elements, blocks);
      const candidates: Candidate[] = [];
      const readable = blocks.filter((block) => block.words.length > 0);
      const tones: Record<string, string> = {};
      const failing: Record<string, string[]> = {};
      const data = { states, candidates, tones, failing };
      if (readable.length === 0) return { data };
      const where = places(elements);
      for (const block of readable) {
        for (const index of new Set(block.words.map((word) => word.element))) {
          const element = elements[index]!;
          tones[where[index]!] = JSON.stringify([element.opacity, element.fill]);
        }
      }
      const crossing = (a: string | undefined, b: string | undefined) =>
        inTransition(windows, frame.frame, a, b);
      const images = await captureText(frame, readable, elements, canvas);
      if (images === undefined) return { data };
      const add = collector(frame.frame, candidates);
      const measurable = readable.filter((block) => !images.unforced.has(block));
      const hidden = new Map<TextBlock, Set<Word>>();
      for (const block of measurable) {
        const hit = occluded(images, block, elements, canvas, crossing);
        if (hit === undefined) continue;
        // Covered words are not judged for contrast, opted out or not.
        hidden.set(block, hit.all);
        if (hit.words.size === 0) continue;
        add("text_occluded", [block.place, ...hit.covers.map((i) => where[i]!)], block.place, {
          ...block.at,
          rect: rounded(hit.rect),
          message: `"${quote(block.text)}" is hidden under the ${hit.covers.map((i) => `${elements[i]!.tag} at ${lineOf(located(elements[i]!))}`).join(", the ")}: ${Math.round(hit.share * 100)}% of the ink of ${hit.words.size} word${hit.words.size === 1 ? "" : "s"} does not show`,
          fix: "move the text or the element covering it so they no longer meet, or put the text above it (a later sibling, or a higher z-index); if the cover is meant to hide the text (a panel sliding over it, a modal), add data-allow-overlap to the cover",
        });
      }
      for (const block of measurable) {
        // A transition changes what lies behind both sides' text.
        if (images.outlined.has(block) || inAnyTransition(windows, frame.frame, block.clipId)) {
          continue;
        }
        const skipped = new Set([...(hidden.get(block) ?? []), ...veiled(block, elements, canvas)]);
        const low = lowContrast(images, block, elements, skipped, short);
        if (low === undefined) continue;
        failing[block.place] = low.elements.map((index) => where[index]!);
        add("low_contrast", [block.place], block.place, {
          ...block.at,
          rect: rounded(low.rect),
          message: `contrast ${low.ratio.toFixed(1)}:1 against the background behind "${quote(block.text)}", below ${ILLEGIBLE}:1: the text barely shows`,
          fix: "make the text lighter on a dark background or darker on a light one, or put a backing behind it (a solid or semi-opaque panel, a scrim, a text shadow)",
        });
      }
      return { data };
    },
    sequence: (frames) => settle(holdingTone(frames, context.fps), context.fps),
  };
}

/**
 * A tone held this long, in seconds, is settled. Fill colours are 8-bit, so
 * a slow colour change sampled densely shows one value on a few samples in
 * a row; 0.2 s is below the default spacing of samples, half a second.
 */
const TONE_HOLD = 0.2;

/**
 * Drops `low_contrast` where no element whose cells failed holds its tone
 * (opacity and fill): the text is fading or changing colour, and its
 * contrast is judged once the tone holds. A blinking cursor beside settled
 * text that fails does not excuse the text. A tone holds over a run
 * of consecutive samples that show it equal, when the run lasts `TONE_HOLD`
 * or no sample beside it shows the element's words. Exact values, not the
 * motion rule's rounded state: a slow fade sampled densely changes too
 * little between samples to survive rounding.
 */
function holdingTone(
  frames: { frame: number; data?: ContrastData }[],
  fps: number,
): { frame: number; data?: ContrastData }[] {
  const toneAt = (index: number, place: string) => frames[index]?.data?.tones[place];
  const held = frames.map(() => new Set<string>());
  for (const place of new Set(frames.flatMap((frame) => Object.keys(frame.data?.tones ?? {})))) {
    for (let first = 0; first < frames.length;) {
      const tone = toneAt(first, place);
      if (tone === undefined) {
        first++;
        continue;
      }
      let end = first + 1;
      while (end < frames.length && toneAt(end, place) === tone) end++;
      const lasts = (frames[end - 1]!.frame - frames[first]!.frame) / fps >= TONE_HOLD - 1e-9;
      const alone = toneAt(first - 1, place) === undefined && toneAt(end, place) === undefined;
      if (lasts || alone) {
        for (let index = first; index < end; index++) held[index]!.add(place);
      }
      first = end;
    }
  }
  return frames.map((frame, index) => {
    if (frame.data === undefined) return frame;
    const { failing } = frame.data;
    const candidates = frame.data.candidates.filter(
      (candidate) =>
        candidate.code !== "low_contrast" ||
        candidate.place === undefined ||
        (failing[candidate.place] ?? []).some((place) => held[index]!.has(place)),
    );
    return { ...frame, data: { ...frame.data, candidates } };
  });
}

/** The three images of the text region, and the blocks whose styles could not be forced. */
type TextImages = {
  region: Rect;
  shown: Pixels;
  hidden: Pixels;
  mask: Pixels;
  /** Composited opacity per element index, for each word's expected mask brightness. */
  opacity: (element: number) => number;
  unforced: Set<TextBlock>;
  /** Blocks with a glow or outline: judged for occlusion, not contrast. */
  outlined: Set<TextBlock>;
};

/**
 * A from the forward capture; B and M from the diagnostic view, each a
 * capture clipped to the region holding every readable word. The forced
 * styles go in a stylesheet adopted by the document, and are checked on
 * each text element: where the author's cascade still wins (an
 * important inline style, `background-clip: text`), that element gets an
 * important inline style, in the diagnostic view only, and the block is
 * left unmeasured if even that does not hold.
 */
async function captureText(
  frame: Frame,
  blocks: TextBlock[],
  elements: ProbedElement[],
  canvas: Rect,
): Promise<TextImages | undefined> {
  const ink = union(blocks.flatMap((block) => block.words.map((word) => word.shown)))!;
  const x = Math.max(0, Math.floor(ink.x) - 2);
  const y = Math.max(0, Math.floor(ink.y) - 2);
  const region = {
    x,
    y,
    w: Math.min(canvas.w, Math.ceil(ink.x + ink.w) + 2) - x,
    h: Math.min(canvas.h, Math.ceil(ink.y + ink.h) + 2) - y,
  };
  if (region.w <= 0 || region.h <= 0) return undefined;
  // B and M depend on the region and what paints in it, nothing else: reuse
  // them while every element over the region is unchanged and A is too.
  const scene = sceneKey(region, elements);
  // Only the pixels and the misses are reused: indices into the probe, for
  // opacity and for which blocks went unforced, are this frame's own.
  const last = previous.get(frame.worker);
  const same = last !== undefined && last.scene === scene ? last : undefined;
  // A new scene is measured whatever A shows, so B and M are captured beside A.
  const diagnosing = same === undefined ? diagnose(frame, region) : undefined;
  diagnosing?.catch(() => {});
  let shown: Pixels;
  try {
    shown = await decodePng(await frame.view.screenshot(frame.signal, { clip: region }));
  } finally {
    // The diagnostic view is shared: the next sample must not find it mid-capture.
    await diagnosing?.catch(() => {});
  }
  const measured =
    same !== undefined && equalPixels(same.shown, shown)
      ? same
      : await (diagnosing ?? diagnose(frame, region));
  previous.set(frame.worker, { scene, shown, ...measured });
  // A miss is named by its JSX line and text; the blocks holding that text go unmeasured.
  const holding = (outlined: boolean) =>
    new Set(
      blocks.filter((block) =>
        measured.failed.some(
          (miss) =>
            miss.outlined === outlined &&
            [...block.members].some((index) => elements[index]!.source === miss.source) &&
            block.text.includes(miss.text),
        ),
      ),
    );
  return {
    region,
    shown,
    hidden: measured.hidden,
    mask: measured.mask,
    opacity: (index: number) => elements[index]!.opacity,
    unforced: holding(false),
    outlined: holding(true),
  };
}

/**
 * Text the forced styles do not measure, by JSX line and text: its fill
 * would not take, or it has a glow or outline (`outlined`), which B keeps
 * under the glyphs, so a glow in the text's own colour would read as no
 * contrast. Occlusion still judges outlined text.
 */
type Miss = { source: string; text: string; outlined: boolean };

type Diagnosed = { hidden: Pixels; mask: Pixels; failed: Miss[] };

/**
 * B and M of `region`, captured in the diagnostic view, and the text whose
 * fill would not take. The view keeps the forced stylesheet between samples
 * and the sweep seeks it with that sheet on, so it draws each sample twice,
 * once per mode, starting with the mode it was left in: restoring the page
 * and seeking it bare drew it twice more, half the check's cost on a page
 * of full-frame gradients. The sheets change no layout, only paint.
 */
async function diagnose(frame: Frame, region: Rect): Promise<Diagnosed> {
  const view = await frame.diagnostic();
  const failed: Miss[] = [];
  const capture = async (mode: "kept" | "other") => {
    const forced = await view.evaluate(force, { mode }, frame.signal);
    failed.push(...forced.missed);
    const pixels = await decodePng(await view.screenshot(frame.signal, { clip: region }));
    return { mode: forced.mode, pixels };
  };
  try {
    const first = await capture("kept");
    const second = await capture("other");
    const [hide, mask] = first.mode === "hide" ? [first, second] : [second, first];
    return { hidden: hide.pixels, mask: mask.pixels, failed };
  } finally {
    // Inline styles React may write to on the next seek go back now; the sheet stays.
    await view.evaluate(force, { mode: "release" }, frame.signal);
  }
}

/** Each worker's last measurement, for reuse while nothing over the region changes. */
const previous = new WeakMap<object, Diagnosed & { scene: string; shown: Pixels }>();

/**
 * Everything the probe knows about what paints over `region`: each element
 * reaching into it, with its box, opacity, paint order, paint, visibility,
 * filters and glyphs. A still that replaces live text, a cover sliding in, a
 * layer fading or a colour change in a box all change it (or A); paint the
 * probe cannot see, such as a video frame or canvas pixels, changes A.
 */
function sceneKey(region: Rect, elements: ProbedElement[]): string {
  const where = places(elements);
  return JSON.stringify([
    region,
    elements.flatMap((element, index) =>
      area(intersect(element.visible, region)) > 0
        ? [
            [
              where[index],
              rounded(element.rect),
              Math.round(element.opacity * 1000),
              element.z,
              element.paints,
              element.visibility,
              element.filter,
              element.words.map((word) => rounded(word.ink)),
            ],
          ]
        : [],
    ),
  ]);
}

function equalPixels(a: Pixels, b: Pixels): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.channels === b.channels &&
    Buffer.from(a.data.buffer, a.data.byteOffset, a.data.byteLength).equals(
      Buffer.from(b.data.buffer, b.data.byteOffset, b.data.byteLength),
    )
  );
}

/**
 * Runs in the page. `hide` makes glyph fills transparent and keeps shadows
 * and strokes, which are part of what makes text readable; `mask` paints
 * the text white with no shadow or stroke on black, everything else
 * transparent or hidden, opacity, transforms and clipping unchanged. Each
 * is a stylesheet adopted by the document, with inline fallbacks where the
 * author's cascade wins. `kept` forces the mode whose sheet is adopted (or
 * `hide` on a fresh page), `other` the other one; both return the mode and
 * the stage's elements with text of their own whose fill is still not what
 * was forced after the fallback, by JSX line and text. `release` removes
 * the inline fallbacks and keeps the sheet.
 */
function force(arg: { mode: "kept" | "other" | "release" }): {
  mode: "hide" | "mask";
  missed: Miss[];
} {
  type State = {
    sheets: { hide: CSSStyleSheet; mask: CSSStyleSheet };
    mode: "hide" | "mask";
    styles: [HTMLElement, string | null][];
  };
  const page = window as unknown as { __reelForce?: State };
  const text = "*, *::before, *::after, *::first-letter, *::first-line, *::marker";
  if (page.__reelForce === undefined) {
    const sheet = (css: string) => {
      const one = new CSSStyleSheet();
      one.replaceSync(css);
      return one;
    };
    page.__reelForce = {
      sheets: {
        hide: sheet(
          `${text} { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; text-emphasis-color: transparent !important; caret-color: transparent !important; }`,
        ),
        mask: sheet(
          `${text} { color: #fff !important; -webkit-text-fill-color: #fff !important; -webkit-text-stroke-width: 0 !important; text-shadow: none !important; text-decoration-color: transparent !important; background: transparent !important; border-color: transparent !important; outline-color: transparent !important; box-shadow: none !important; filter: none !important; backdrop-filter: none !important; mix-blend-mode: normal !important; } img, video, canvas, svg, iframe, object, embed { visibility: hidden !important; } html, body { background: #000 !important; }`,
        ),
      },
      mode: "hide",
      styles: [],
    };
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, page.__reelForce.sheets.hide];
  }
  const state = page.__reelForce;
  for (const [element, style] of state.styles.reverse()) {
    if (style === null) element.removeAttribute("style");
    else element.setAttribute("style", style);
  }
  state.styles = [];
  if (arg.mode === "release") return { mode: state.mode, missed: [] };
  if (arg.mode === "other") {
    const { hide, mask } = state.sheets;
    const from = state.mode === "hide" ? hide : mask;
    state.mode = state.mode === "hide" ? "mask" : "hide";
    document.adoptedStyleSheets = [
      ...document.adoptedStyleSheets.filter((one) => one !== from),
      state.sheets[state.mode],
    ];
  }
  const mode = state.mode;
  const want = mode === "hide" ? "rgba(0, 0, 0, 0)" : "rgb(255, 255, 255)";
  const missed: Miss[] = [];
  const keep = (element: HTMLElement) => {
    if (!state.styles.some(([one]) => one === element)) {
      state.styles.push([element, element.getAttribute("style")]);
    }
  };
  for (const element of document.querySelectorAll<HTMLElement>("[data-reel-stage] *")) {
    const hasText = [...element.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== "",
    );
    const style = getComputedStyle(element);
    // Text may be painted by an ancestor's background clipped to it.
    const clipsText = /\btext\b/.test(style.backgroundClip);
    // M paints nothing but text: a background the author's cascade keeps (an
    // important declaration) would otherwise read as ink.
    const painted =
      mode === "mask" &&
      (style.backgroundImage !== "none" ||
        !/^(transparent|rgba\(.*, 0\))$/.test(style.backgroundColor));
    if (painted && !clipsText) {
      keep(element);
      element.style.setProperty("background", "transparent", "important");
    }
    if (clipsText) {
      keep(element);
      // Drop only the layers clipped to the text; a padding-box layer behind it stays.
      const clips = style.backgroundClip.split(/,\s*/);
      const layers: string[] = [];
      let depth = 0;
      let current = "";
      for (const char of style.backgroundImage) {
        if (char === "(") depth++;
        if (char === ")") depth--;
        if (char === "," && depth === 0) {
          layers.push(current.trim());
          current = "";
        } else current += char;
      }
      layers.push(current.trim());
      const kept = layers.map((layer, i) =>
        mode === "mask" || clips[i % clips.length] === "text" ? "none" : layer,
      );
      element.style.setProperty("background-image", kept.join(", "), "important");
      // The colour paints in the last layer's clip: clipped to the text, it is the fill.
      if (mode === "mask" || clips.at(-1) === "text") {
        element.style.setProperty("background-color", "transparent", "important");
      }
    }
    const named = (outlined: boolean) => ({
      source: element.closest("[data-reel-src]")?.getAttribute("data-reel-src") ?? "",
      text: (element.textContent ?? "").replace(/\s+/g, " ").trim(),
      outlined,
    });
    // The mask sheet removes shadows and strokes, so only `hide` sees them.
    if (
      hasText &&
      mode === "hide" &&
      (style.textShadow !== "none" || parseFloat(style.webkitTextStrokeWidth) > 0)
    ) {
      missed.push(named(true));
    }
    if (!hasText || (style.webkitTextFillColor === want && !clipsText)) continue;
    // The author's cascade won (an important inline style, a layer): set it inline, here only.
    keep(element);
    element.style.setProperty(
      "-webkit-text-fill-color",
      mode === "hide" ? "transparent" : "#fff",
      "important",
    );
    if (getComputedStyle(element).webkitTextFillColor !== want) missed.push(named(false));
  }
  return { mode, missed };
}

/**
 * The words of `block` a cover hides. Geometry proposes the covers: an
 * element painted later (the probe's `z`) with a background or an image,
 * not the word's own element or one of its ancestors (a child of the
 * heading counts), over the word's ink. Pixels decide: ink of M that hiding
 * the fill does not change in A is hidden; when a quarter of a word's ink is
 * hidden and under a cover, the cover hides it. A transparent or faint
 * overlay changes with the fill and never hides; an overlay that touches no
 * ink never counts. `all` has every hidden word; `words`, `covers` and
 * `rect` only those neither the word nor its cover opts out of
 * (`data-allow-overlap`), and not under a layer over the whole canvas: a
 * fade to black, a curtain, a scrim or a vignette is meant to hide text.
 */
function occluded(
  images: TextImages,
  block: TextBlock,
  elements: ProbedElement[],
  canvas: Rect,
  crossing: (a: string | undefined, b: string | undefined) => boolean,
): { all: Set<Word>; words: Set<Word>; covers: number[]; rect: Rect; share: number } | undefined {
  const painters = elements.flatMap((element, index) =>
    element.visibility &&
    (element.paints.includes("background") || element.paints.includes("image")) &&
    element.visible.w > 0 &&
    element.visible.h > 0 &&
    area(intersect(element.visible, block.rect)) > 0 &&
    !crossing(block.clipId, element.clipId)
      ? [index]
      : [],
  );
  if (painters.length === 0) return undefined;
  const all = new Set<Word>();
  const words = new Set<Word>();
  const covers = new Set<number>();
  const rects: Rect[] = [];
  let worst = 0;
  for (const word of block.words) {
    const own = elements[word.element]!;
    const over = painters.filter((index) => {
      const cover = elements[index]!;
      return (
        cover.z > own.z &&
        !ancestorOf(elements, index, word.element) &&
        area(intersect(cover.visible, word.shown)) > 0
      );
    });
    if (over.length === 0) continue;
    let inked = 0;
    let gone = 0;
    let reported = 0;
    const hit = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const opacity = images.opacity(word.element);
    const expected = 255 * opacity;
    // A solid fill that would look like what is behind it shows nothing
    // either way: such a pixel is no evidence of a cover.
    const fill = rgba(own.fill);
    forPixels(images, word.shown, (x, y, at) => {
      if (maxChannel(images.mask, at) < expected * INK) return;
      if (
        fill !== undefined &&
        fillDifference(fill, images.hidden, at) * opacity * fill[3]! < UNCHANGED
      ) {
        return;
      }
      inked++;
      if (difference(images.shown, images.hidden, at) >= UNCHANGED) return;
      // The topmost cover there is the one that hides the pixel.
      let under: number | undefined;
      for (const index of over) {
        if (!inside(elements[index]!.visible, x, y)) continue;
        if (under === undefined || elements[index]!.z > elements[under]!.z) under = index;
      }
      if (under === undefined) return;
      gone++;
      const cover = elements[under]!;
      if (word.allows.overlap || cover.allows.overlap || fullFrame(cover, canvas)) {
        return;
      }
      reported++;
      covers.add(under);
      hit.x0 = Math.min(hit.x0, x);
      hit.y0 = Math.min(hit.y0, y);
      hit.x1 = Math.max(hit.x1, x + 1);
      hit.y1 = Math.max(hit.y1, y + 1);
    });
    if (inked === 0 || gone / inked < HIDDEN) continue;
    all.add(word);
    if (reported / inked < HIDDEN) continue;
    words.add(word);
    worst = Math.max(worst, gone / inked);
    rects.push({ x: hit.x0, y: hit.y0, w: hit.x1 - hit.x0, h: hit.y1 - hit.y0 });
  }
  if (all.size === 0) return undefined;
  return {
    all,
    words,
    covers: [...covers].sort((a, b) => a - b),
    rect: union(rects) ?? block.rect,
    share: worst,
  };
}

/**
 * A computed colour, `rgb(r, g, b)` or `rgba(r, g, b, a)`, as red, green,
 * blue and alpha; `undefined` for a fully transparent fill (text painted by
 * a clipped background) or a form not read here.
 */
function rgba(color: string): number[] | undefined {
  const match = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(color);
  if (match === null) return undefined;
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  return alpha === 0 ? undefined : [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
}

function fillDifference(fill: number[], image: Pixels, at: number): number {
  let most = 0;
  for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(fill[c]! - channel(image, at, c)));
  return most;
}

/**
 * A layer over the whole picture: it shows over the whole canvas, or it is
 * the canvas's size before transforms and shows whole (a fade inside a
 * camera that zooms out). A curtain waiting off the canvas, clipped away or
 * half slid in is not one.
 */
function fullFrame(element: ProbedElement, canvas: Rect): boolean {
  const { rect, layer, visible } = element;
  const isLayer =
    rect.x === layer.x && rect.y === layer.y && rect.w === layer.w && rect.h === layer.h;
  return area(visible) >= area(canvas) - 1 || (isLayer && area(visible) >= area(rect) - 1);
}

/**
 * The words of `block` under a full-frame layer with a background, painted
 * later: a scrim, a dimmed backdrop behind a modal, a fade to black. The
 * layer dims them on purpose, so their contrast is not judged, translucent
 * or not. An `<svg>` or `<canvas>` over the frame is a drawing surface,
 * mostly transparent, not a veil.
 */
function veiled(block: TextBlock, elements: ProbedElement[], canvas: Rect): Word[] {
  const veils = elements.flatMap((element, index) =>
    element.visibility && element.paints.includes("background") && fullFrame(element, canvas)
      ? [index]
      : [],
  );
  return block.words.filter((word) =>
    veils.some(
      (index) =>
        elements[index]!.z > elements[word.element]!.z &&
        !ancestorOf(elements, index, word.element) &&
        area(intersect(elements[index]!.visible, word.shown)) > 0,
    ),
  );
}

function ancestorOf(elements: ProbedElement[], ancestor: number, index: number): boolean {
  for (let at: number | null = index; at !== null; at = elements[at]!.parent) {
    if (at === ancestor) return true;
  }
  return false;
}

/**
 * WCAG contrast of a block's glyphs against what is behind them, at the
 * ink M marks. Each word is cut into cells about one line high; a cell's
 * ratio is between the glyph colour in A and the mean colour behind it in
 * B, so a letter that vanishes into its background has a ratio near 1, and
 * a word half over a bright area fails on that half. The block fails when
 * its worst tenth of cells (its worst cell below ten) is below `ILLEGIBLE`.
 */
function lowContrast(
  images: TextImages,
  block: TextBlock,
  elements: ProbedElement[],
  skipped: Set<Word>,
  short: number,
): { ratio: number; rect: Rect; elements: number[] } | undefined {
  const cells: { ratio: number; rect: Rect; element: number }[] = [];
  for (const word of block.words) {
    // Text below the minimum size is text_too_small's; antialiasing keeps its glyphs from their colour.
    if (skipped.has(word) || word.size < short * MIN_TEXT) continue;
    // A fill below half alpha is a ghost on purpose (a watermark), as text below half opacity is.
    const element = elements[word.element]!;
    if ((rgba(element.fill)?.[3] ?? 1) * element.opacity < READABLE_OPACITY) continue;
    const count = Math.max(1, Math.round(word.shown.w / Math.max(4, word.shown.h)));
    const side = word.shown.w / count;
    const expected = 255 * images.opacity(word.element);
    for (let i = 0; i < count; i++) {
      const cell = { x: word.shown.x + i * side, y: word.shown.y, w: side, h: word.shown.h };
      // An edge pixel shows the glyph blended with what is behind it by its
      // coverage: A = coverage × glyph + (1 − coverage) × B. Summed over the
      // cell's ink and solved for the glyph, so edges do not pull its colour
      // towards the background.
      const glyph = [0, 0, 0];
      const behind = [0, 0, 0];
      let coverage = 0;
      let inked = 0;
      forPixels(images, cell, (_x, _y, at) => {
        const ink = Math.min(1, maxChannel(images.mask, at) / expected);
        if (ink < INK) return;
        for (let c = 0; c < 3; c++) {
          glyph[c]! += channel(images.shown, at, c) - (1 - ink) * channel(images.hidden, at, c);
          behind[c]! += channel(images.hidden, at, c);
        }
        coverage += ink;
        inked++;
      });
      // A cell without ink is the gap of wide letter spacing.
      if (inked < 3) continue;
      const a = luminance(glyph.map((value) => Math.min(255, Math.max(0, value / coverage))));
      const b = luminance(behind.map((value) => value / inked));
      cells.push({
        ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        rect: cell,
        element: word.element,
      });
    }
  }
  if (cells.length === 0) return undefined;
  const sorted = [...cells].sort((a, b) => a.ratio - b.ratio);
  const worst = sorted[Math.floor(sorted.length * 0.1)]!;
  if (worst.ratio >= ILLEGIBLE) return undefined;
  const failed = cells.filter((cell) => cell.ratio < ILLEGIBLE);
  const rect = union(failed.map((cell) => cell.rect))!;
  return { ratio: worst.ratio, rect, elements: [...new Set(failed.map((cell) => cell.element))] };
}

/** Calls `visit` for each whole pixel of `rect` inside the region, with its offset in the images. */
function forPixels(
  images: TextImages,
  rect: Rect,
  visit: (x: number, y: number, at: number) => void,
): void {
  const { region } = images;
  const x0 = Math.max(region.x, Math.round(rect.x));
  const y0 = Math.max(region.y, Math.round(rect.y));
  const x1 = Math.min(region.x + region.w, Math.round(rect.x + rect.w));
  const y1 = Math.min(region.y + region.h, Math.round(rect.y + rect.h));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) visit(x, y, (y - region.y) * region.w + (x - region.x));
  }
}

function channel(image: Pixels, at: number, c: number): number {
  return image.channels < 3
    ? image.data[at * image.channels]!
    : image.data[at * image.channels + c]!;
}

function maxChannel(image: Pixels, at: number): number {
  return Math.max(channel(image, at, 0), channel(image, at, 1), channel(image, at, 2));
}

function difference(one: Pixels, two: Pixels, at: number): number {
  let most = 0;
  for (let c = 0; c < 3; c++)
    most = Math.max(most, Math.abs(channel(one, at, c) - channel(two, at, c)));
  return most;
}

function inside(rect: Rect, x: number, y: number): boolean {
  return (
    x + 0.5 >= rect.x &&
    x + 0.5 <= rect.x + rect.w &&
    y + 0.5 >= rect.y &&
    y + 0.5 <= rect.y + rect.h
  );
}

/** WCAG 2 relative luminance of an sRGB colour with 0–255 channels. */
function luminance([r, g, b]: number[]): number {
  const linear = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r!) + 0.7152 * linear(g!) + 0.0722 * linear(b!);
}
