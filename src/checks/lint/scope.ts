import { visitorKeys } from "oxc-parser";

// Just enough scope analysis for lint to follow names: which identifiers are
// globals, what a local name was bound to (an alias of a global, the build
// context, a GSAP timeline, a media element), and nothing more. Reassignment
// is ignored: a binding has the value of its initializer.

/** An ESTree node from oxc-parser, read loosely. */
export type Node = { type: string; start: number; end: number; [key: string]: unknown };

/** What lint knows about the value of an expression. */
export type Value =
  /** A property path on the global object; `""` is the global object itself. */
  | { kind: "global"; path: string }
  /** The `ctx` that `build` receives. */
  | { kind: "ctx" }
  /** The runtime's GSAP, `ctx.gsap`. */
  | { kind: "gsap" }
  /** A GSAP timeline or tween, such as `ctx.tl` or what `gsap.to()` returns. */
  | { kind: "timeline" }
  /** `ctx.q`, the module's selector function. */
  | { kind: "selector" }
  /** An `HTMLMediaElement`, or a list of them. */
  | { kind: "media" }
  | { kind: "mediaList" }
  /** An object literal, read in `scope`. */
  | { kind: "object"; node: Node; scope: Scope }
  /** An array literal, read in `scope`. */
  | { kind: "array"; node: Node; scope: Scope }
  /** A string known without evaluation: a literal, or a template without substitutions. */
  | { kind: "string"; value: string };

type Binding = () => Value | undefined;

export class Scope {
  private readonly bindings = new Map<string, Binding>();

  constructor(readonly parent: Scope | undefined) {}

  declare(name: string, value: Binding): void {
    let resolving = false;
    let memo: { value: Value | undefined } | undefined;
    // Lazy, because a binding may be read before its declaration is walked;
    // memoised, and guarded against `const a = b, b = a`.
    this.bindings.set(name, () => {
      if (memo !== undefined) return memo.value;
      if (resolving) return undefined;
      resolving = true;
      memo = { value: value() };
      return memo.value;
    });
  }

  /** The binding of `name`, or `undefined` when it is a global. */
  lookup(name: string): Binding | undefined {
    return this.bindings.get(name) ?? this.parent?.lookup(name);
  }
}

/** What an analysis needs to know about the file's module. */
export type Facts = {
  /** Whether a selector string selects `<video>` or `<audio>` elements. */
  selectsMedia(selector: string): boolean;
  /** Whether an `id` belongs to a `<video>` or `<audio>` element. */
  isMediaId(id: string): boolean;
};

export type Visitor = (node: Node, parent: Node | undefined, scope: Scope) => void;

const GLOBAL_OBJECT = new Set(["window", "globalThis", "self"]);
const TIMELINE_METHODS = new Set(["to", "from", "fromTo", "set", "add", "addLabel", "call"]);
const ARRAY_CALLBACKS = new Set(["forEach", "map", "filter", "some", "every", "find"]);

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";
const isFunction = (node: Node): boolean =>
  node.type === "FunctionDeclaration" ||
  node.type === "FunctionExpression" ||
  node.type === "ArrowFunctionExpression";
const nodes = (value: unknown): Node[] => (Array.isArray(value) ? value.filter(isNode) : []);

/** The name of a non-computed property key, or of a computed string or number literal. */
export function keyName(node: Node, key = "key"): string | undefined {
  const child = node[key];
  if (!isNode(child)) return undefined;
  if (!node["computed"] && child.type === "Identifier") return child["name"] as string;
  if (child.type === "Literal" && ["string", "number"].includes(typeof child["value"])) {
    return String(child["value"]);
  }
  return undefined;
}

/**
 * Walks a program, calling `visit` on every node with the scope it is in.
 * Property names, labels and import specifiers are not visited: they are not
 * references. `buildFunction` is the module's `build`, whose first parameter
 * is the context.
 */
export class Analysis {
  constructor(
    private readonly facts: Facts,
    private readonly buildFunction: Node | undefined,
  ) {}

  walk(program: Node, visit: Visitor): void {
    const scope = new Scope(undefined);
    this.hoistVars(program, scope);
    this.hoistLexical(nodes(program["body"]), scope);
    this.visit(program, undefined, scope, visit);
  }

  private visit(node: Node, parent: Node | undefined, scope: Scope, visit: Visitor): void {
    visit(node, parent, scope);
    let inner = scope;
    if (isFunction(node)) {
      inner = this.functionScope(node, parent, scope);
    } else if (
      node.type === "BlockStatement" ||
      node.type === "StaticBlock" ||
      node.type === "SwitchStatement"
    ) {
      // A function's body block shares the function's scope, made above.
      if (parent === undefined || !isFunction(parent)) {
        inner = new Scope(scope);
        const statements =
          node.type === "SwitchStatement"
            ? nodes(node["cases"]).flatMap((one) => nodes(one["consequent"]))
            : nodes(node["body"]);
        this.hoistLexical(statements, inner);
      }
    } else if (
      node.type === "ForStatement" ||
      node.type === "ForInStatement" ||
      node.type === "ForOfStatement"
    ) {
      inner = new Scope(scope);
      const head = (node["init"] ?? node["left"]) as Node | null;
      if (head?.type === "VariableDeclaration" && head["kind"] !== "var") {
        const right = node["right"];
        for (const declarator of nodes(head["declarations"])) {
          const value: Binding =
            node.type === "ForOfStatement" && isNode(right)
              ? () => element(this.evaluate(right, scope))
              : () => this.initial(declarator, inner);
          this.declare(declarator["id"] as Node, inner, value);
        }
      }
    } else if (node.type === "CatchClause" && isNode(node["param"])) {
      inner = new Scope(scope);
      this.declare(node["param"], inner, () => undefined);
    }
    for (const key of visitorKeys[node.type] ?? []) {
      if (!isReference(node, key)) continue;
      const child = node[key];
      for (const one of Array.isArray(child) ? child : [child]) {
        if (isNode(one)) this.visit(one, node, inner, visit);
      }
    }
  }

  private functionScope(node: Node, parent: Node | undefined, outer: Scope): Scope {
    const scope = new Scope(outer);
    if (node.type === "FunctionExpression" && isNode(node["id"])) {
      this.declare(node["id"], scope, () => undefined);
    }
    nodes(node["params"]).forEach((param, index) => {
      this.declare(param, scope, () => this.parameter(node, parent, index, outer));
    });
    const body = node["body"];
    if (isNode(body) && body.type === "BlockStatement") {
      this.hoistVars(body, scope);
      this.hoistLexical(nodes(body["body"]), scope);
    }
    return scope;
  }

  /** The value of parameter `index`: the context for `build`, an element for an array callback. */
  private parameter(
    fn: Node,
    parent: Node | undefined,
    index: number,
    outer: Scope,
  ): Value | undefined {
    if (index !== 0) return undefined;
    if (fn === this.buildFunction) return { kind: "ctx" };
    const callee = parent?.type === "CallExpression" ? (parent["callee"] as Node) : undefined;
    if (
      callee?.type === "MemberExpression" &&
      nodes(parent!["arguments"])[0] === fn &&
      ARRAY_CALLBACKS.has(keyName(callee, "property") ?? "")
    ) {
      return element(this.evaluate(callee["object"] as Node, outer));
    }
    return undefined;
  }

  private hoistVars(node: Node, scope: Scope): void {
    for (const key of visitorKeys[node.type] ?? []) {
      const child = node[key];
      for (const one of Array.isArray(child) ? child : [child]) {
        if (!isNode(one) || isFunction(one)) continue;
        if (one.type === "VariableDeclaration" && one["kind"] === "var") {
          for (const declarator of nodes(one["declarations"])) {
            this.declare(declarator["id"] as Node, scope, () => this.initial(declarator, scope));
          }
        }
        this.hoistVars(one, scope);
      }
    }
  }

  private hoistLexical(statements: Node[], scope: Scope): void {
    for (const statement of statements) {
      const declaration =
        (statement.type === "ExportNamedDeclaration" ||
          statement.type === "ExportDefaultDeclaration") &&
        isNode(statement["declaration"])
          ? statement["declaration"]
          : statement;
      if (declaration.type === "VariableDeclaration" && declaration["kind"] !== "var") {
        for (const declarator of nodes(declaration["declarations"])) {
          this.declare(declarator["id"] as Node, scope, () => this.initial(declarator, scope));
        }
      } else if (
        (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") &&
        isNode(declaration["id"])
      ) {
        this.declare(declaration["id"], scope, () => undefined);
      } else if (declaration.type === "ImportDeclaration") {
        for (const specifier of nodes(declaration["specifiers"])) {
          this.declare(specifier["local"] as Node, scope, () => undefined);
        }
      }
    }
  }

  private initial(declarator: Node, scope: Scope): Value | undefined {
    const init = declarator["init"];
    return isNode(init) ? this.evaluate(init, scope) : undefined;
  }

  /** Declares every name a binding pattern binds, each with its part of `value`. */
  private declare(pattern: Node, scope: Scope, value: Binding): void {
    switch (pattern.type) {
      case "Identifier":
        scope.declare(pattern["name"] as string, value);
        break;
      case "ObjectPattern":
        for (const property of nodes(pattern["properties"])) {
          if (property.type === "RestElement") {
            this.declare(property["argument"] as Node, scope, () => undefined);
            continue;
          }
          const key = keyName(property);
          this.declare(property["value"] as Node, scope, () =>
            key === undefined ? undefined : this.member(value(), key),
          );
        }
        break;
      case "ArrayPattern":
        for (const item of nodes(pattern["elements"])) {
          this.declare(item, scope, () => element(value()));
        }
        break;
      case "AssignmentPattern":
        this.declare(pattern["left"] as Node, scope, value);
        break;
      case "RestElement":
        this.declare(pattern["argument"] as Node, scope, () => undefined);
        break;
    }
  }

  /** What `expression` evaluates to, as far as lint can tell. */
  evaluate(expression: Node, scope: Scope): Value | undefined {
    switch (expression.type) {
      case "Identifier": {
        const name = expression["name"] as string;
        const binding = scope.lookup(name);
        if (binding !== undefined) return binding();
        return this.member({ kind: "global", path: "" }, name);
      }
      case "MemberExpression": {
        const object = this.evaluate(expression["object"] as Node, scope);
        const name = keyName(expression, "property");
        return name === undefined ? element(object) : this.member(object, name);
      }
      case "CallExpression":
        return this.call(expression, scope);
      case "NewExpression": {
        const callee = this.evaluate(expression["callee"] as Node, scope);
        return callee?.kind === "global" && callee.path === "Audio" ? { kind: "media" } : undefined;
      }
      case "ObjectExpression":
        return { kind: "object", node: expression, scope };
      case "ArrayExpression":
        return { kind: "array", node: expression, scope };
      case "Literal":
        return typeof expression["value"] === "string"
          ? { kind: "string", value: expression["value"] }
          : undefined;
      case "TemplateLiteral": {
        const quasis = nodes(expression["quasis"]);
        return quasis.length === 1
          ? { kind: "string", value: (quasis[0]!["value"] as { cooked: string }).cooked }
          : undefined;
      }
      case "ChainExpression":
      case "ParenthesizedExpression":
        return this.evaluate(expression["expression"] as Node, scope);
      case "AwaitExpression":
        return this.evaluate(expression["argument"] as Node, scope);
      case "SequenceExpression":
        return this.evaluate(nodes(expression["expressions"]).at(-1)!, scope);
      default:
        return undefined;
    }
  }

  member(object: Value | undefined, name: string): Value | undefined {
    switch (object?.kind) {
      case "global": {
        const path = object.path === "" ? name : `${object.path}.${name}`;
        if (object.path === "" && GLOBAL_OBJECT.has(name)) return object;
        if (path === "gsap") return { kind: "gsap" };
        return { kind: "global", path };
      }
      case "ctx":
        return name === "tl"
          ? { kind: "timeline" }
          : name === "gsap"
            ? { kind: "gsap" }
            : name === "q"
              ? { kind: "selector" }
              : undefined;
      case "object": {
        // A later duplicate key wins, as in JavaScript.
        const property = nodes(object.node["properties"]).findLast(
          (one) => one.type === "Property" && one["kind"] === "init" && keyName(one) === name,
        );
        return property === undefined
          ? undefined
          : this.evaluate(property["value"] as Node, object.scope);
      }
      case "mediaList":
        return /^\d+$/.test(name) ? { kind: "media" } : undefined;
      default:
        return undefined;
    }
  }

  private call(expression: Node, scope: Scope): Value | undefined {
    const callee = expression["callee"] as Node;
    const args = nodes(expression["arguments"]);
    const text =
      args[0]?.type === "Literal" && typeof args[0]["value"] === "string"
        ? args[0]["value"]
        : undefined;
    if (callee.type !== "MemberExpression") {
      const target = this.evaluate(callee, scope);
      if (target?.kind === "selector" && text !== undefined && this.facts.selectsMedia(text)) {
        return { kind: "mediaList" };
      }
      return undefined;
    }
    const method = keyName(callee, "property");
    const receiver = this.evaluate(callee["object"] as Node, scope);
    if (
      receiver?.kind === "gsap" &&
      (method === "timeline" || TIMELINE_METHODS.has(method ?? ""))
    ) {
      return { kind: "timeline" };
    }
    if (receiver?.kind === "timeline" && TIMELINE_METHODS.has(method ?? ""))
      return { kind: "timeline" };
    if (text === undefined) return undefined;
    switch (method) {
      case "querySelector":
      case "closest":
        return this.facts.selectsMedia(text) ? { kind: "media" } : undefined;
      case "querySelectorAll":
        return this.facts.selectsMedia(text) ? { kind: "mediaList" } : undefined;
      case "getElementsByTagName":
        return /^(video|audio)$/i.test(text) ? { kind: "mediaList" } : undefined;
      case "getElementById":
        return this.facts.isMediaId(text) ? { kind: "media" } : undefined;
      case "createElement":
        return /^(video|audio)$/i.test(text) ? { kind: "media" } : undefined;
      default:
        return undefined;
    }
  }
}

/** An element of a list value. */
function element(list: Value | undefined): Value | undefined {
  return list?.kind === "mediaList" ? { kind: "media" } : undefined;
}

/** Whether child `key` of `node` holds expressions or bindings, not names. */
function isReference(node: Node, key: string): boolean {
  switch (node.type) {
    case "MemberExpression":
      return key !== "property" || Boolean(node["computed"]);
    case "Property":
    case "MethodDefinition":
    case "PropertyDefinition":
    case "AccessorProperty":
      return key !== "key" || Boolean(node["computed"]);
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
      return key !== "label";
    case "ImportDeclaration":
    case "ExportNamedDeclaration":
    case "ExportAllDeclaration":
      return key !== "specifiers" && key !== "exported";
    case "MetaProperty":
      return false;
    default:
      return true;
  }
}
