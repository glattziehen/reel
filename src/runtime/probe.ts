// In-page measurement of the frame on screen: one walk of the rendered tree
// that records each element's own text, geometry, opacity and paint order,
// the JSX line that drew it and the clip showing it. `reel inspect` derives
// its rows from it; the measured checks read it. The rules are in the plan
// (Interfaces: `FrameDump`).

import type { ClipInfo } from "./index.ts";

export type Rect = { x: number; y: number; w: number; h: number };

/** Box paint: what an element draws besides its text. */
type Paint = "image" | "background" | "border";

/** One rendered element of the current frame. */
export type ProbedElement = {
  /**
   * The JSX line that created it, `src/scenes/intro.tsx:9`, from its
   * `data-reel-src`; an element without one (made by code not compiled
   * against reel's JSX runtime) takes its nearest ancestor's.
   */
  source: string;
  /**
   * Its position among the stage's elements from the same `source`,
   * rendered or not, in document order, 0 first: a label, not an identity.
   * Clips stay mounted, so hiding earlier elements does not change it, but
   * adding or removing one does; `id` follows the node.
   */
  nth: number;
  /**
   * The same number for the same DOM node on every probe of this page: a
   * removed list item does not hand its number to the next. Unique per page only.
   */
  id: number;
  /** Name of the innermost named clip that holds it; a named clip's own element is in that clip. */
  clip?: string;
  /** `ClipInfo.id` of the innermost clip that holds it, named or not; absent outside every clip. */
  clipId?: string;
  tag: string;
  /** Index of its parent in the list; `null` for a child of the stage. */
  parent: number | null;
  /** Its text nodes and child elements in document order: text as strings, children as indices. */
  content: (string | number)[];
  /**
   * Inline, unpositioned, untransformed, own opacity 1 and no box paint:
   * it adds only text to its parent's line, so a reader folds it into the
   * parent when both have the same visibility.
   */
  inline: boolean;
  paints: Paint[];
  /** `visibility: visible`. A visible child of a hidden parent still shows. */
  visibility: boolean;
  /** Border box in canvas pixels, transforms applied (the axis-aligned bounds). */
  rect: Rect;
  /** The part of `rect` inside the canvas, every clipping ancestor's padding box, and its and its ancestors' `inset()` clip paths. */
  visible: Rect;
  /** Its own opacity times every ancestor's. */
  opacity: number;
  /** Position in paint order over the whole list, 0 painted first. */
  z: number;
  /**
   * In its parent's inline formatting context: `display: inline…` and not
   * taken out of flow (absolute, fixed, float). Inline-blocks count, so
   * per-letter spans fold into their sentence for the text checks.
   */
  inlineLevel: boolean;
  /** `display: contents`: no box of its own; its children are laid out by its parent. */
  contents: boolean;
  /** The colour its glyphs are filled with (`-webkit-text-fill-color`), as computed. */
  fill: string;
  /** Its padding box in canvas pixels, transforms applied: where its own text belongs. */
  padding: Rect;
  /**
   * Where its clipping ancestors (and its own `inset()` clip path, as a
   * `wipe` sets) let it paint, without the canvas, per axis: an axis nothing
   * clips is unbounded. `null` when nothing clips.
   */
  clipping: Rect | null;
  /** The property that clips it, innermost first (`overflow: hidden`, `overflow-x: clip`, `clip-path: inset(…)`). */
  clippedBy: string | null;
  /** Its own text, one entry per run of non-space characters and line. */
  words: ProbedWord[];
  /** Its computed font size times every transform scale on it and its ancestors. */
  fontSize: number;
  /** The `filter`s on it and its ancestors, outermost first; `""` when none. */
  filter: string;
  /** `data-allow-overflow`, `data-allow-overlap` and `data-hold` on it or an ancestor. */
  allows: { overflow: boolean; overlap: boolean; hold: boolean };
  /**
   * The border box, transforms applied, of the innermost full-frame layer
   * holding it, itself included: an element the canvas's size before
   * transforms, such as a clip or a camera wrapper that scales the scene.
   * The canvas when there is none.
   */
  layer: Rect;
};

/** A run of non-space characters of an element's text on one line. */
export type ProbedWord = {
  /** `Range.getClientRects`: the font's content area, ascent to descent, wider than the ink. */
  box: Rect;
  /**
   * The glyphs' ink bounds, from the font's metrics (canvas `measureText`)
   * placed on the run's baseline: tight leading lets content areas overlap
   * while the ink does not.
   */
  ink: Rect;
  /** Font size on screen: the computed size scaled as the run's content area is, so projections and `scaleY` count. */
  size: number;
};

/** Below this composited opacity an element and its subtree count as invisible and are not listed. */
const MIN_OPACITY = 0.01;

const REPLACED = new Set(["img", "svg", "canvas", "video", "iframe", "object", "embed"]);

type Context = {
  parent: number | null;
  clip: string | undefined;
  clipId: string | undefined;
  opacity: number;
  /** Product of the transform scales of every ancestor. */
  scale: number;
  allows: ProbedElement["allows"];
  filter: string;
  layer: Rect;
  /** Clip for in-flow descendants, and for those whose containing block is the nearest positioned or "fixed containing" one. */
  clipping: Clipping;
  absClipping: Clipping;
  fixedClipping: Clipping;
  /** Paint-order key prefixes of the nearest stacking context and the nearest positioned or stacking element. */
  stackKey: number[];
  groupKey: number[];
  /** The parent lays out flex or grid items, which take `z-index` without being positioned. */
  parentLaysOutItems: boolean;
};

/**
 * Walks the tree under `stage` (the `<Reel>`'s element) and returns every
 * element with a box, except subtrees under `display: none` or below
 * `MIN_OPACITY`, in document order; `z` gives paint order. Shadow trees are
 * not entered: an element there paints as part of its host. `clips` maps
 * each clip's element to its info, for `clipId`.
 */
export function probe(
  stage: HTMLElement,
  width: number,
  height: number,
  clips: Map<Element, ClipInfo>,
): ProbedElement[] {
  const origin = stage.getBoundingClientRect();
  const range = document.createRange();
  const canvas = { x: 0, y: 0, w: width, h: height };
  const list: ProbedElement[] = [];
  const keys: number[][] = [];
  const labels = sourcesOf(stage);

  /** Records `element` and its subtree; returns its index, or `undefined` when it is not rendered. */
  const visit = (element: Element, context: Context): number | undefined => {
    const style = getComputedStyle(element);
    if (style.display === "none") return undefined;
    const opacity = context.opacity * Number(style.opacity);
    if (opacity < MIN_OPACITY) return undefined;
    const index = list.length;
    const position = style.position;
    const bounds = element.getBoundingClientRect();
    const rect = {
      x: bounds.x - origin.x,
      y: bounds.y - origin.y,
      w: bounds.width,
      h: bounds.height,
    };
    // `clip-path` clips the element itself and every descendant, whatever
    // its containing block; `inset()` is what a `wipe` sets.
    const cut = insetOf(style.clipPath, element as HTMLElement, rect);
    const clipped = (outer: Clipping): Clipping =>
      cut === undefined
        ? outer
        : { rect: intersect(outer.rect, cut), by: `clip-path: ${style.clipPath}` };
    const clipping = clipped(
      position === "absolute"
        ? context.absClipping
        : position === "fixed"
          ? context.fixedClipping
          : context.clipping,
    );
    const scale = context.scale * scaleOf(style);
    // offsetWidth and offsetHeight ignore transforms: a layer stays full-frame while a camera move scales it.
    const layer =
      element instanceof HTMLElement &&
      element.offsetWidth === width &&
      element.offsetHeight === height
        ? rect
        : context.layer;
    const filter =
      style.filter === "none" ? context.filter : `${context.filter} ${style.filter}`.trim();
    const allows = {
      overflow: context.allows.overflow || element.hasAttribute("data-allow-overflow"),
      overlap: context.allows.overlap || element.hasAttribute("data-allow-overlap"),
      // On a <video> or a stepped animated <img>, only while the swap shows
      // its held picture (data-reel-held); on an <audio> it means nothing.
      hold:
        context.allows.hold ||
        (element.hasAttribute("data-hold") &&
          element.localName !== "audio" &&
          ((element.localName !== "video" && !element.hasAttribute("data-reel-image")) ||
            element.hasAttribute("data-reel-held"))),
    };

    // Paint order after CSS 2.1 Appendix E: a positioned element or stacking
    // context paints as a unit at its z level, after in-flow content; a
    // positioned element with z-index auto keeps its positioned descendants
    // in the enclosing stacking context.
    const positioned = position !== "static";
    const zIndex = style.zIndex === "auto" ? undefined : Number(style.zIndex);
    const stacking = createsStackingContext(style, positioned, context.parentLaysOutItems);
    let key: number[];
    let groupKey = context.groupKey;
    let stackKey = context.stackKey;
    if (positioned || stacking) {
      const z = zIndex !== undefined && (positioned || context.parentLaysOutItems) ? zIndex : 0;
      const layer = z < 0 ? 0 : z > 0 ? 3 : 2;
      groupKey = [...context.stackKey, layer, z, index];
      if (stacking) stackKey = groupKey;
      key = [...groupKey, -1, 0, 0];
    } else {
      key = [...context.groupKey, 1, 0, index];
    }

    const tag = element.localName;
    const paints = paintsOf(tag, style);
    // Every element `visit` reaches, the walk of the whole subtree reached too.
    const { source, nth } = labels.get(element)!;
    const clip = element.hasAttribute("data-reel-clip")
      ? (element.getAttribute("data-reel-name") ?? context.clip)
      : context.clip;
    const clipId = clips.get(element)?.id ?? context.clipId;
    const entry: ProbedElement = {
      source,
      nth,
      id: idOf(element),
      ...(clip === undefined ? {} : { clip }),
      ...(clipId === undefined ? {} : { clipId }),
      tag,
      parent: context.parent,
      content: [],
      inline:
        style.display === "inline" &&
        !REPLACED.has(tag) &&
        !positioned &&
        !stacking &&
        style.opacity === "1" &&
        paints.length === 0,
      paints,
      visibility: style.visibility === "visible",
      rect,
      visible: intersect(intersect(rect, clipping.rect), canvas),
      opacity,
      z: 0,
      inlineLevel:
        style.display.startsWith("inline") &&
        position !== "absolute" &&
        position !== "fixed" &&
        style.float === "none",
      padding: paddingBox(element, style, rect),
      clipping: clipping.by === null ? null : clipping.rect,
      clippedBy: clipping.by,
      words: [],
      fontSize: parseFloat(style.fontSize) * scale,
      filter,
      contents: style.display === "contents",
      fill: style.webkitTextFillColor,
      allows,
      layer,
    };
    list.push(entry);
    keys.push(key);
    if (tag === "svg") return index;

    // `overflow` clips descendants to the padding box, inside the border, on
    // each axis whose value is not `visible`: `overflow-x: clip` leaves y free.
    const clipsX = style.overflowX !== "visible";
    const clipsY = style.overflowY !== "visible";
    const inner: Clipping =
      clipsX || clipsY
        ? {
            rect: intersect(clipping.rect, {
              x: clipsX ? entry.padding.x : UNCLIPPED.x,
              w: clipsX ? entry.padding.w : UNCLIPPED.w,
              y: clipsY ? entry.padding.y : UNCLIPPED.y,
              h: clipsY ? entry.padding.h : UNCLIPPED.h,
            }),
            by:
              style.overflowX === style.overflowY
                ? `overflow: ${style.overflowX}`
                : [
                    clipsX ? `overflow-x: ${style.overflowX}` : "",
                    clipsY ? `overflow-y: ${style.overflowY}` : "",
                  ]
                    .filter(Boolean)
                    .join("; "),
          }
        : clipping;
    const contains = containsFixed(style);
    const next: Context = {
      parent: index,
      clip,
      clipId,
      opacity,
      scale,
      allows,
      filter,
      layer,
      clipping: inner,
      absClipping: positioned || contains ? inner : clipped(context.absClipping),
      fixedClipping: contains ? inner : clipped(context.fixedClipping),
      stackKey,
      groupKey,
      parentLaysOutItems: /(^|\s|-)(flex|grid)$/.test(style.display),
    };
    for (const node of element.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        entry.content.push(node.textContent ?? "");
        words(node as Text, style, range, origin, entry.words);
      } else if (node instanceof HTMLBRElement) {
        // A line break separates words as a space does.
        entry.content.push("\n");
      } else if (node instanceof Element) {
        const child = visit(node, next);
        if (child !== undefined) entry.content.push(child);
      }
    }
    return index;
  };

  const top: Context = {
    parent: null,
    clip: undefined,
    clipId: undefined,
    opacity: 1,
    scale: 1,
    allows: { overflow: false, overlap: false, hold: false },
    filter: "",
    layer: canvas,
    clipping: { rect: UNCLIPPED, by: null },
    absClipping: { rect: UNCLIPPED, by: null },
    fixedClipping: { rect: UNCLIPPED, by: null },
    stackKey: [],
    groupKey: [],
    parentLaysOutItems: false,
  };
  for (const child of stage.children) visit(child, top);
  const order = keys.map((_, i) => i).sort((a, b) => compareKeys(keys[a]!, keys[b]!));
  order.forEach((index, z) => {
    list[index]!.z = z;
  });
  return list;
}

const ids = new WeakMap<Element, number>();
let nextId = 0;

function idOf(element: Element): number {
  const known = ids.get(element);
  if (known !== undefined) return known;
  ids.set(element, nextId);
  return nextId++;
}

/**
 * Each element's `source` and `nth`: a walk of the whole subtree, hidden
 * parts included, that reads no style, so it costs little beside `visit`.
 * An element without a `data-reel-src` takes its nearest ancestor's.
 */
function sourcesOf(stage: Element): Map<Element, { source: string; nth: number }> {
  const counts = new Map<string, number>();
  const labels = new Map<Element, { source: string; nth: number }>();
  const walk = (element: Element, inherited: string) => {
    const source = element.getAttribute("data-reel-src") ?? inherited;
    const nth = counts.get(source) ?? 0;
    counts.set(source, nth + 1);
    labels.set(element, { source, nth });
    // `visit` stops at an <svg> too: its parts paint as the svg.
    if (element.localName === "svg") return;
    for (const child of element.children) walk(child, source);
  };
  const top = stage.getAttribute("data-reel-src") ?? "";
  for (const child of stage.children) walk(child, top);
  return labels;
}

/** No clipping ancestor: a finite stand-in for the infinite plane, so rect arithmetic stays finite. */
const UNCLIPPED: Rect = { x: -1e9, y: -1e9, w: 2e9, h: 2e9 };

/**
 * The region an `inset()` clip path leaves of `rect`, the transformed border
 * box. Insets resolve against the untransformed box and scale as it does.
 * Other clip paths (circles, polygons, paths) are not measured and clip
 * nothing here.
 */
function insetOf(clipPath: string, element: HTMLElement, rect: Rect): Rect | undefined {
  const match = /^inset\((.*)\)$/.exec(clipPath);
  if (match === null) return undefined;
  const width = element.offsetWidth || rect.w;
  const height = element.offsetHeight || rect.h;
  const sx = width > 0 ? rect.w / width : 1;
  const sy = height > 0 ? rect.h / height : 1;
  // A `round` radius only rounds corners inside the inset box.
  const values = match[1]!.split(" round ")[0]!.match(/calc\([^)]*\)|\S+/g) ?? [];
  const [top = "0", right = top, bottom = top, left = right] = values;
  const t = length(top, height) * sy;
  const r = length(right, width) * sx;
  const b = length(bottom, height) * sy;
  const l = length(left, width) * sx;
  return {
    x: rect.x + l,
    y: rect.y + t,
    w: Math.max(0, rect.w - l - r),
    h: Math.max(0, rect.h - t - b),
  };
}

/** A computed length in px: `12px`, `25%` of `of`, or a `calc()` that sums such terms. */
function length(value: string, of: number): number {
  let total = 0;
  for (const term of value.matchAll(/([+-]?)\s*(\d*\.?\d+(?:e[+-]?\d+)?)(%|px)?/g)) {
    const number = Number(term[2]) * (term[1] === "-" ? -1 : 1);
    total += term[3] === "%" ? (number / 100) * of : number;
  }
  return total;
}

/** A clipping region and the property that makes it; `by` is `null` when nothing clips. */
type Clipping = { rect: Rect; by: string | null };

/**
 * Appends each run of non-space characters of `text`, per line, with its ink
 * bounds and on-screen size, to `into`. `style` is the text's parent's.
 */
function words(
  text: Text,
  style: CSSStyleDeclaration,
  range: Range,
  origin: DOMRect,
  into: ProbedWord[],
): void {
  const size = parseFloat(style.fontSize);
  for (const match of text.data.matchAll(/\S+/g)) {
    range.setStart(text, match.index);
    range.setEnd(text, match.index + match[0].length);
    const boxes = [...range.getClientRects()].filter((box) => box.width > 0 && box.height > 0);
    if (boxes.length === 0) continue;
    const metrics = measure(match[0], style);
    for (const one of boxes) {
      const box = { x: one.x - origin.x, y: one.y - origin.y, w: one.width, h: one.height };
      if (metrics === undefined) {
        into.push({ box, ink: box, size });
        continue;
      }
      // Content area = font ascent + descent, at the run's on-screen scale;
      // across, the advance width, so a scaleX(2) widens the ink as well.
      const scale = box.h / (metrics.fontAscent + metrics.fontDescent);
      const scaleX = metrics.width > 0 ? box.w / metrics.width : scale;
      const baseline = box.y + metrics.fontAscent * scale;
      // A run broken over lines keeps its box across; its ink is the box's.
      const whole = boxes.length === 1;
      const left = whole ? box.x - metrics.left * scaleX : box.x;
      const right = whole ? box.x + metrics.right * scaleX : box.x + box.w;
      into.push({
        box,
        ink: {
          x: left,
          y: baseline - metrics.ascent * scale,
          w: Math.max(0, right - left),
          h: Math.max(0, (metrics.ascent + metrics.descent) * scale),
        },
        size: size * scale,
      });
    }
  }
}

type Metrics = {
  fontAscent: number;
  fontDescent: number;
  ascent: number;
  descent: number;
  left: number;
  right: number;
  /** Advance width. */
  width: number;
};

let measurer: OffscreenCanvasRenderingContext2D | null | undefined;
const measured = new Map<string, Metrics | undefined>();

/** The run's metrics in its font at its computed size, cached by font and text. */
function measure(run: string, style: CSSStyleDeclaration): Metrics | undefined {
  const text =
    style.textTransform === "uppercase"
      ? run.toUpperCase()
      : style.textTransform === "lowercase"
        ? run.toLowerCase()
        : run;
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const key = `${font}|${style.letterSpacing}|${text}`;
  if (measured.has(key)) return measured.get(key);
  measurer ??= new OffscreenCanvas(1, 1).getContext("2d");
  let result: Metrics | undefined;
  if (measurer !== null) {
    measurer.font = font;
    measurer.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
    const m = measurer.measureText(text);
    if (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent > 0) {
      result = {
        fontAscent: m.fontBoundingBoxAscent,
        fontDescent: m.fontBoundingBoxDescent,
        ascent: m.actualBoundingBoxAscent,
        descent: m.actualBoundingBoxDescent,
        left: m.actualBoundingBoxLeft,
        right: m.actualBoundingBoxRight,
        width: m.width,
      };
    }
  }
  measured.set(key, result);
  return result;
}

/** How much an element's own `transform` and `scale` enlarge it: the square root of the area factor. */
function scaleOf(style: CSSStyleDeclaration): number {
  let factor = 1;
  if (style.transform !== "none") {
    const m = new DOMMatrixReadOnly(style.transform);
    factor *= Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  }
  if (style.scale !== "none") {
    const [x = 1, y = x] = style.scale.split(/\s+/).map(Number);
    factor *= Math.sqrt(Math.abs(x * y));
  }
  return factor;
}

const STACKING_WILL_CHANGE =
  /(^|,\s*)(opacity|transform|translate|rotate|scale|filter|backdrop-filter|perspective|clip-path|mask|mask-image|mask-border|isolation|mix-blend-mode|contain|offset-path)(\s*,|$)/;
const CONTAINING_WILL_CHANGE =
  /(^|,\s*)(transform|translate|rotate|scale|filter|backdrop-filter|perspective|contain|offset-path)(\s*,|$)/;

/** The properties that make an element a stacking context (CSS Positioned Layout, Chromium). */
function createsStackingContext(
  style: CSSStyleDeclaration,
  positioned: boolean,
  flexOrGridItem: boolean,
): boolean {
  return (
    style.position === "fixed" ||
    style.position === "sticky" ||
    (style.zIndex !== "auto" && (positioned || flexOrGridItem)) ||
    Number(style.opacity) < 1 ||
    style.mixBlendMode !== "normal" ||
    style.isolation === "isolate" ||
    style.clipPath !== "none" ||
    style.maskImage !== "none" ||
    STACKING_WILL_CHANGE.test(style.willChange) ||
    containsFixed(style)
  );
}

/**
 * The properties that make an element the containing block of fixed (and so
 * also absolute) descendants; each of them also makes a stacking context.
 */
function containsFixed(style: CSSStyleDeclaration): boolean {
  return (
    style.transform !== "none" ||
    style.translate !== "none" ||
    style.rotate !== "none" ||
    style.scale !== "none" ||
    style.perspective !== "none" ||
    style.filter !== "none" ||
    style.backdropFilter !== "none" ||
    style.offsetPath !== "none" ||
    // `container-type` is neither, despite the layout containment the spec
    // gives it: checked in Chromium.
    /\b(layout|paint|strict|content)\b/.test(style.contain) ||
    CONTAINING_WILL_CHANGE.test(style.willChange)
  );
}

function paintsOf(tag: string, style: CSSStyleDeclaration): Paint[] {
  const paints: Paint[] = [];
  if (REPLACED.has(tag)) paints.push("image");
  if (style.backgroundImage !== "none" || alpha(style.backgroundColor) > 0) {
    paints.push("background");
  }
  if (hasBorder(style)) paints.push("border");
  return paints;
}

function hasBorder(style: CSSStyleDeclaration): boolean {
  return (["Top", "Right", "Bottom", "Left"] as const).some(
    (side) =>
      parseFloat(style[`border${side}Width`]) > 0 &&
      !["none", "hidden"].includes(style[`border${side}Style`]) &&
      alpha(style[`border${side}Color`]) > 0,
  );
}

/** The padding box's bounds: the border box inset by the borders, scaled as the box is. */
function paddingBox(element: Element, style: CSSStyleDeclaration, rect: Rect): Rect {
  const html = element as HTMLElement;
  const sx = html.offsetWidth > 0 ? rect.w / html.offsetWidth : 1;
  const sy = html.offsetHeight > 0 ? rect.h / html.offsetHeight : 1;
  const left = parseFloat(style.borderLeftWidth) * sx;
  const top = parseFloat(style.borderTopWidth) * sy;
  const right = parseFloat(style.borderRightWidth) * sx;
  const bottom = parseFloat(style.borderBottomWidth) * sy;
  return {
    x: rect.x + left,
    y: rect.y + top,
    w: Math.max(0, rect.w - left - right),
    h: Math.max(0, rect.h - top - bottom),
  };
}

/** Alpha of a computed colour: `rgb()`, `rgba()`, or a colour function with `/ alpha`. */
function alpha(color: string): number {
  if (color === "transparent") return 0;
  const rgba = /^rgba\(.*,\s*([\d.e+-]+)\)$/.exec(color);
  if (rgba !== null) return Number(rgba[1]);
  const slash = /\/\s*([\d.e+-]+%?)\s*\)$/.exec(color);
  if (slash !== null) {
    const value = slash[1]!;
    return value.endsWith("%") ? Number(value.slice(0, -1)) / 100 : Number(value);
  }
  return 1;
}

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
}

function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  }
  return a.length - b.length;
}
