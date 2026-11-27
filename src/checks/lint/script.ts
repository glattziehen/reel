import { parseSync } from "oxc-parser";
import { finding, type Finding } from "../findings.ts";
import { gsapLoaded, isGsap } from "./markup.ts";
import type { Ref } from "./refs.ts";
import { Analysis, keyName, type Facts, type Node, type Scope, type Value } from "./scope.ts";
import { lineOf, lineStarts } from "./lines.ts";
import { transitionTakesTime } from "./style.ts";

/** A parsed script, shared by every module that lints it. */
export type ParsedScript = {
  program: Node;
  lines: number[];
  /** The first syntax error: its message and offset. */
  error?: { message: string; offset: number };
};

export type ScriptLint = {
  findings: Finding[];
  /** Relative imports, to check for `missing_file` and to lint in turn. */
  imports: Ref[];
  /** Imports from the network, checked as `external_url`. */
  external: Ref[];
  /** The default export's `duration` when it is a number literal. */
  duration?: number;
};

export type ScriptOptions = Facts & {
  file: string;
  /** Project-relative directory of the file. */
  dir: string;
  /** Set for a module's `scene.js`: whether its markup has a `<reel-scene>` to take a duration from. */
  scene?: { hasChildren: boolean };
};

const NONDETERMINISTIC = new Map([
  ["Date.now", "Date.now()"],
  ["performance.now", "performance.now()"],
  ["Math.random", "Math.random()"],
]);
const TIMERS = new Set(["setTimeout", "setInterval", "requestAnimationFrame"]);
const LAYOUT = /^(top|left|width|height|margin(-?(top|right|bottom|left|Top|Right|Bottom|Left))?)$/;
const TWEENS = new Set(["to", "from", "fromTo", "set"]);

export function parseScript(file: string, source: string): ParsedScript {
  const parsed = parseSync(file, source, { sourceType: "module", lang: "js" });
  const error = parsed.errors[0];
  return {
    program: parsed.program as unknown as Node,
    lines: lineStarts(source),
    ...(error === undefined
      ? {}
      : { error: { message: error.message, offset: error.labels[0]?.start ?? 0 } }),
  };
}

/**
 * Lints one parsed JavaScript file for one module: what counts as a media
 * element depends on that module's markup, so a file imported by several
 * modules is linted once for each.
 */
export function lintScript(parsed: ParsedScript, options: ScriptOptions): ScriptLint {
  const result: ScriptLint = { findings: [], imports: [], external: [] };
  const lineAt = (offset: number) => lineOf(parsed.lines, offset);
  const at = (node: Node) => ({ file: options.file, line: lineAt(node.start) });
  const report = (one: Finding) => result.findings.push(one);
  if (parsed.error !== undefined) {
    report(
      finding("runtime_error", {
        file: options.file,
        line: lineAt(parsed.error.offset),
        message: `the file does not parse: ${parsed.error.message}`,
        fix: "fix the syntax error",
      }),
    );
    return result;
  }
  const program = parsed.program;
  const sceneObject = defaultExport(program);
  if (options.scene !== undefined) {
    const problem = checkSceneExport(program, sceneObject, options.scene.hasChildren);
    if (problem !== undefined) {
      const { offset, ...rest } = problem;
      report({ ...rest, file: options.file, line: lineAt(offset) });
    }
  }
  const duration = sceneObject === undefined ? undefined : property(sceneObject, "duration");
  const seconds = isNode(duration) ? numberOf(duration) : undefined;
  if (seconds !== undefined) result.duration = seconds;
  const build = sceneObject === undefined ? undefined : property(sceneObject, "build");
  const analysis = new Analysis(
    options,
    isNode(build) && isFunctionNode(build) ? build : undefined,
  );

  const specifier = (node: Node, source: unknown, scope: Scope) => {
    if (!isNode(source)) return;
    const value = analysis.evaluate(source, scope);
    if (value?.kind !== "string") return;
    const url = value.value;
    const ref = { url, base: options.dir, ...at(node), what: "import" };
    if (isGsap(url)) report(gsapLoaded(options.file, lineAt(node.start), url));
    else if (/^(https?:)?\/\//i.test(url)) result.external.push(ref);
    else if (url.startsWith("./") || url.startsWith("../")) result.imports.push(ref);
    else {
      report(
        finding("bare_import", {
          ...at(node),
          message: `import "${url}" is not a relative path; scene.js runs in the browser without a bundler`,
          fix: 'vendor the library as an ES module under vendor/ and import it by a relative path, e.g. "../../vendor/lib.js"',
        }),
      );
    }
  };

  const nondeterministic = (node: Node, what: string) =>
    report(
      finding("nondeterministic_api", {
        ...at(node),
        message: `${what} differs between runs and between seek paths`,
        fix:
          what === "Math.random()"
            ? "draw the random values once in build with ctx.random(), which is seeded by the module path, and reuse them in seek; a call per seek would still differ by seek path"
            : "derive the value from t in seek, or from a constant; the clock does not move",
      }),
    );
  const timer = (node: Node, name: string) =>
    report(
      finding("timer_or_raf", {
        ...at(node),
        message: `${name} runs on the wall clock, which reel freezes; only seek(t) advances the frame`,
        fix: "draw the state for t inside seek(t), or add a tween to ctx.tl",
      }),
    );
  const playback = (node: Node, what: string) =>
    report(
      finding("media_playback_call", {
        ...at(node),
        message: `${what} plays media on the wall clock, not on seek(t)`,
        fix: "remove it; reel shows the video frame for each t and mixes <audio> at render",
      }),
    );
  const transition = (node: Node, what: string) =>
    report(
      finding("css_transition", {
        ...at(node),
        message: `${what} animates on the wall clock, not on seek(t)`,
        fix: "animate the change with a tween on ctx.tl instead",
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
      case "NewExpression":
        if (
          globalPath(node["callee"] as Node, scope) === "Date" &&
          (node["arguments"] as Node[]).length === 0
        ) {
          nondeterministic(node, "new Date()");
        }
        break;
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
          stringIn(args[0], scope) === "autoplay"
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
        if (
          (receiver?.kind === "gsap" || receiver?.kind === "timeline") &&
          TWEENS.has(method ?? "")
        ) {
          tween(node, method!, args, scope);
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
    }
  });
  return result;

  /** A GSAP `to`/`from`/`fromTo`/`set` call: layout properties tweened, and CSS transitions set. */
  function tween(node: Node, method: string, args: Node[], scope: Scope) {
    const varsArgs = method === "fromTo" ? args.slice(1, 3) : args.slice(1, 2);
    for (const vars of varsArgs) {
      const value = analysis.evaluate(vars, scope);
      if (value?.kind !== "object") continue;
      const css = [value, analysis.member(value, "css")];
      for (const one of css) {
        const text = one === undefined ? undefined : analysis.member(one, "transition");
        if (text?.kind === "string" && transitionTakesTime(text.value)) {
          transition(node, `a GSAP ${method}() setting transition: "${text.value}"`);
        }
      }
    }
    if (method === "set") return;
    const target = args[0] === undefined ? undefined : analysis.evaluate(args[0], scope);
    // Tweening a plain object's `width` animates a number, not layout.
    if (target?.kind === "object") return;
    const props = new Set<string>();
    for (const vars of varsArgs) layoutProps(analysis, analysis.evaluate(vars, scope), props);
    if (props.size > 0) {
      report(
        finding("layout_property_tween", {
          ...at(node),
          message: `the tween animates ${[...props].join(", ")}, which re-runs layout on every frame and moves in whole pixels`,
          fix: "animate x, y, scale or scaleX/scaleY (transforms) instead",
        }),
      );
    }
  }
}

/** Adds the layout properties a GSAP vars object tweens, including in `css`, `startAt` and `keyframes`. */
function layoutProps(analysis: Analysis, value: Value | undefined, props: Set<string>): void {
  if (value?.kind === "array") {
    // Keyframes as an array of vars, written in place or bound to a const.
    for (const frame of value.node["elements"] as (Node | null)[]) {
      if (frame !== null) layoutProps(analysis, analysis.evaluate(frame, value.scope), props);
    }
    return;
  }
  if (value?.kind !== "object") return;
  for (const property of value.node["properties"] as Node[]) {
    if (property.type !== "Property") continue;
    const key = keyName(property);
    if (key === undefined) continue;
    const inner = analysis.evaluate(property["value"] as Node, value.scope);
    if (LAYOUT.test(key)) props.add(key);
    else if (key === "css" || key === "startAt" || key === "keyframes") {
      // Keyframes may also be `{ left: [0, 100] }`, or percentages: `{ "50%": { left: 100 } }`.
      layoutProps(analysis, inner, props);
      if (key === "keyframes" && inner?.kind === "object") {
        for (const frame of inner.node["properties"] as Node[]) {
          if (frame.type === "Property" && (keyName(frame) ?? "").endsWith("%")) {
            layoutProps(analysis, analysis.evaluate(frame["value"] as Node, inner.scope), props);
          }
        }
      }
    }
  }
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

function isFalse(node: Node): boolean {
  return node.type === "Literal" && node["value"] === false;
}

function isFunctionNode(node: Node): boolean {
  return node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression";
}

/** The top-level `const` initializer bound to `name`. */
function topLevelConst(program: Node, name: string): Node | undefined {
  for (const statement of program["body"] as Node[]) {
    if (statement.type !== "VariableDeclaration" || statement["kind"] !== "const") continue;
    for (const declarator of statement["declarations"] as Node[]) {
      const id = declarator["id"] as Node;
      if (id.type === "Identifier" && id["name"] === name) {
        return (declarator["init"] as Node | null) ?? undefined;
      }
    }
  }
  return undefined;
}

/**
 * What `scene.js` exports as default: `export default x`, or
 * `export { x as default }`, with a top-level `const` followed. `undefined`
 * when there is none; `"elsewhere"` for a re-export from another file.
 */
function exportedDefault(program: Node): Node | "elsewhere" | undefined {
  for (const statement of program["body"] as Node[]) {
    if (statement.type === "ExportDefaultDeclaration") return statement["declaration"] as Node;
    if (statement.type !== "ExportNamedDeclaration") continue;
    for (const specifier of (statement["specifiers"] as Node[] | undefined) ?? []) {
      const exported = specifier["exported"] as Node;
      const name = exported.type === "Identifier" ? exported["name"] : exported["value"];
      if (name !== "default") continue;
      if (statement["source"] !== null) return "elsewhere";
      const local = specifier["local"] as Node;
      return topLevelConst(program, local["name"] as string) ?? local;
    }
  }
  return undefined;
}

/** The object literal `scene.js` exports by default, directly or through a top-level `const`. */
function defaultExport(program: Node): Node | undefined {
  let exported = exportedDefault(program);
  if (isNode(exported) && exported.type === "Identifier") {
    exported = topLevelConst(program, exported["name"] as string);
  }
  return isNode(exported) && exported.type === "ObjectExpression" ? exported : undefined;
}

/**
 * The value of property `name` of an object literal: the last one, as in
 * JavaScript; `"unknown"` when a spread, getter or method after it could
 * change it; `undefined` when surely absent.
 */
function property(object: Node, name: string): Node | "unknown" | undefined {
  let found: Node | "unknown" | undefined;
  for (const one of object["properties"] as Node[]) {
    if (one.type === "SpreadElement") found = "unknown";
    else if (keyName(one) === name || keyName(one) === undefined) {
      found = one["kind"] === "init" && keyName(one) === name ? (one["value"] as Node) : "unknown";
    }
  }
  return found;
}

/**
 * `scene_export_invalid` where the source decides it: no default export, a
 * default export that is not an object, a `duration` literal that is not a
 * positive number, a missing `duration` with no `<reel-scene>`, or a `build`
 * that is missing or not a function. Anything computed is left to the
 * runtime. Returns the offset to report at, never a parser node.
 */
function checkSceneExport(
  program: Node,
  object: Node | undefined,
  hasChildren: boolean,
): (Omit<Finding, "file" | "line"> & { offset: number }) | undefined {
  const invalid = (offset: number, message: string, fix: string) => ({
    ...finding("scene_export_invalid", { message, fix }),
    offset,
  });
  const shape = "export default { duration, build(ctx) { … } }";
  const exported = exportedDefault(program);
  if (exported === undefined) return invalid(0, "scene.js has no default export", shape);
  if (exported === "elsewhere") return undefined;
  if (object === undefined) {
    const value =
      exported.type === "Identifier"
        ? (topLevelConst(program, exported["name"] as string) ?? exported)
        : exported;
    return NOT_SCENES.includes(value.type)
      ? invalid(exported.start, "the default export must be { duration, build(ctx) }", shape)
      : undefined;
  }
  const duration = property(object, "duration");
  const seconds = isNode(duration) ? numberOf(duration) : undefined;
  if (seconds !== undefined && !(seconds > 0 && Number.isFinite(seconds))) {
    return invalid(
      (duration as Node).start,
      `duration must be a number of seconds > 0, got ${seconds}`,
      "set duration to the module's length in seconds",
    );
  }
  if (isNode(duration) && seconds === undefined && LITERALS.includes(duration.type)) {
    return invalid(
      duration.start,
      "duration must be a number of seconds > 0",
      "set duration to the module's length in seconds",
    );
  }
  if (duration === undefined && !hasChildren) {
    return invalid(
      object.start,
      "duration is missing, and there is no <reel-scene> to take it from",
      "export a duration in seconds, or mount child modules in a <reel-sequence>",
    );
  }
  const build = property(object, "build");
  if (build === undefined) return invalid(object.start, "build is missing", shape);
  if (isNode(build) && LITERALS.includes(build.type)) {
    return invalid(build.start, "build must be a function", shape);
  }
  return undefined;
}

/** Expressions whose value is surely not a function or a number. */
const LITERALS = ["Literal", "ObjectExpression", "ArrayExpression", "TemplateLiteral"];
/** Default exports that are surely not a scene object. */
const NOT_SCENES = [
  ...LITERALS.filter((type) => type !== "ObjectExpression"),
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
  "ClassDeclaration",
  "ClassExpression",
];

/** A numeric literal's value, including a negated one. */
function numberOf(node: Node): number | undefined {
  if (node.type === "Literal" && typeof node["value"] === "number") return node["value"];
  if (node.type === "UnaryExpression" && node["operator"] === "-") {
    const inner = numberOf(node["argument"] as Node);
    return inner === undefined ? undefined : -inner;
  }
  return undefined;
}
