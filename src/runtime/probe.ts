// In-page measurement of the frame on screen: one walk of the visible flat
// tree, across shadow roots, that `reel inspect` reads and the layout and
// timing checks extend. Rules for what counts as visible are in the plan
// (Interfaces: `FrameDump`).

import { mountOf } from "./registry.ts";

export type Rect = { x: number; y: number; w: number; h: number };

/** What makes an element worth listing: it puts pixels on the frame. */
export type Paint = "text" | "image" | "background" | "border";

/** One element that paints something visible in the current frame. */
export type VisibleElement = {
  /** Mount id of the module whose shadow tree holds it; a host belongs to the module it hosts. */
  module: string;
  /** Matches exactly this element in the module's shadow root; `:host` for the module's host. */
  selector: string;
  /** Selector for this element and its siblings with the same tag and classes. */
  group: string;
  /** Text it paints, whitespace collapsed, including inline descendants that paint only text. */
  text?: string;
  paints: Paint[];
  /** Border box in canvas pixels, transforms applied (the axis-aligned bounds). */
  rect: Rect;
  /** The part of `rect` inside the canvas and every clipping ancestor. */
  visible: Rect;
  /** Its own opacity times every ancestor's, across shadow boundaries. */
  opacity: number;
  /** Position in paint order, 0 painted first. */
  z: number;
};

/** Below this composited opacity an element counts as invisible. */
const MIN_OPACITY = 0.01;

const REPLACED = new Set(["IMG", "SVG", "CANVAS", "VIDEO", "IFRAME", "OBJECT", "EMBED"]);

type Context = {
  opacity: number;
  /** Clip for in-flow descendants, and for those whose containing block is the nearest positioned or fixed one. */
  clip: Rect;
  absClip: Rect;
  fixedClip: Rect;
  /** Paint-order key prefixes of the nearest stacking context and the nearest positioned or stacking element. */
  stackKey: number[];
  groupKey: number[];
  /** The parent lays out flex or grid items, which take `z-index` without being positioned. */
  parentLaysOutItems: boolean;
};

type Found = { element: VisibleElement; key: number[] };

/**
 * Walks the flat tree under `stage` and returns every element that paints
 * something visible on the `width` × `height` canvas, in paint order.
 */
export function probe(stage: Element, width: number, height: number): VisibleElement[] {
  const origin = stage.getBoundingClientRect();
  const canvas = { x: 0, y: 0, w: width, h: height };
  const found: Found[] = [];
  const selectors = new Map<Element, string>();
  let order = 0;

  const visit = (element: Element, context: Context): void => {
    const style = getComputedStyle(element);
    if (style.display === "none") return;
    const opacity = context.opacity * Number(style.opacity);
    if (opacity < MIN_OPACITY) return;
    const index = order++;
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
    // positioned element with z-index auto keeps its positioned descendants in
    // the enclosing stacking context.
    const positioned = position !== "static";
    const zIndex = style.zIndex === "auto" ? undefined : Number(style.zIndex);
    const stacking =
      (zIndex !== undefined && (positioned || context.parentLaysOutItems)) ||
      Number(style.opacity) < 1 ||
      style.transform !== "none" ||
      style.filter !== "none" ||
      style.mixBlendMode !== "normal" ||
      style.isolation === "isolate" ||
      position === "fixed" ||
      position === "sticky";
    let key: number[];
    let groupKey = context.groupKey;
    let stackKey = context.stackKey;
    if (positioned || stacking) {
      const z = zIndex ?? 0;
      const layer = z < 0 ? 0 : z > 0 ? 3 : 2;
      groupKey = [...context.stackKey, layer, z, index];
      if (stacking) stackKey = groupKey;
      key = [...groupKey, -1, 0, 0];
    } else {
      key = [...context.groupKey, 1, 0, index];
    }

    const absorbed = isAbsorbed(element, style);
    if (!absorbed && style.visibility === "visible") {
      const paints = paintsOf(element, style);
      const text = collapse(textOf(element.shadowRoot ?? element));
      if (text !== "") paints.unshift("text");
      const visible = intersect(rect, clip);
      if (paints.length > 0 && rect.w > 0 && rect.h > 0 && visible.w > 0 && visible.h > 0) {
        const host = element.shadowRoot !== null && mountOf(element.shadowRoot) !== undefined;
        found.push({
          key,
          element: {
            module: (host ? mountOf(element.shadowRoot) : mountOf(element)) ?? "",
            selector: host ? ":host" : selectorOf(element, selectors),
            group: host ? ":host" : groupOf(element, selectors),
            ...(text === "" ? {} : { text }),
            paints,
            rect,
            visible,
            opacity,
            z: 0,
          },
        });
      }
    }
    if (element.tagName === "svg" || element.tagName === "SVG") return;

    const clips = style.overflowX !== "visible" || style.overflowY !== "visible";
    const inner = clips ? intersect(clip, rect) : clip;
    const containsFixed = style.transform !== "none" || style.filter !== "none";
    const next: Context = {
      opacity,
      clip: inner,
      absClip: positioned || containsFixed ? inner : context.absClip,
      fixedClip: containsFixed ? inner : context.fixedClip,
      stackKey,
      groupKey,
      parentLaysOutItems: /(^|-)(flex|grid)$/.test(style.display),
    };
    for (const child of (element.shadowRoot ?? element).children) visit(child, next);
  };

  const top: Context = {
    opacity: 1,
    clip: canvas,
    absClip: canvas,
    fixedClip: canvas,
    stackKey: [],
    groupKey: [],
    parentLaysOutItems: false,
  };
  for (const child of stage.children) visit(child, top);
  found.sort((a, b) => compareKeys(a.key, b.key));
  return found.map(({ element }, z) => ({ ...element, z }));
}

/**
 * An inline element that paints only text: its text belongs to the nearest
 * listed ancestor, so `<p>a <b>b</b></p>` is one entry. One whose own opacity
 * or visibility differs is listed alone, so a word faded in by a tween shows
 * its own state.
 */
function isAbsorbed(element: Element, style: CSSStyleDeclaration): boolean {
  return (
    style.display === "inline" &&
    !REPLACED.has(element.tagName.toUpperCase()) &&
    element.shadowRoot === null &&
    style.position === "static" &&
    style.transform === "none" &&
    style.opacity === "1" &&
    style.visibility === "visible" &&
    !paintsBox(style)
  );
}

function textOf(node: Element | ShadowRoot): string {
  let text = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) text += child.textContent;
    else if (child instanceof Element && isAbsorbed(child, getComputedStyle(child))) {
      text += textOf(child);
    }
  }
  return text;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function paintsOf(element: Element, style: CSSStyleDeclaration): Paint[] {
  const paints: Paint[] = [];
  if (REPLACED.has(element.tagName.toUpperCase())) paints.push("image");
  if (style.backgroundImage !== "none" || alpha(style.backgroundColor) > 0) {
    paints.push("background");
  }
  if (hasBorder(style)) paints.push("border");
  return paints;
}

function paintsBox(style: CSSStyleDeclaration): boolean {
  return style.backgroundImage !== "none" || alpha(style.backgroundColor) > 0 || hasBorder(style);
}

function hasBorder(style: CSSStyleDeclaration): boolean {
  return (["Top", "Right", "Bottom", "Left"] as const).some(
    (side) =>
      parseFloat(style[`border${side}Width`]) > 0 &&
      !["none", "hidden"].includes(style[`border${side}Style`]) &&
      alpha(style[`border${side}Color`]) > 0,
  );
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
 * A selector that matches only `element` in its shadow root, in order of
 * preference: a unique `#id`, a unique class, unique tag and classes, else a
 * child path from the nearest ancestor that has one, anchored at `:host`.
 */
function selectorOf(element: Element, cache: Map<Element, string>): string {
  const cached = cache.get(element);
  if (cached !== undefined) return cached;
  const root = element.getRootNode() as ShadowRoot | Document;
  const unique = (selector: string) => {
    const matches = root.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === element;
  };
  const tag = element.localName;
  const classes = [...element.classList].map((name) => `.${CSS.escape(name)}`);
  const candidates = [
    ...(element.id === "" ? [] : [`#${CSS.escape(element.id)}`]),
    ...classes,
    `${tag}${classes.join("")}`,
  ];
  let selector = candidates.find(unique);
  if (selector === undefined) {
    const parent = element.parentElement;
    const prefix = parent === null ? ":host" : selectorOf(parent, cache);
    const siblings = [...(parent ?? root).children];
    const own = `${tag}${classes.join("")}`;
    const step =
      siblings.filter((sibling) => sibling.matches(own)).length === 1
        ? own
        : `${tag}:nth-of-type(${siblings.filter((sibling) => sibling.localName === tag).indexOf(element) + 1})`;
    selector = `${prefix} > ${step}`;
  }
  cache.set(element, selector);
  return selector;
}

/** Matches `element` and its siblings that share its tag and classes. */
function groupOf(element: Element, cache: Map<Element, string>): string {
  const parent = element.parentElement;
  const classes = [...element.classList].map((name) => `.${CSS.escape(name)}`).join("");
  return `${parent === null ? ":host" : selectorOf(parent, cache)} > ${element.localName}${classes}`;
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
