// What a clip shows, read from the source: the `<Clip>` element at the JSX
// line its element carries, and every name that element and the JSX around
// it in its file use, followed to the imports they come from. `reel diff`
// counts a clip as edited when one of those files changed.
import { lineOf } from "../checks/lint/lines.ts";
import type { Node } from "../checks/lint/scope.ts";
import type { ParsedScript } from "../checks/lint/script.ts";

// Wrappers and siblings can start on the same line as a clip. Keep
// ambiguous tags (including aliases) in the shared dependencies.
function isClip(node: Node): boolean {
  if (node.type !== "JSXElement") return false;
  const name = (node["openingElement"] as Node)["name"];
  return isNode(name) && name.type === "JSXIdentifier" && name["name"] === "Clip";
}

/** What a `<Clip>` element reaches in its file. */
export type ClipRefs = {
  /** Import specifiers, as written. */
  imports: string[];
  /** Every string it spells out, which may name a file (`<img src="/logo.svg">`). */
  strings: string[];
  /**
   * It is rendered by the file's default export itself, so nothing outside
   * the file wraps it; otherwise a caller may (a context provider around
   * `<Scene />`).
   */
  root: boolean;
};

/**
 * What the `<Clip>` written at `line` reaches; `undefined` when the source
 * cannot tell: no such element, it is stored and rendered elsewhere, or it
 * uses a parameter of a function around it, whose value comes from callers
 * in other files (`props.children`, `scenes.map((Scene) => …)`).
 */
export function clipRefs(parsed: ParsedScript, line: number): ClipRefs | undefined {
  const program = parsed.program;
  if (program === undefined) return undefined;
  const parents = new Map<Node, Node>();
  const found: Node[] = [];
  walk(program, (node, parent) => {
    if (parent !== undefined) parents.set(node, parent);
    if (
      isClip(node) &&
      lineOf(parsed.lines, node.start) === line &&
      !found.some((outer) => inside(node, outer))
    ) {
      found.push(node);
    }
  });
  if (found.length === 0) return undefined;

  const specifiers = new Set<string>();
  const strings = new Set<string>();
  const done = new Set<Node>();
  // Each element, and what decides it around it up to its function: the
  // opening tags of the JSX around it (a wrapper's props, a context
  // provider's value), the conditions that show it (`show && <Clip>`,
  // `if (show) return …`) and the calls it is an argument of.
  const queue: Node[] = [];
  let root = true;
  for (const element of found) {
    queue.push(element);
    let from = element;
    let up = parents.get(element);
    for (; up !== undefined && !isFunction(up); from = up, up = parents.get(up)) {
      // Stored (`const intro = <Clip>…`, `[<Clip>…]`) and rendered elsewhere,
      // perhaps inside a provider this walk does not see.
      if (STORED.has(up.type)) return undefined;
      queue.push(...deciding(up, from));
    }
    if (up !== undefined && parents.get(up)?.type !== "ExportDefaultDeclaration") root = false;
  }
  while (queue.length > 0) {
    const node = queue.pop()!;
    if (done.has(node)) continue;
    done.add(node);
    walk(node, (one) => {
      if (one.type === "Literal" && typeof one["value"] === "string") strings.add(one["value"]);
      if (one.type === "TemplateElement") {
        strings.add(((one["value"] as { cooked?: string } | null)?.cooked ?? "") as string);
      }
    });
    for (const reference of references(node)) {
      const binding = resolve(reference, parents);
      if (binding === undefined || inside(binding.node, node)) continue;
      if (binding.kind === "parameter") return undefined;
      if (binding.kind === "import") specifiers.add(binding.specifier);
      else queue.push(binding.node);
    }
  }
  return { imports: [...specifiers].sort(), strings: [...strings].sort(), root };
}

/**
 * What the file's default export shows outside the `<Clip>` elements
 * written at `lines`: what draws over every clip, such as a bar or a frame
 * around a montage. `undefined` when the file has no default export.
 */
export function outsideRefs(parsed: ParsedScript, lines: number[]): ClipRefs | undefined {
  const program = parsed.program;
  if (program === undefined) return undefined;
  const parents = new Map<Node, Node>();
  const clips: Node[] = [];
  let exported: Node | undefined;
  walk(program, (node, parent) => {
    if (parent !== undefined) parents.set(node, parent);
    if (node.type === "ExportDefaultDeclaration") exported = node;
    if (isClip(node) && lines.includes(lineOf(parsed.lines, node.start))) clips.push(node);
  });
  if (exported === undefined) return undefined;
  const outside = (node: Node) => !clips.some((clip) => inside(node, clip));
  const specifiers = new Set<string>();
  const strings = new Set<string>();
  const done = new Set<Node>();
  const queue = [exported];
  while (queue.length > 0) {
    const node = queue.pop()!;
    if (done.has(node)) continue;
    done.add(node);
    walk(node, (one) => {
      if (!outside(one)) return;
      if (one.type === "Literal" && typeof one["value"] === "string") strings.add(one["value"]);
      if (one.type === "TemplateElement") {
        strings.add(((one["value"] as { cooked?: string } | null)?.cooked ?? "") as string);
      }
    });
    for (const reference of references(node).filter(outside)) {
      const binding = resolve(reference, parents);
      if (binding === undefined || inside(binding.node, node)) continue;
      if (binding.kind === "import") specifiers.add(binding.specifier);
      else if (binding.kind === "declaration") queue.push(binding.node);
    }
  }
  return { imports: [...specifiers].sort(), strings: [...strings].sort(), root: true };
}

/** Where an element is kept for later rather than rendered in place. */
const STORED = new Set([
  "VariableDeclarator",
  "AssignmentExpression",
  "Property",
  "ArrayExpression",
  "PropertyDefinition",
]);

/** The parts of `node`, an ancestor of the element reached through `from`, that decide whether and how it shows. */
function deciding(node: Node, from: Node): Node[] {
  switch (node.type) {
    case "JSXElement":
      return [node["openingElement"] as Node];
    case "JSXFragment":
    case "Program":
      return [];
    case "IfStatement":
    case "SwitchCase":
      return isNode(node["test"]) ? [node["test"] as Node] : [];
    case "SwitchStatement":
      return [node["discriminant"] as Node];
    case "BlockStatement":
      // Early returns before it: `if (!show) return null;`.
      return (node["body"] as Node[])
        .filter((one) => one.end <= from.start && one.type === "IfStatement")
        .map((one) => one["test"] as Node);
    default:
      // A condition, a call it is an argument of, a member it is read from:
      // everything beside it but other JSX.
      return Object.values(node)
        .flatMap((value) => (Array.isArray(value) ? value : [value]))
        .filter(
          (one): one is Node =>
            isNode(one) && one !== from && one.type !== "JSXElement" && one.type !== "JSXFragment",
        );
  }
}

type Binding =
  | { kind: "import"; node: Node; specifier: string }
  | { kind: "parameter"; node: Node }
  | { kind: "declaration"; node: Node };

/**
 * The declaration a name refers to, by lexical scope: the nearest function
 * parameter, block or module declaration, or import; `undefined` for a
 * global. `var` is looked up in its block, not hoisted.
 */
function resolve(reference: Node, parents: Map<Node, Node>): Binding | undefined {
  const name = reference["name"] as string;
  for (let scope = parents.get(reference); scope !== undefined; scope = parents.get(scope)) {
    if (isFunction(scope)) {
      for (const param of scope["params"] as Node[]) {
        if (bound(param).includes(name)) return { kind: "parameter", node: scope };
      }
      const id = scope["id"] as Node | null;
      if (scope.type !== "FunctionDeclaration" && id?.["name"] === name) {
        return { kind: "declaration", node: scope };
      }
    } else if (scope.type === "CatchClause") {
      const param = scope["param"] as Node | null;
      if (param !== null && bound(param).includes(name)) return { kind: "parameter", node: scope };
    } else if (/^For(In|Of)?Statement$/.test(scope.type)) {
      const head = (scope["left"] ?? scope["init"]) as Node | null;
      if (head?.type === "VariableDeclaration" && declares(head, name)) {
        return { kind: "parameter", node: scope };
      }
    }
    const body = scope.type === "Program" || scope.type === "BlockStatement" ? scope["body"] : [];
    for (const statement of body as Node[]) {
      const declaration = declarationOf(statement, name);
      if (declaration !== undefined) return declaration;
    }
  }
  return undefined;
}

/** The binding `statement` makes for `name`, if any. */
function declarationOf(statement: Node, name: string): Binding | undefined {
  if (statement.type === "ImportDeclaration") {
    if (statement["importKind"] === "type") return undefined;
    for (const specifier of statement["specifiers"] as Node[]) {
      if ((specifier["local"] as Node)["name"] === name && specifier["importKind"] !== "type") {
        const source = (statement["source"] as Node)["value"] as string;
        return { kind: "import", node: statement, specifier: source };
      }
    }
    return undefined;
  }
  const inner =
    /^Export(Named|Default)Declaration$/.test(statement.type) && isNode(statement["declaration"])
      ? (statement["declaration"] as Node)
      : statement;
  if (inner.type === "VariableDeclaration") {
    for (const declarator of inner["declarations"] as Node[]) {
      if (bound(declarator["id"] as Node).includes(name)) {
        return { kind: "declaration", node: declarator };
      }
    }
  } else if (/^(Function|Class)Declaration$/.test(inner.type)) {
    if ((inner["id"] as Node | null)?.["name"] === name)
      return { kind: "declaration", node: inner };
  }
  return undefined;
}

function declares(declaration: Node, name: string): boolean {
  return (declaration["declarations"] as Node[]).some((one) =>
    bound(one["id"] as Node).includes(name),
  );
}

/** The names a binding pattern binds: `a`, `{ a, b: [c] }`, `...d`, `e = 1`. */
function bound(pattern: Node): string[] {
  switch (pattern.type) {
    case "Identifier":
      return [pattern["name"] as string];
    case "ObjectPattern":
      return (pattern["properties"] as Node[]).flatMap((one) =>
        bound((one.type === "RestElement" ? one["argument"] : one["value"]) as Node),
      );
    case "ArrayPattern":
      return (pattern["elements"] as (Node | null)[]).flatMap((one) =>
        one === null ? [] : bound(one),
      );
    case "RestElement":
      return bound(pattern["argument"] as Node);
    case "AssignmentPattern":
      return bound(pattern["left"] as Node);
    case "TSParameterProperty":
      return bound(pattern["parameter"] as Node);
    default:
      return [];
  }
}

/**
 * Identifiers under `root` that name a value: not property names, not
 * attribute names, not host tags (`<div>`). Binding names are included; they
 * resolve to declarations inside `root`, which are skipped.
 */
function references(root: Node): Node[] {
  const found: Node[] = [];
  walk(root, (node, parent, key) => {
    if (node.type === "Identifier") {
      const property =
        parent !== undefined &&
        !parent["computed"] &&
        ((parent.type === "MemberExpression" && key === "property") ||
          (/^(Property|MethodDefinition|PropertyDefinition)$/.test(parent.type) &&
            key === "key" &&
            !parent["shorthand"]));
      if (!property) found.push(node);
    } else if (node.type === "JSXIdentifier") {
      // A tag's name or the object of `<motion.div>`: lowercase is an HTML tag.
      const tag =
        (parent?.type === "JSXOpeningElement" && key === "name") ||
        (parent?.type === "JSXMemberExpression" && key === "object");
      // `<scenes.Intro />` names `scenes`, whatever its case.
      const object = parent?.type === "JSXMemberExpression";
      if (tag && (object || /^[A-Z_$]/.test(node["name"] as string))) found.push(node);
    }
  });
  return found;
}

function isFunction(node: Node): boolean {
  return /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node.type);
}

function inside(node: Node, outer: Node): boolean {
  return node.start >= outer.start && node.end <= outer.end;
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).type === "string";
}

/** Every node under `root`, parents first; type annotations are skipped. */
function walk(
  root: Node,
  visit: (node: Node, parent: Node | undefined, key: string | undefined) => void,
): void {
  const stack: [Node, Node | undefined, string | undefined][] = [[root, undefined, undefined]];
  while (stack.length > 0) {
    const [node, parent, key] = stack.pop()!;
    visit(node, parent, key);
    for (const [name, value] of Object.entries(node)) {
      if (name === "typeAnnotation" || name === "returnType" || name === "typeArguments") continue;
      if (Array.isArray(value)) {
        for (const one of value) if (isNode(one)) stack.push([one, node, name]);
      } else if (isNode(value)) {
        stack.push([value, node, name]);
      }
    }
  }
}
