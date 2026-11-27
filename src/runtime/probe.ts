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
};

/** Below this composited opacity an element and its subtree count as invisible and are not listed. */
const MIN_OPACITY = 0.01;

const REPLACED = new Set(["img", "svg", "canvas", "video", "iframe", "object", "embed"]);

type Context = {
  parent: number | null;
  opacity: number;
  /** Clip for in-flow descendants, and for those whose containing block is the nearest positioned or "fixed containing" one. */
  clip: Rect;
  absClip: Rect;
  fixedClip: Rect;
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
  const canvas = { x: 0, y: 0, w: width, h: height };
  const list: ProbedElement[] = [];
  const keys: number[][] = [];
  const selectors = new Map<Element, string>();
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
    const selector = host ? ":host" : reachable ? selectorOf(element, selectors) : "";
    const group = host ? ":host" : reachable ? groupOf(element, selectors) : "";
    let groupSize = groupSizes.get(group);
    if (groupSize === undefined) {
      groupSize = host || !reachable ? 1 : (root as ParentNode).querySelectorAll(group).length;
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
      visible: intersect(rect, clip),
      opacity,
      z: 0,
    };
    if (reachable) {
      list.push(entry);
      keys.push(key);
      into.push(index);
    }
    if (tag === "svg") return;

    // `overflow` clips descendants to the padding box: inside the border.
    const clips = style.overflowX !== "visible" || style.overflowY !== "visible";
    const inner = clips ? intersect(clip, paddingBox(element, style, rect)) : clip;
    const contains = containsFixed(style);
    const next: Context = {
      parent: reachable ? index : context.parent,
      opacity,
      clip: inner,
      absClip: positioned || contains ? inner : context.absClip,
      fixedClip: contains ? inner : context.fixedClip,
      stackKey,
      groupKey,
      parentLaysOutItems: /(^|\s|-)(flex|grid)$/.test(style.display),
    };
    const content = reachable ? entry.content : into;
    for (const node of flatChildren(element)) {
      if (node.nodeType === Node.TEXT_NODE) content.push(node.textContent ?? "");
      else if (node instanceof Element) visit(node, next, content);
    }
  };

  const top: Context = {
    parent: null,
    opacity: 1,
    clip: canvas,
    absClip: canvas,
    fixedClip: canvas,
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
 * A selector that matches only `element` in its tree, in order of
 * preference: a unique `#id`, a unique class, unique tag and classes, else a
 * child path from the nearest ancestor that has one, anchored at `:host`.
 */
function selectorOf(element: Element, cache: Map<Element, string>): string {
  const cached = cache.get(element);
  if (cached !== undefined) return cached;
  const root = element.getRootNode() as ParentNode;
  const unique = (selector: string) => {
    const matches = root.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === element;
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
    const prefix = parent === null ? ":host" : selectorOf(parent, cache);
    const siblings = [...(parent ?? (root as Element)).children];
    const step =
      siblings.filter((sibling) => sibling.matches(own)).length === 1
        ? own
        : `${CSS.escape(tag)}:nth-of-type(${siblings.filter((sibling) => sibling.localName === tag).indexOf(element) + 1})`;
    selector = `${prefix} > ${step}`;
  }
  cache.set(element, selector);
  return selector;
}

/** Matches `element` and its siblings that share its tag and classes. */
function groupOf(element: Element, cache: Map<Element, string>): string {
  const parent = element.parentElement;
  const classes = [...element.classList].map((name) => `.${CSS.escape(name)}`).join("");
  return `${parent === null ? ":host" : selectorOf(parent, cache)} > ${CSS.escape(element.localName)}${classes}`;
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
