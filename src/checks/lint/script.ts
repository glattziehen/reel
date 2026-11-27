import { parseSync } from "oxc-parser";
import { finding, type Finding } from "../findings.ts";
import { gsapLoaded, isGsap } from "./markup.ts";
import type { Ref } from "./refs.ts";
import { Analysis, keyName, type Facts, type Node, type Scope } from "./scope.ts";
import { transitionTakesTime } from "./style.ts";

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

/** Lints one JavaScript file. */
export function lintScript(source: string, options: ScriptOptions): ScriptLint {
  const result: ScriptLint = { findings: [], imports: [], external: [] };
  const parsed = parseSync(options.file, source, { sourceType: "module", lang: "js" });
  const lines = lineStarts(source);
  const lineAt = (node: Node | number) =>
    lineOf(lines, typeof node === "number" ? node : node.start);
  const at = (node: Node) => ({ file: options.file, line: lineAt(node) });
  const report = (one: Finding) => result.findings.push(one);
  if (parsed.errors.length > 0) {
    const error = parsed.errors[0]!;
    report(
      finding("runtime_error", {
        file: options.file,
        line: lineAt(error.labels[0]?.start ?? 0),
        message: `the file does not parse: ${error.message}`,
        fix: "fix the syntax error",
      }),
    );
    return result;
  }
  const program = parsed.program as unknown as Node;
  const sceneObject = defaultExport(program);
  if (options.scene !== undefined) {
    const problem = checkSceneExport(program, sceneObject, options.scene.hasChildren);
    if (problem !== undefined) report({ ...problem, ...at(problem.node) } as Finding);
  }
  const duration = sceneObject === undefined ? undefined : property(sceneObject, "duration");
  const seconds = duration === undefined ? undefined : numberOf(duration);
  if (seconds !== undefined) result.duration = seconds;
  const build = sceneObject === undefined ? undefined : property(sceneObject, "build");
  const analysis = new Analysis(options, isFunctionNode(build) ? build : undefined);

  const specifier = (node: Node, source: unknown) => {
    if (typeof source !== "object" || source === null) return;
    const literal = source as Node;
    if (literal.type !== "Literal" || typeof literal["value"] !== "string") return;
    const url = literal["value"];
    const ref = { url, base: options.dir, ...at(node), what: "import" };
    if (isGsap(url)) report(gsapLoaded(options.file, lineAt(node), url));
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
            ? "use ctx.random(), seeded by the module path"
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
  /** Reports a global path when an expression reaches a banned API; true when it did. */
  const banned = (node: Node, path: string | undefined): boolean => {
    if (path === undefined) return false;
    const what = NONDETERMINISTIC.get(path);
    if (what !== undefined) nondeterministic(node, what);
    else if (TIMERS.has(path)) timer(node, path);
    else return false;
    return true;
  };
  const globalPath = (node: Node, scope: Scope) => {
    const value = analysis.evaluate(node, scope);
    return value?.kind === "global" ? value.path : undefined;
  };

  analysis.walk(program, (node, _parent, scope) => {
    switch (node.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
      case "ExportNamedDeclaration":
      case "ImportExpression":
        specifier(node, node["source"]);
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
        const id = node["id"] as Node;
        const init = node["init"] as Node | null;
        if (id.type !== "ObjectPattern" || init === null) break;
        const object = analysis.evaluate(init, scope);
        for (const one of (id["properties"] as Node[]).filter((p) => p.type === "Property")) {
          const key = keyName(one);
          const value = key === undefined ? undefined : analysis.member(object, key);
          if (value?.kind === "global") banned(one, value.path);
        }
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
          stringOf(args[0]) === "autoplay"
        ) {
          playback(node, 'setAttribute("autoplay")');
        }
        if (
          method === "setProperty" &&
          isStyle(callee["object"] as Node) &&
          /^transition(-duration|-delay)?$/.test(stringOf(args[0]) ?? "") &&
          transitionTakesTime(stringOf(args[1]) ?? "")
        ) {
          transition(node, `style.setProperty("${stringOf(args[0])}", "${stringOf(args[1])}")`);
        }
        if (
          (receiver?.kind === "gsap" || receiver?.kind === "timeline") &&
          (method === "to" || method === "from" || method === "fromTo")
        ) {
          const target = args[0] === undefined ? undefined : analysis.evaluate(args[0], scope);
          // Tweening a plain object's `width` animates a number, not layout.
          if (target?.kind === "object") break;
          const varsArgs = method === "fromTo" ? args.slice(1, 3) : args.slice(1, 2);
          const props = new Set<string>();
          for (const vars of varsArgs) layoutProps(analysis, vars, scope, props);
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
        break;
      }
      case "AssignmentExpression": {
        const left = node["left"] as Node;
        if (left.type !== "MemberExpression") break;
        const name = keyName(left, "property");
        const object = analysis.evaluate(left["object"] as Node, scope);
        if (object?.kind === "media" && name === "currentTime")
          playback(node, "writing currentTime");
        if (object?.kind === "media" && name === "autoplay" && !isFalse(node["right"] as Node)) {
          playback(node, "setting autoplay");
        }
        if (
          isStyle(left["object"] as Node) &&
          /^transition(Duration|Delay)?$/.test(name ?? "") &&
          transitionTakesTime(stringOf(node["right"] as Node) ?? "")
        ) {
          transition(node, `style.${name} = "${stringOf(node["right"] as Node)}"`);
        }
        break;
      }
    }
  });
  return result;

  function transition(node: Node, what: string) {
    report(
      finding("css_transition", {
        ...at(node),
        message: `${what} animates on the wall clock, not on seek(t)`,
        fix: "animate the change with a tween on ctx.tl instead",
      }),
    );
  }
}

/** Adds the layout properties a GSAP vars object tweens, including in `css`, `startAt` and `keyframes`. */
function layoutProps(analysis: Analysis, vars: Node, scope: Scope, props: Set<string>): void {
  const value = analysis.evaluate(vars, scope);
  if (value?.kind !== "object") return;
  for (const property of value.node["properties"] as Node[]) {
    if (property.type !== "Property") continue;
    const key = keyName(property);
    const inner = property["value"] as Node;
    if (key === undefined) continue;
    if (LAYOUT.test(key)) props.add(key);
    else if (key === "css" || key === "startAt") layoutProps(analysis, inner, value.scope, props);
    else if (key === "keyframes") {
      if (inner.type === "ArrayExpression") {
        for (const frame of inner["elements"] as Node[]) {
          if (frame !== null) layoutProps(analysis, frame, value.scope, props);
        }
      } else {
        // `{ left: [0, 100] }`, or percentages: `{ "50%": { left: 100 } }`.
        layoutProps(analysis, inner, value.scope, props);
        const frames = analysis.evaluate(inner, value.scope);
        if (frames?.kind !== "object") continue;
        for (const frame of frames.node["properties"] as Node[]) {
          if (frame.type === "Property" && (keyName(frame) ?? "").endsWith("%")) {
            layoutProps(analysis, frame["value"] as Node, frames.scope, props);
          }
        }
      }
    }
  }
}

/** `x.style`: an element's inline style. */
function isStyle(node: Node): boolean {
  return node.type === "MemberExpression" && keyName(node, "property") === "style";
}

function stringOf(node: Node | undefined): string | undefined {
  if (node?.type === "Literal" && typeof node["value"] === "string") return node["value"];
  if (node?.type === "TemplateLiteral" && (node["expressions"] as Node[]).length === 0) {
    return ((node["quasis"] as Node[])[0]!["value"] as { cooked: string }).cooked;
  }
  return undefined;
}

function isFalse(node: Node): boolean {
  return node.type === "Literal" && node["value"] === false;
}

function isFunctionNode(node: Node | undefined): node is Node {
  return node?.type === "FunctionExpression" || node?.type === "ArrowFunctionExpression";
}

/** The object literal `scene.js` exports by default, directly or through a top-level `const`. */
function defaultExport(program: Node): Node | undefined {
  const body = program["body"] as Node[];
  const exported = body.find((node) => node.type === "ExportDefaultDeclaration")?.[
    "declaration"
  ] as Node | undefined;
  if (exported?.type === "ObjectExpression") return exported;
  if (exported?.type !== "Identifier") return undefined;
  for (const statement of body) {
    if (statement.type !== "VariableDeclaration" || statement["kind"] !== "const") continue;
    for (const declarator of statement["declarations"] as Node[]) {
      const id = declarator["id"] as Node;
      const init = declarator["init"] as Node | null;
      if (
        id.type === "Identifier" &&
        id["name"] === exported["name"] &&
        init?.type === "ObjectExpression"
      ) {
        return init;
      }
    }
  }
  return undefined;
}

/** The value of property `name` of an object literal; `undefined` when absent. */
function property(object: Node, name: string): Node | undefined {
  const found = (object["properties"] as Node[]).find(
    (one) => one.type === "Property" && keyName(one) === name,
  );
  return found?.["value"] as Node | undefined;
}

/**
 * `scene_export_invalid` where the source decides it: no default export, a
 * default export that is not an object, a `duration` literal that is not a
 * positive number, a missing `duration` with no `<reel-scene>`, or a `build`
 * that is missing or not a function. Anything computed is left to the runtime.
 */
function checkSceneExport(
  program: Node,
  object: Node | undefined,
  hasChildren: boolean,
): (Omit<Finding, "file" | "line"> & { node: Node }) | undefined {
  const invalid = (node: Node, message: string, fix: string) => ({
    ...finding("scene_export_invalid", { message, fix }),
    node,
  });
  const shape = "export default { duration, build(ctx) { … } }";
  const body = program["body"] as Node[];
  const declaration = body.find((node) => node.type === "ExportDefaultDeclaration");
  if (declaration === undefined) {
    return invalid(program, "scene.js has no default export", shape);
  }
  const exported = declaration["declaration"] as Node;
  if (object === undefined) {
    const literal = [
      "Literal",
      "ArrayExpression",
      "TemplateLiteral",
      "ArrowFunctionExpression",
      "FunctionDeclaration",
      "FunctionExpression",
      "ClassDeclaration",
      "ClassExpression",
    ];
    return literal.includes(exported.type)
      ? invalid(exported, "the default export must be { duration, build(ctx) }", shape)
      : undefined;
  }
  const spread = (object["properties"] as Node[]).some((one) => one.type === "SpreadElement");
  const duration = property(object, "duration");
  if (duration !== undefined) {
    const seconds = numberOf(duration);
    if (seconds !== undefined && !(seconds > 0 && Number.isFinite(seconds))) {
      return invalid(
        duration,
        `duration must be a number of seconds > 0, got ${seconds}`,
        "set duration to the module's length in seconds",
      );
    }
    if (seconds === undefined && LITERALS.includes(duration.type)) {
      return invalid(
        duration,
        "duration must be a number of seconds > 0",
        "set duration to the module's length in seconds",
      );
    }
  } else if (!spread && !hasChildren) {
    return invalid(
      object,
      "duration is missing, and there is no <reel-scene> to take it from",
      "export a duration in seconds, or mount child modules in a <reel-sequence>",
    );
  }
  const build = property(object, "build");
  if (build === undefined && !spread) return invalid(object, "build is missing", shape);
  if (build !== undefined && LITERALS.includes(build.type)) {
    return invalid(build, "build must be a function", shape);
  }
  return undefined;
}

/** Expressions whose value is surely not a function or a number. */
const LITERALS = ["Literal", "ObjectExpression", "ArrayExpression", "TemplateLiteral"];

/** A numeric literal's value, including a negated one. */
function numberOf(node: Node): number | undefined {
  if (node.type === "Literal" && typeof node["value"] === "number") return node["value"];
  if (node.type === "UnaryExpression" && node["operator"] === "-") {
    const inner = numberOf(node["argument"] as Node);
    return inner === undefined ? undefined : -inner;
  }
  return undefined;
}

/** Offsets where each line starts, for line numbers from offsets. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

export function lineOf(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}
