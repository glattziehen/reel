import { parseSync } from "oxc-parser";
import { finding, type Finding } from "../findings.ts";
import { lineOf, lineStarts } from "./lines.ts";
import type { Ref } from "./refs.ts";
import {
  Analysis,
  keyName,
  nodes,
  type Facts,
  type Node,
  type Scope,
  type Value,
} from "./scope.ts";
import { selectsMedia, transitionTakesTime } from "./style.ts";

/** A parsed script; `undefined` program when it does not parse (TypeScript reports why). */
export type ParsedScript = { program: Node | undefined; lines: number[] };

/** One declaration of an inline `style` object, as CSS: `transition-duration: 300ms`. */
export type InlineDeclaration = { property: string; value: string; line: number };

export type ScriptLint = {
  findings: Finding[];
  /** URLs the file loads: imports, and `src`, `href` and `url()` in its JSX. */
  refs: Ref[];
  /** Imports of a package, whose CSS may declare fonts. */
  packages: string[];
  /** Families the file declares with `new FontFace(…)`. */
  fonts: string[];
  /** The declarations of every inline `style` object, for the style rules. */
  styles: InlineDeclaration[];
};

const NONDETERMINISTIC = new Map([
  ["Date.now", "Date.now()"],
  ["performance.now", "performance.now()"],
  ["Math.random", "Math.random()"],
]);
const TIMERS = new Set(["setTimeout", "setInterval", "requestAnimationFrame"]);
const MEDIA_TAGS = new Set(["video", "audio"]);
/** Attributes that load a URL, and the elements they load on (`*`: any). */
const URL_ATTRIBUTES = new Map([
  ["src", "*"],
  ["poster", "video"],
  ["href", "link image use feImage"],
  ["xlinkHref", "image use feImage"],
]);

export function parseScript(file: string, source: string): ParsedScript {
  const parsed = parseSync(file, source, {
    sourceType: "module",
    lang: file.endsWith(".tsx") ? "tsx" : /\.[mc]?ts$/.test(file) ? "ts" : "jsx",
  });
  return {
    program: parsed.errors.length > 0 ? undefined : (parsed.program as unknown as Node),
    lines: lineStarts(source),
  };
}

/**
 * Lints one parsed script: clocks, timers and `Math.random`, media
 * playback, CSS transitions set from code, and what it loads. Inline style
 * objects are returned for the style rules, which need every file's fonts.
 */
export function lintScript(parsed: ParsedScript, file: string): ScriptLint {
  const result: ScriptLint = { findings: [], refs: [], packages: [], fonts: [], styles: [] };
  const program = parsed.program;
  if (program === undefined) return result;
  const lineAt = (offset: number) => lineOf(parsed.lines, offset);
  const at = (node: Node) => ({ file, line: lineAt(node.start) });
  const report = (one: Finding) => result.findings.push(one);
  const analysis = new Analysis(mediaFacts(program));

  const nondeterministic = (node: Node, what: string) =>
    report(
      finding("nondeterministic_api", {
        ...at(node),
        message: `${what} differs between runs and between seek paths, so the frame is not a function of the frame number`,
        fix:
          what === "Math.random()"
            ? 'use random(seed) from "reel", with a seed per value (an index, or the frame), so every render draws the same'
            : "compute the value from useFrame() (seconds are frame / fps), or use a constant; the clock does not move",
      }),
    );
  const timer = (node: Node, name: string) =>
    report(
      finding("timer_or_raf", {
        ...at(node),
        message: `${name} runs on the wall clock, not on the frame: what it changes differs from render to render`,
        fix: "compute what is shown from useFrame() instead, e.g. progress(frame, from, to) for an animation",
      }),
    );
  const playback = (node: Node, what: string) =>
    report(
      finding("media_playback_call", {
        ...at(node),
        message: `${what} plays media on the wall clock, not on the frame`,
        fix: "remove it; reel shows the video's frame for each frame and mixes <audio> at render",
      }),
    );
  const transition = (node: Node, what: string) =>
    report(
      finding("css_transition", {
        ...at(node),
        message: `${what} animates on the wall clock, not on the frame`,
        fix: "remove the transition and compute the changing value from useFrame(), e.g. opacity: progress(frame, 0, 15)",
      }),
    );
  /** Reports a global path when an expression reaches a banned API. */
  const banned = (node: Node, path: string | undefined) => {
    if (path === undefined) return;
    const what = NONDETERMINISTIC.get(path);
    if (what !== undefined) nondeterministic(node, what);
    else if (TIMERS.has(path)) timer(node, path);
  };
  const globalPath = (node: Node, scope: Scope) => {
    const value = analysis.evaluate(node, scope);
    return value?.kind === "global" ? value.path : undefined;
  };
  const stringIn = (node: Node | undefined, scope: Scope) => {
    const value = node === undefined ? undefined : analysis.evaluate(node, scope);
    return value?.kind === "string" ? value.value : undefined;
  };
  /** `x.style` where `x` may be an element; a plain object's `style` is just a property. */
  const isStyle = (node: Node, scope: Scope) =>
    node.type === "MemberExpression" &&
    keyName(node, "property") === "style" &&
    analysis.evaluate(node["object"] as Node, scope)?.kind !== "object";
  /** `const { a: { b } } = x`: reports each banned global a pattern reaches. */
  const destructured = (pattern: Node, value: Value | undefined) => {
    if (pattern.type === "AssignmentPattern") return destructured(pattern["left"] as Node, value);
    if (pattern.type !== "ObjectPattern") return;
    for (const one of pattern["properties"] as Node[]) {
      if (one.type !== "Property") continue;
      const key = keyName(one);
      const inner = key === undefined ? undefined : analysis.member(value, key);
      if (inner?.kind === "global") banned(one, inner.path);
      destructured(one["value"] as Node, inner);
    }
  };
  const specifier = (node: Node, source: unknown, scope: Scope) => {
    if (!isNode(source)) return;
    if (node["importKind"] === "type" || node["exportKind"] === "type") return;
    const url = stringIn(source, scope);
    if (url === undefined) return;
    if (url.startsWith(".") || url.startsWith("/") || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(url)) {
      result.refs.push({ url, ...at(node), what: "import", from: "file" });
    } else {
      result.packages.push(url);
    }
  };
  /** Collects the declarations of a `style` object literal, spreads of object literals included. */
  const style = (value: Value | undefined) => {
    if (value?.kind !== "object") return;
    for (const property of nodes(value.node["properties"])) {
      if (property.type === "SpreadElement") {
        style(analysis.evaluate(property["argument"] as Node, value.scope));
        continue;
      }
      const key = keyName(property);
      if (property.type !== "Property" || key === undefined) continue;
      const inner = analysis.evaluate(property["value"] as Node, value.scope);
      if (inner?.kind !== "string" && inner?.kind !== "number") continue;
      const declaration = {
        property: cssName(key),
        value: String(inner.value),
        line: lineAt(property.start),
      };
      result.styles.push(declaration);
      for (const url of urlsIn(declaration.value)) {
        result.refs.push({ url, file, line: declaration.line, what: "url()", from: "page" });
      }
    }
  };

  analysis.walk(program, (node, _parent, scope) => {
    switch (node.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
      case "ExportNamedDeclaration":
      case "ImportExpression":
        specifier(node, node["source"], scope);
        break;
      case "MemberExpression":
        banned(node, globalPath(node, scope));
        break;
      case "Identifier":
        // Only a global name used directly; a local alias was reported where it was bound.
        if (
          scope.lookup(node["name"] as string) === undefined &&
          TIMERS.has(node["name"] as string)
        ) {
          timer(node, node["name"] as string);
        }
        break;
      case "VariableDeclarator": {
        // `const { now } = performance` reaches performance.now without a member expression.
        const init = node["init"] as Node | null;
        if (init !== null) destructured(node["id"] as Node, analysis.evaluate(init, scope));
        break;
      }
      case "NewExpression": {
        const callee = globalPath(node["callee"] as Node, scope);
        const args = node["arguments"] as Node[];
        if (callee === "Date" && args.length === 0) nondeterministic(node, "new Date()");
        if (callee === "FontFace") {
          const family = stringIn(args[0], scope);
          if (family !== undefined) result.fonts.push(family.toLowerCase());
        }
        break;
      }
      case "CallExpression": {
        const callee = node["callee"] as Node;
        if (globalPath(callee, scope) === "Date") nondeterministic(node, "Date()");
        if (callee.type !== "MemberExpression") break;
        const method = keyName(callee, "property");
        const receiver = analysis.evaluate(callee["object"] as Node, scope);
        const args = node["arguments"] as Node[];
        if (receiver?.kind === "media" && (method === "play" || method === "pause")) {
          playback(node, `.${method}()`);
        }
        if (
          receiver?.kind === "media" &&
          method === "setAttribute" &&
          stringIn(args[0], scope)?.toLowerCase() === "autoplay"
        ) {
          playback(node, 'setAttribute("autoplay")');
        }
        const property = stringIn(args[0], scope) ?? "";
        const value = stringIn(args[1], scope);
        if (
          method === "setProperty" &&
          isStyle(callee["object"] as Node, scope) &&
          /^transition(-duration|-delay)?$/.test(property) &&
          value !== undefined &&
          transitionTakesTime(value)
        ) {
          transition(node, `style.setProperty("${property}", "${value}")`);
        }
        break;
      }
      case "AssignmentExpression": {
        const left = node["left"] as Node;
        if (left.type !== "MemberExpression") break;
        const name = keyName(left, "property");
        const object = analysis.evaluate(left["object"] as Node, scope);
        if (object?.kind === "media" && name === "currentTime") {
          playback(node, "writing currentTime");
        }
        if (object?.kind === "media" && name === "autoplay" && !isFalse(node["right"] as Node)) {
          playback(node, "setting autoplay");
        }
        const value = stringIn(node["right"] as Node, scope);
        if (
          isStyle(left["object"] as Node, scope) &&
          /^transition(Duration|Delay)?$/.test(name ?? "") &&
          value !== undefined &&
          transitionTakesTime(value)
        ) {
          transition(node, `style.${name} = "${value}"`);
        }
        break;
      }
      case "JSXOpeningElement": {
        const tag = jsxName(node);
        // Components take props of their own; only host elements load URLs and take CSS.
        if (tag === undefined || !/^[a-z]/.test(tag)) break;
        for (const attribute of nodes(node["attributes"])) {
          if (attribute.type !== "JSXAttribute") continue;
          const name = jsxName(attribute);
          if (name === undefined) continue;
          const value = attributeValue(attribute);
          if (MEDIA_TAGS.has(tag) && name.toLowerCase() === "autoplay" && !isFalse(value)) {
            playback(attribute, `<${tag} ${name}>`);
          }
          const on = URL_ATTRIBUTES.get(name);
          if (on !== undefined && (on === "*" || on.split(" ").includes(tag))) {
            const url = value === undefined ? undefined : stringIn(value, scope);
            if (url !== undefined) {
              result.refs.push({ url, ...at(attribute), what: `<${tag} ${name}>`, from: "page" });
            }
          }
          if (name === "style" && value !== undefined) style(analysis.evaluate(value, scope));
        }
        break;
      }
    }
  });
  return result;
}

/**
 * What the file's JSX says about media: the `id`s of its `<video>` and
 * `<audio>` elements, the names and functions passed to them as `ref`.
 */
function mediaFacts(program: Node): Facts {
  const ids = new Set<string>();
  const mediaRefs = new Set<string>();
  const mediaCallbacks = new Set<Node>();
  const visit = (node: Node) => {
    if (node.type === "JSXOpeningElement" && MEDIA_TAGS.has(jsxName(node) ?? "")) {
      for (const attribute of nodes(node["attributes"])) {
        if (attribute.type !== "JSXAttribute") continue;
        const value = attributeValue(attribute);
        const name = jsxName(attribute);
        if (name === "id" && value?.type === "Literal" && typeof value["value"] === "string") {
          ids.add(value["value"]);
        }
        if (name !== "ref" || value === undefined) continue;
        if (value.type === "Identifier") mediaRefs.add(value["name"] as string);
        if (value.type === "ArrowFunctionExpression" || value.type === "FunctionExpression") {
          mediaCallbacks.add(value);
        }
      }
    }
    for (const child of Object.values(node)) {
      for (const one of Array.isArray(child) ? child : [child]) if (isNode(one)) visit(one);
    }
  };
  visit(program);
  return {
    selectsMedia: (selector) => selectsMedia(selector, ids),
    isMediaId: (id) => ids.has(id),
    mediaRefs,
    mediaCallbacks,
  };
}

/** The name of a JSX element or attribute: `video`, `autoPlay`; `undefined` for a member or namespace name. */
function jsxName(node: Node): string | undefined {
  const name = node["name"];
  return isNode(name) && name.type === "JSXIdentifier" ? (name["name"] as string) : undefined;
}

/** An attribute's value as an expression: a string literal, or what `{…}` holds. */
function attributeValue(attribute: Node): Node | undefined {
  const value = attribute["value"];
  if (!isNode(value)) return undefined;
  if (value.type !== "JSXExpressionContainer") return value;
  const expression = value["expression"];
  return isNode(expression) && expression.type !== "JSXEmptyExpression" ? expression : undefined;
}

/** `transitionDuration` → `transition-duration`, `WebkitTransition` → `-webkit-transition`; custom properties as written. */
function cssName(key: string): string {
  if (key.startsWith("--")) return key;
  const kebab = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  return /^(webkit|moz|ms)-/.test(kebab) ? `-${kebab}` : kebab;
}

/** The URLs in a CSS value written as a string: `url(…)` with or without quotes. */
function urlsIn(value: string): string[] {
  return [...value.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)].map((match) => match[2]!);
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

function isFalse(node: Node | undefined): boolean {
  return node?.type === "Literal" && node["value"] === false;
}
