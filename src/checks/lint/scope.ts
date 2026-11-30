import { visitorKeys } from "oxc-parser";

// Just enough scope analysis for lint to follow names: which identifiers are
// globals, what a local name was bound to (an alias of a global, a media
// element or a ref to one, an object literal), and nothing more.
// Reassignment is ignored: a binding has the value of its initializer.

/** An ESTree node from oxc-parser, read loosely. */
export type Node = { type: string; start: number; end: number; [key: string]: unknown };

/** What lint knows about the value of an expression. */
export type Value =
  /** A property path on the global object; `""` is the global object itself. */
  | { kind: "global"; path: string }
  /** An `HTMLMediaElement`, or a list of them. */
  | { kind: "media" }
  /** Another DOM element, whose `style` is the element's. */
  | { kind: "element" }
  /** A ref object whose `current` is such an element. */
  | { kind: "elementRef" }
  | { kind: "boolean"; value: boolean }
  | { kind: "null" }
  | { kind: "mediaList" }
  /** A ref object whose `current` is a media element. */
  | { kind: "mediaRef" }
  /** An object literal, read in `scope`. */
  | { kind: "object"; node: Node; scope: Scope }
  /** An array literal, read in `scope`. */
  | { kind: "array"; node: Node; scope: Scope }
  /** A string known without evaluation: a literal, or a template without substitutions. */
  | { kind: "string"; value: string }
  | { kind: "number"; value: number };

type Binding = () => Value | undefined;

export class Scope {
  private readonly bindings = new Map<string, Binding>();
  /** The identifier each name was declared by, to tie facts from JSX to a binding, not a name. */
  private readonly declarations = new Map<string, Node>();
  readonly parent: Scope | undefined;

  constructor(parent: Scope | undefined) {
    this.parent = parent;
  }

  declare(name: string, value: Binding, declaration?: Node): void {
    if (declaration !== undefined) this.declarations.set(name, declaration);
    else this.declarations.delete(name);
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

  /** The identifier that declared `name` where it is visible from here. */
  declaration(name: string): Node | undefined {
    if (this.bindings.has(name)) return this.declarations.get(name);
    return this.parent?.declaration(name);
  }
}

/** What an analysis knows about the file from a first look at its JSX. */
export type Facts = {
  /** Whether a selector string selects `<video>` or `<audio>` elements. */
  selectsMedia(selector: string): boolean;
  /** Whether an `id` belongs to a `<video>` or `<audio>` element of the file. */
  isMediaId(id: string): boolean;
  /** Declarations of the names passed as `ref` to a `<video>` or `<audio>`. */
  mediaRefs: Set<Node>;
  /** Declarations of the names passed as `ref` to any other host element. */
  elementRefs: Set<Node>;
  /** Functions passed as `ref` to a `<video>` or `<audio>`: their parameter is the element. */
  mediaCallbacks: Set<Node>;
};

export type Visitor = (node: Node, parent: Node | undefined, scope: Scope) => void;

const GLOBAL_OBJECT = new Set(["window", "globalThis", "self"]);
const ARRAY_CALLBACKS = new Set(["forEach", "map", "filter", "some", "every", "find"]);
const MEDIA_TYPES = new Set(["HTMLVideoElement", "HTMLAudioElement", "HTMLMediaElement"]);
/** DOM element types other than media: `HTMLDivElement`, `SVGSVGElement`, `Element`. */
const ELEMENT_TYPE = /^(HTML\w*Element|SVG\w*Element|Element)$/;

/** What a value typed as `type` is: a media element, another element, or unknown. */
function typed(type: string | undefined): Value | undefined {
  if (type === undefined) return undefined;
  if (MEDIA_TYPES.has(type)) return { kind: "media" };
  return ELEMENT_TYPE.test(type) ? { kind: "element" } : undefined;
}
/** TypeScript nodes that hold a value; every other `TS…` node is a type and holds no reference. */
const TS_EXPRESSIONS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
  "TSParameterProperty",
  "TSExportAssignment",
  "TSEnumDeclaration",
  "TSEnumBody",
  "TSEnumMember",
]);

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";
const isFunction = (node: Node): boolean =>
  node.type === "FunctionDeclaration" ||
  node.type === "FunctionExpression" ||
  node.type === "ArrowFunctionExpression";
export const nodes = (value: unknown): Node[] => (Array.isArray(value) ? value.filter(isNode) : []);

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

/** The type a `TSTypeReference` names, for `x as HTMLVideoElement` and `useRef<HTMLVideoElement>`. */
function typeName(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (node.type === "TSTypeAnnotation") return typeName(node["typeAnnotation"]);
  if (node.type === "TSUnionType") {
    // `HTMLVideoElement | null`
    return nodes(node["types"])
      .map(typeName)
      .find((name) => name !== undefined);
  }
  if (node.type !== "TSTypeReference") return undefined;
  const name = node["typeName"];
  return isNode(name) && name.type === "Identifier" ? (name["name"] as string) : undefined;
}

/**
 * Walks a program, calling `visit` on every node that holds a value, with
 * the scope it is in. Property names, labels, import specifiers and types
 * are not visited: they are not references.
 */
export class Analysis {
  private readonly facts: Facts;

  constructor(facts: Facts) {
    this.facts = facts;
  }

  walk(program: Node, visit: Visitor): void {
    const scope = new Scope(undefined);
    this.hoistVars(program, scope);
    this.hoistLexical(nodes(program["body"]), scope);
    this.visit(program, undefined, scope, visit);
  }

  private visit(node: Node, parent: Node | undefined, scope: Scope, visit: Visitor): void {
    if (node.type.startsWith("TS") && !TS_EXPRESSIONS.has(node.type)) return;
    if (node["declare"] === true) return;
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
          this.bind(declarator["id"] as Node, inner, value);
        }
      }
    } else if (node.type === "ClassExpression" && isNode(node["id"])) {
      // A class expression's name is bound inside its own body only.
      inner = new Scope(scope);
      this.bind(node["id"], inner, () => undefined);
    } else if (node.type === "CatchClause" && isNode(node["param"])) {
      inner = new Scope(scope);
      this.bind(node["param"], inner, () => undefined);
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
      this.bind(node["id"], scope, () => undefined);
    }
    nodes(node["params"]).forEach((param, index) => {
      this.bind(param, scope, () => this.parameter(node, param, parent, index, outer));
    });
    const body = node["body"];
    if (isNode(body) && body.type === "BlockStatement") {
      this.hoistVars(body, scope);
      this.hoistLexical(nodes(body["body"]), scope);
    }
    return scope;
  }

  /**
   * The value of parameter `index`: the element for a media element's
   * callback ref or a parameter typed as one, an element of the list for an
   * array callback.
   */
  private parameter(
    fn: Node,
    param: Node,
    parent: Node | undefined,
    index: number,
    outer: Scope,
  ): Value | undefined {
    const annotated = typed(typeName(param["typeAnnotation"]));
    if (annotated !== undefined) return annotated;
    if (index !== 0) return undefined;
    if (this.facts.mediaCallbacks.has(fn)) return { kind: "media" };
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
            this.bind(declarator["id"] as Node, scope, () => this.initial(declarator, scope));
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
          this.bind(declarator["id"] as Node, scope, () => this.initial(declarator, scope));
        }
      } else if (
        (declaration.type === "FunctionDeclaration" ||
          declaration.type === "ClassDeclaration" ||
          declaration.type === "TSEnumDeclaration") &&
        isNode(declaration["id"])
      ) {
        this.bind(declaration["id"], scope, () => undefined);
      } else if (declaration.type === "ImportDeclaration") {
        for (const specifier of nodes(declaration["specifiers"])) {
          this.bind(specifier["local"] as Node, scope, () => undefined);
        }
      }
    }
  }

  private initial(declarator: Node, scope: Scope): Value | undefined {
    const id = declarator["id"];
    const annotated = isNode(id) ? typed(typeName(id["typeAnnotation"])) : undefined;
    if (annotated !== undefined) return annotated;
    const init = declarator["init"];
    return isNode(init) ? this.evaluate(init, scope) : undefined;
  }

  /** Declares every name a binding pattern binds, each with its part of `value`. */
  private bind(pattern: Node, scope: Scope, value: Binding): void {
    switch (pattern.type) {
      case "Identifier": {
        // A name passed as `ref` to an element holds the element in `current`.
        const ref = this.facts.mediaRefs.has(pattern)
          ? MEDIA_REF
          : this.facts.elementRefs.has(pattern)
            ? ELEMENT_REF
            : undefined;
        scope.declare(pattern["name"] as string, () => value() ?? ref, pattern);
        break;
      }
      case "ObjectPattern":
        for (const property of nodes(pattern["properties"])) {
          if (property.type === "RestElement") {
            this.bind(property["argument"] as Node, scope, () => undefined);
            continue;
          }
          const key = keyName(property);
          this.bind(property["value"] as Node, scope, () =>
            key === undefined ? undefined : this.member(value(), key),
          );
        }
        break;
      case "ArrayPattern":
        for (const item of nodes(pattern["elements"])) {
          this.bind(item, scope, () => element(value()));
        }
        break;
      case "AssignmentPattern":
        this.bind(pattern["left"] as Node, scope, value);
        break;
      case "RestElement":
        this.bind(pattern["argument"] as Node, scope, () => undefined);
        break;
      case "TSParameterProperty":
        this.bind(pattern["parameter"] as Node, scope, value);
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
        if (expression["value"] === null && expression["raw"] === "null") return { kind: "null" };
        if (typeof expression["value"] === "boolean") {
          return { kind: "boolean", value: expression["value"] };
        }
        return typeof expression["value"] === "string"
          ? { kind: "string", value: expression["value"] }
          : typeof expression["value"] === "number"
            ? { kind: "number", value: expression["value"] }
            : undefined;
      case "TemplateLiteral": {
        const quasis = nodes(expression["quasis"]);
        return quasis.length === 1
          ? { kind: "string", value: (quasis[0]!["value"] as { cooked: string }).cooked }
          : undefined;
      }
      case "TSAsExpression":
      case "TSTypeAssertion":
        return (
          typed(typeName(expression["typeAnnotation"])) ??
          this.evaluate(expression["expression"] as Node, scope)
        );
      case "ChainExpression":
      case "ParenthesizedExpression":
      case "TSNonNullExpression":
      case "TSSatisfiesExpression":
      case "TSInstantiationExpression":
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
        if (object.path === "" && GLOBAL_OBJECT.has(name)) return object;
        if (object.path === "document" && DOCUMENT_ELEMENTS.has(name)) return { kind: "element" };
        return { kind: "global", path: object.path === "" ? name : `${object.path}.${name}` };
      }
      case "mediaRef":
        return name === "current" ? { kind: "media" } : undefined;
      case "elementRef":
        return name === "current" ? { kind: "element" } : undefined;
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
    const method = callee.type === "MemberExpression" ? keyName(callee, "property") : undefined;
    const target = callee.type === "Identifier" ? (callee["name"] as string) : method;
    if (target === "useRef") {
      const kind = typed(
        typeName(nodes((expression["typeArguments"] as Node | null)?.["params"])[0]),
      );
      return kind?.kind === "media"
        ? MEDIA_REF
        : kind?.kind === "element"
          ? ELEMENT_REF
          : undefined;
    }
    const text =
      args[0]?.type === "Literal" && typeof args[0]["value"] === "string"
        ? args[0]["value"]
        : undefined;
    if (callee.type !== "MemberExpression" || text === undefined) return undefined;
    const receiver = this.evaluate(callee["object"] as Node, scope);
    // Element lookups on an element or the document; a factory of the
    // author's own with the same method name is not the DOM.
    const dom =
      receiver?.kind === "element" ||
      receiver?.kind === "media" ||
      (receiver?.kind === "global" && receiver.path === "document");
    if (!dom) return undefined;
    const media = /^(video|audio)$/i;
    switch (method) {
      case "querySelector":
      case "closest":
        return this.facts.selectsMedia(text) ? { kind: "media" } : { kind: "element" };
      case "querySelectorAll":
        return this.facts.selectsMedia(text) ? { kind: "mediaList" } : undefined;
      case "getElementsByTagName":
        return media.test(text) ? { kind: "mediaList" } : undefined;
      case "getElementById":
        return this.facts.isMediaId(text) ? { kind: "media" } : { kind: "element" };
      case "createElement":
        return media.test(text) ? { kind: "media" } : { kind: "element" };
      default:
        return undefined;
    }
  }
}

const MEDIA_REF: Value = { kind: "mediaRef" };
const ELEMENT_REF: Value = { kind: "elementRef" };
/** The document's own elements, reached as `document.body`. */
const DOCUMENT_ELEMENTS = new Set(["body", "documentElement", "head"]);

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
