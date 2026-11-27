// In-page measurement of the frame on screen: one walk of the rendered flat
// tree, across shadow roots and slots, that records each element's own text,
// geometry, opacity and paint order. `reel inspect` derives its rows from it;
// the layout and timing checks extend it. The rules are in the plan
// (Interfaces: `FrameDump`).

import { mountOf } from "./registry.ts";

export type Rect = { x: number; y: number; w: number; h: number };

/** Box paint: what an element draws besides its text. */
export type Paint = "image" | "background" | "border";

/** One rendered element of the current frame. */
export type ProbedElement = {
  /** Mount id of the module whose tree holds it; a module's host belongs to the module it hosts. */
  module: string;
  /** Names exactly this element with `resolve(module, selector)`; `:host` for a module's host. */
  selector: string;
  /** Names it and its siblings of the same tag and classes, and how many elements that is. */
  group: string;
  groupSize: number;
  tag: string;
  /** Index of its flat-tree parent in the list; `null` for the top module's host. */
  parent: number | null;
  /** Its text nodes and child elements in flat-tree order: text as strings, children as indices. */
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
  /** The part of `rect` inside the canvas and every clipping ancestor's padding box. */
  visible: Rect;
  /** Its own opacity times every ancestor's, across shadow boundaries. */
  opacity: number;
  /** Position in paint order over the whole list, 0 painted first. */
  z: number;
  /**
   * In its parent's inline formatting context: `display: inline…` and not
   * taken out of flow (absolute, fixed, float). Inline-blocks count, so
   * per-letter spans fold into their sentence for the text checks.
   */
  inlineLevel: boolean;
  /** Its padding box in canvas pixels, transforms applied: where its own text belongs. */
  padding: Rect;
  /**
   * Where its clipping ancestors let it paint, without the canvas, per axis:
   * an axis no ancestor clips is unbounded. `null` when none clips.
   */
  clip: Rect | null;
  /** The property that clips it, of the innermost clipping ancestor (`overflow: hidden`, `overflow-x: clip`). */
  clipBy: string | null;
  /** Its own text, one entry per run of non-space characters and line. */
  words: ProbedWord[];
  /** Its computed font size times every transform scale on it and its ancestors. */
  fontSize: number;
  /** The `filter`s on it and its ancestors, outermost first; `""` when none. */
  filter: string;
  /** Its text is painted by a background through `background-clip: text`. */
  clipText: boolean;
  /** `data-allow-overflow`, `data-allow-overlap` and `data-hold` on it or a flat-tree ancestor, a module's host included. */
  allows: { overflow: boolean; overlap: boolean; hold: boolean };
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
  opacity: number;
  /** Product of the transform scales of every ancestor. */
  scale: number;
  allows: ProbedElement["allows"];
  filter: string;
  /** Clip for in-flow descendants, and for those whose containing block is the nearest positioned or "fixed containing" one. */
  clip: Clip;
  absClip: Clip;
  fixedClip: Clip;
  /** Paint-order key prefixes of the nearest stacking context and the nearest positioned or stacking element. */
  stackKey: number[];
  groupKey: number[];
  /** The parent lays out flex or grid items, which take `z-index` without being positioned. */
  parentLaysOutItems: boolean;
};

/**
 * Walks the flat tree under `stage` and returns every element with a box,
 * except subtrees under `display: none` or below `MIN_OPACITY`, in flat-tree
 * order; `z` gives paint order.
 */
export function probe(stage: Element, width: number, height: number): ProbedElement[] {
  const origin = stage.getBoundingClientRect();
  const range = document.createRange();
  const canvas = { x: 0, y: 0, w: width, h: height };
  const list: ProbedElement[] = [];
  const keys: number[][] = [];
  const selectors = new Selectors();
  const groupSizes = new Map<string, number>();

  /** Walks `element` and records it, or for an element no selector can reach, only its subtree, into `into`. */
  const visit = (element: Element, context: Context, into: (string | number)[]): void => {
    const style = getComputedStyle(element);
    if (style.display === "none") return;
    const opacity = context.opacity * Number(style.opacity);
    if (opacity < MIN_OPACITY) return;
    const index = list.length;
    const host = element.shadowRoot !== null && mountOf(element.shadowRoot) !== undefined;
    // Inside an authored shadow root (not a module's) no module selector can
    // reach an element, so its text and children count for the nearest
    // reachable ancestor, which is where slotted light content lives.
    const root = element.getRootNode();
    const reachable = host || !(root instanceof ShadowRoot) || mountOf(element) !== undefined;
    const position = style.position;
    const clip =
      position === "absolute"
        ? context.absClip
        : position === "fixed"
          ? context.fixedClip
          : context.clip;
    const bounds = element.getBoundingClientRect();
    const rect = {
      x: bounds.x - origin.x,
      y: bounds.y - origin.y,
      w: bounds.width,
      h: bounds.height,
    };
    const scale = context.scale * scaleOf(style);
    const filter =
      style.filter === "none" ? context.filter : `${context.filter} ${style.filter}`.trim();
    const allows = {
      overflow: context.allows.overflow || element.hasAttribute("data-allow-overflow"),
      overlap: context.allows.overlap || element.hasAttribute("data-allow-overlap"),
      hold: context.allows.hold || element.hasAttribute("data-hold"),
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
    const selector = host ? ":host" : reachable ? selectors.of(element) : "";
    const group = host ? ":host" : reachable ? selectors.group(element) : "";
    let groupSize = groupSizes.get(group);
    if (groupSize === undefined) {
      groupSize = host || !reachable ? 1 : selectors.query(root as ParentNode, group).count;
      groupSizes.set(group, groupSize);
    }
    const entry: ProbedElement = {
      module: (host ? mountOf(element.shadowRoot!) : mountOf(element)) ?? "",
      selector,
      group,
      groupSize,
      tag,
      parent: context.parent,
      content: [],
      inline:
        style.display === "inline" &&
        !REPLACED.has(tag) &&
        !host &&
        !positioned &&
        !stacking &&
        style.opacity === "1" &&
        paints.length === 0,
      paints,
      visibility: style.visibility === "visible",
      rect,
      visible: intersect(intersect(rect, clip.rect), canvas),
      opacity,
      z: 0,
      inlineLevel:
        style.display.startsWith("inline") &&
        !host &&
        position !== "absolute" &&
        position !== "fixed" &&
        style.float === "none",
      padding: paddingBox(element, style, rect),
      clip: clip.by === null ? null : clip.rect,
      clipBy: clip.by,
      words: [],
      fontSize: parseFloat(style.fontSize) * scale,
      filter,
      clipText: style.backgroundClip === "text",
      allows,
    };
    if (reachable) {
      list.push(entry);
      keys.push(key);
      into.push(index);
    }
    if (tag === "svg") return;

    // `overflow` clips descendants to the padding box, inside the border, on
    // each axis whose value is not `visible`: `overflow-x: clip` leaves y free.
    const clipsX = style.overflowX !== "visible";
    const clipsY = style.overflowY !== "visible";
    const inner: Clip =
      clipsX || clipsY
        ? {
            rect: intersect(clip.rect, {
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
        : clip;
    const contains = containsFixed(style);
    const next: Context = {
      parent: reachable ? index : context.parent,
      opacity,
      scale,
      allows,
      filter,
      clip: inner,
      absClip: positioned || contains ? inner : context.absClip,
      fixedClip: contains ? inner : context.fixedClip,
      stackKey,
      groupKey,
      parentLaysOutItems: /(^|\s|-)(flex|grid)$/.test(style.display),
    };
    const content = reachable ? entry.content : into;
    for (const node of flatChildren(element)) {
      if (node.nodeType === Node.TEXT_NODE) {
        content.push(node.textContent ?? "");
        if (reachable) words(node as Text, style, range, origin, entry.words);
      } else if (node instanceof HTMLBRElement) {
        // A line break separates words as a space does.
        content.push("\n");
      } else if (node instanceof Element) visit(node, next, content);
    }
  };

  const top: Context = {
    parent: null,
    opacity: 1,
    scale: 1,
    allows: { overflow: false, overlap: false, hold: false },
    filter: "",
    clip: { rect: UNCLIPPED, by: null },
    absClip: { rect: UNCLIPPED, by: null },
    fixedClip: { rect: UNCLIPPED, by: null },
    stackKey: [],
    groupKey: [],
    parentLaysOutItems: false,
  };
  for (const child of stage.children) visit(child, top, []);
  const order = keys.map((_, i) => i).sort((a, b) => compareKeys(keys[a]!, keys[b]!));
  order.forEach((index, z) => {
    list[index]!.z = z;
  });
  return list;
}

/** No clipping ancestor: a finite stand-in for the infinite plane, so rect arithmetic stays finite. */
const UNCLIPPED: Rect = { x: -1e9, y: -1e9, w: 2e9, h: 2e9 };

/** A clipping region and the property that makes it; `by` is `null` when nothing clips. */
type Clip = { rect: Rect; by: string | null };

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
      // Content area = font ascent + descent, at the run's on-screen scale.
      const scale = box.h / (metrics.fontAscent + metrics.fontDescent);
      const baseline = box.y + metrics.fontAscent * scale;
      // A run broken over lines keeps its box across; its ink is the box's.
      const whole = boxes.length === 1;
      const left = whole ? box.x - metrics.left * scale : box.x;
      const right = whole ? box.x + metrics.right * scale : box.x + box.w;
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

/**
 * The nodes the browser renders as children: a host's shadow root, a slot's
 * assigned nodes (or its fallback content), else the element's own children.
 */
function flatChildren(element: Element): Iterable<Node> {
  if (element.shadowRoot !== null) return element.shadowRoot.childNodes;
  if (element instanceof HTMLSlotElement) {
    const assigned = element.assignedNodes({ flatten: true });
    if (assigned.length > 0) return assigned;
  }
  return element.childNodes;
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
    // gives it: checked in Chromium in slice 3 (test/fixtures/probe).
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

/**
 * Selectors for the elements of one probe. Each query a selector needs is
 * run once per tree and each parent's children are indexed once, so a frame
 * of a thousand per-letter spans costs a few queries, not a million.
 */
class Selectors {
  private readonly selectors = new Map<Element, string>();
  private readonly queries = new Map<
    ParentNode,
    Map<string, { count: number; first: Element | null }>
  >();
  private readonly siblings = new Map<
    Element | ParentNode,
    { own: Map<string, number>; type: Map<Element, number> }
  >();

  /**
   * A selector that matches only `element` in its tree, in order of
   * preference: a unique `#id`, a unique class, unique tag and classes, else
   * a child path from the nearest ancestor that has one, anchored at `:host`.
   */
  of(element: Element): string {
    const cached = this.selectors.get(element);
    if (cached !== undefined) return cached;
    const root = element.getRootNode() as ParentNode;
    const unique = (selector: string) => {
      const found = this.query(root, selector);
      return found.count === 1 && found.first === element;
    };
    const tag = element.localName;
    const classes = [...element.classList].map((name) => `.${CSS.escape(name)}`);
    const own = `${CSS.escape(tag)}${classes.join("")}`;
    const candidates = [
      ...(element.id === "" ? [] : [`#${CSS.escape(element.id)}`]),
      ...classes,
      own,
    ];
    let selector = candidates.find(unique);
    if (selector === undefined) {
      const parent = element.parentElement;
      const prefix = parent === null ? ":host" : this.of(parent);
      const index = this.index(parent ?? root);
      let count = index.own.get(own);
      if (count === undefined) {
        count = [...(parent ?? (root as Element)).children].filter((one) =>
          one.matches(own),
        ).length;
        index.own.set(own, count);
      }
      selector = `${prefix} > ${count === 1 ? own : `${CSS.escape(tag)}:nth-of-type(${index.type.get(element)! + 1})`}`;
    }
    this.selectors.set(element, selector);
    return selector;
  }

  /** Matches `element` and its siblings that share its tag and classes. */
  group(element: Element): string {
    const parent = element.parentElement;
    const classes = [...element.classList].map((name) => `.${CSS.escape(name)}`).join("");
    return `${parent === null ? ":host" : this.of(parent)} > ${CSS.escape(element.localName)}${classes}`;
  }

  /** How many elements of `root` match `selector`, and the first. */
  query(root: ParentNode, selector: string): { count: number; first: Element | null } {
    let byRoot = this.queries.get(root);
    if (byRoot === undefined) {
      byRoot = new Map();
      this.queries.set(root, byRoot);
    }
    let found = byRoot.get(selector);
    if (found === undefined) {
      const all = root.querySelectorAll(selector);
      found = { count: all.length, first: all[0] ?? null };
      byRoot.set(selector, found);
    }
    return found;
  }

  private index(parent: Element | ParentNode) {
    let index = this.siblings.get(parent);
    if (index === undefined) {
      const type = new Map<Element, number>();
      const seen = new Map<string, number>();
      for (const child of (parent as Element).children) {
        const n = seen.get(child.localName) ?? 0;
        type.set(child, n);
        seen.set(child.localName, n + 1);
      }
      index = { own: new Map(), type };
      this.siblings.set(parent, index);
    }
    return index;
  }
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
