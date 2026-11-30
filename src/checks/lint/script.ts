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
import { selectsMedia, valueUrls } from "./style.ts";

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
  const analysis = analyse(program);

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
  /** `x.style` where `x` is known to be an element; anything else's `style` is just a property. */
  const isStyle = (node: Node, scope: Scope) => {
    if (node.type !== "MemberExpression" || keyName(node, "property") !== "style") return false;
    const kind = analysis.evaluate(node["object"] as Node, scope)?.kind;
    return kind === "element" || kind === "media";
  };
  /** Whether an expression is surely `false`, through a binding too. */
  /** Whether a value is surely falsy (`false`, `null`, `undefined`, `0`, `""`), through bindings too. */
  const isFalsy = (value: Value | undefined) =>
    (value?.kind === "boolean" && !value.value) ||
    value?.kind === "null" ||
    (value?.kind === "global" && value.path === "undefined") ||
    ((value?.kind === "string" || value?.kind === "number") && !value.value);
  const isFalse = (node: Node | undefined, scope: Scope) =>
    node !== undefined && isFalsy(analysis.evaluate(node, scope));
  /** A write to an element's style, judged by the style rules as an inline declaration is. */
  const styleWrite = (node: Node, property: string, value: string | undefined) => {
    if (value !== undefined) result.styles.push({ property, value, line: lineAt(node.start) });
  };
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
  /**
   * The declarations of a `style` object literal, spreads of object literals
   * included, by property: a later one overrides an earlier, as in the
   * object. A property whose value lint cannot read overrides with nothing.
   */
  const style = (value: Value | undefined, into = new Map<string, InlineDeclaration | null>()) => {
    if (value?.kind !== "object") return into;
    for (const property of nodes(value.node["properties"])) {
      if (property.type === "SpreadElement") {
        style(analysis.evaluate(property["argument"] as Node, value.scope), into);
        continue;
      }
      const key = keyName(property);
      if (property.type !== "Property" || key === undefined) continue;
      const inner = analysis.evaluate(property["value"] as Node, value.scope);
      const name = cssName(key);
      into.delete(name);
      into.set(
        name,
        inner?.kind === "string" || inner?.kind === "number"
          ? { property: name, value: String(inner.value), line: lineAt(property.start) }
          : null,
      );
    }
    return into;
  };
  const styleAttribute = (value: Value | undefined) => {
    for (const declaration of style(value).values()) {
      if (declaration === null) continue;
      result.styles.push(declaration);
      for (const url of valueUrls(declaration.value)) {
        result.refs.push({ url, file, line: declaration.line, what: "url()", from: "page" });
      }
    }
  };

  /**
   * A host element's props as React receives them: attributes and spreads
   * of object literals in order, a later one overriding. A bare attribute is
   * `true`. A spread lint cannot read may set anything, so it drops what
   * came before it.
   */
  const props = (element: Node, scope: Scope) => {
    const found = new Map<string, { node: Node; value: Value | undefined }>();
    for (const attribute of nodes(element["attributes"])) {
      if (attribute.type === "JSXSpreadAttribute") {
        const spread = analysis.evaluate(attribute["argument"] as Node, scope);
        if (spread?.kind !== "object") {
          found.clear();
          continue;
        }
        for (const property of nodes(spread.node["properties"])) {
          const key = property.type === "Property" ? keyName(property) : undefined;
          if (key === undefined) {
            found.clear();
            continue;
          }
          found.delete(key);
          found.set(key, {
            node: attribute,
            value: analysis.evaluate(property["value"] as Node, spread.scope),
          });
        }
        continue;
      }
      const name = jsxName(attribute);
      if (name === undefined) continue;
      const value = attributeValue(attribute);
      found.delete(name);
      found.set(name, {
        node: attribute,
        value:
          value === undefined
            ? attribute["value"] === null
              ? { kind: "boolean", value: true }
              : undefined
            : analysis.evaluate(value, scope),
      });
    }
    return found;
  };

  const faces: { node: Node; family: string }[] = [];
  const parents = new Map<Node, Node>();
  analysis.walk(program, (node, parent, scope) => {
    if (parent !== undefined) parents.set(node, parent);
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
          if (family !== undefined) faces.push({ node, family: family.toLowerCase() });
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
        if (method === "setProperty" && isStyle(callee["object"] as Node, scope)) {
          styleWrite(node, property, value);
        }
        break;
      }
      case "UpdateExpression": {
        // `video.currentTime++` writes it as an assignment does.
        const target = node["argument"] as Node;
        if (
          target.type === "MemberExpression" &&
          keyName(target, "property") === "currentTime" &&
          analysis.evaluate(target["object"] as Node, scope)?.kind === "media"
        ) {
          playback(node, "writing currentTime");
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
        if (
          object?.kind === "media" &&
          name === "autoplay" &&
          !isFalse(node["right"] as Node, scope)
        ) {
          playback(node, "setting autoplay");
        }
        if (isStyle(left["object"] as Node, scope) && name !== undefined) {
          styleWrite(node, cssName(name), stringIn(node["right"] as Node, scope));
        }
        break;
      }
      case "JSXOpeningElement": {
        const tag = jsxName(node);
        // Components take props of their own; only host elements load URLs and take CSS.
        if (tag === undefined || !/^[a-z]/.test(tag)) break;
        for (const [name, prop] of props(node, scope)) {
          if (MEDIA_TAGS.has(tag) && name.toLowerCase() === "autoplay" && !isFalsy(prop.value)) {
            playback(prop.node, `<${tag} ${name}>`);
          }
          const on = URL_ATTRIBUTES.get(name);
          if (on !== undefined && (on === "*" || on.split(" ").includes(tag))) {
            if (prop.value?.kind === "string") {
              result.refs.push({
                url: prop.value.value,
                ...at(prop.node),
                what: `<${tag} ${name}>`,
                from: "page",
              });
            }
          }
          if (name === "style") styleAttribute(prop.value);
        }
        break;
      }
    }
  });
  if (faces.length > 0) {
    const added = fontFaceAdded(program, analysis, parents);
    for (const face of faces) if (added(face.node)) result.fonts.push(face.family);
  }
  return result;
}

/** Expressions whose value is the value of the expression they wrap. */
const PASS_THROUGH = new Set([
  "ParenthesizedExpression",
  "AwaitExpression",
  "ChainExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
]);

/**
 * Whether a `new FontFace(…)` may reach `document.fonts`: only an added face
 * renders. A false warning sends an agent to change code that is fine, so
 * every use lint cannot follow counts as added (an argument, a `then`
 * callback, a return, an export); only a face that is surely dropped does
 * not: one whose value, through `.load()` and `await`, is discarded, or
 * bound to a name used only that way.
 */
function fontFaceAdded(
  program: Node,
  analysis: Analysis,
  parents: Map<Node, Node>,
): (face: Node) => boolean {
  // The scope walk skips a namespace body and `import x = …`, runtime code
  // that may use the face: with one in the file, every face counts.
  if (hasSkippedCode(program)) return () => true;
  let references: Map<Node, Node[]> | undefined;
  /** Identifiers the scope keeps as their name's declaration; a `var` declared again is not one. */
  const declarations = new Set<Node>();
  const referencesOf = (declaration: Node) => {
    if (references === undefined) {
      const found = new Map<Node, Node[]>();
      analysis.walk(program, (node, _parent, scope) => {
        if (node.type !== "Identifier") return;
        const declared = scope.declaration(node["name"] as string);
        if (declared === node) declarations.add(node);
        if (declared === undefined || declared === node) return;
        const list = found.get(declared);
        if (list === undefined) found.set(declared, [node]);
        else list.push(node);
      });
      references = found;
    }
    return references.get(declaration) ?? [];
  };
  // `export { face }` names a top-level binding without a reference the walk sees.
  const exported = new Set(
    nodes(program["body"])
      .filter((one) => one.type === "ExportNamedDeclaration" && one["source"] === null)
      .flatMap((one) => nodes(one["specifiers"]))
      .map((one) => (one["local"] as Node | undefined)?.["name"]),
  );
  const added = (value: Node): boolean => {
    let at = value;
    for (;;) {
      const parent = parents.get(at);
      if (parent === undefined) return true;
      if (PASS_THROUGH.has(parent.type)) {
        at = parent;
        continue;
      }
      const call = parents.get(parent);
      if (
        parent.type === "MemberExpression" &&
        parent["object"] === at &&
        keyName(parent, "property") === "load" &&
        call?.type === "CallExpression" &&
        call["callee"] === parent
      ) {
        at = call;
        continue;
      }
      if (parent.type === "ExpressionStatement") return false;
      if (parent.type === "UnaryExpression" && parent["operator"] === "void") return false;
      const id = parent["id"] as Node | undefined;
      if (
        parent.type === "VariableDeclarator" &&
        parent["init"] === at &&
        id?.type === "Identifier"
      ) {
        const statement = parents.get(parent);
        const outer = statement === undefined ? undefined : parents.get(statement);
        if (outer?.type === "ExportNamedDeclaration") return true;
        if (outer === program && exported.has(id["name"])) return true;
        const uses = referencesOf(id);
        // Uses lint cannot tie to this binding may add it.
        if (!declarations.has(id)) return true;
        return uses.some(added);
      }
      return true;
    }
  };
  return added;
}

/** Whether `program` holds runtime code the scope walk does not enter. */
function hasSkippedCode(program: Node): boolean {
  return nodes(program["body"]).some((statement) => {
    const inner =
      statement.type === "ExportNamedDeclaration" && isNode(statement["declaration"])
        ? statement["declaration"]
        : statement;
    return (
      (inner.type === "TSModuleDeclaration" && inner["declare"] !== true) ||
      inner.type === "TSImportEqualsDeclaration"
    );
  });
}

/**
 * An analysis of `program` that knows what its JSX says about elements: the
 * `id`s of its `<video>` and `<audio>` elements, the bindings passed to
 * host elements as `ref` (by declaration, so another `ref` elsewhere is not
 * one), and the functions passed to media elements as `ref`. A first walk
 * finds them, since code that uses a ref usually comes before the JSX.
 */
function analyse(program: Node): Analysis {
  const ids = new Set<string>();
  const facts: Facts = {
    selectsMedia: (selector) => selectsMedia(selector, ids),
    isMediaId: (id) => ids.has(id),
    mediaRefs: new Set(),
    elementRefs: new Set(),
    mediaCallbacks: new Set(),
  };
  const analysis = new Analysis(facts);
  analysis.walk(program, (node, _parent, scope) => {
    if (node.type !== "JSXOpeningElement") return;
    const tag = jsxName(node);
    if (tag === undefined || !/^[a-z]/.test(tag)) return;
    const media = MEDIA_TAGS.has(tag);
    for (const attribute of nodes(node["attributes"])) {
      if (attribute.type !== "JSXAttribute") continue;
      const value = attributeValue(attribute);
      const name = jsxName(attribute);
      if (
        media &&
        name === "id" &&
        value?.type === "Literal" &&
        typeof value["value"] === "string"
      ) {
        ids.add(value["value"]);
      }
      if (name !== "ref" || value === undefined) continue;
      if (value.type === "Identifier") {
        const declaration = scope.declaration(value["name"] as string);
        if (declaration !== undefined) {
          (media ? facts.mediaRefs : facts.elementRefs).add(declaration);
        }
      }
      if (
        media &&
        (value.type === "ArrowFunctionExpression" || value.type === "FunctionExpression")
      ) {
        facts.mediaCallbacks.add(value);
      }
    }
  });
  return analysis;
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

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";
