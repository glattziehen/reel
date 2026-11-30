import { generate, parse, walk, type CssNode, type Declaration, type WalkContext } from "css-tree";
import { finding, type Finding } from "../findings.ts";
import type { InlineDeclaration } from "./script.ts";
import type { Ref } from "./refs.ts";

/** A parsed stylesheet. */
export type Sheet = {
  /** Where it is written, a project-relative path, for findings. */
  file: string;
  ast: CssNode;
};

/** What the style rules need from the rest of the project. */
export type StyleContext = {
  /** Lower-cased families an `@font-face` (or a `FontFace`) declares; CSS is global in the page. */
  fonts: Set<string>;
  /** Every custom property's declared values, to see through `var()`. */
  vars: Map<string, string[]>;
};

const GENERIC_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "math",
  "emoji",
  "fangsong",
]);
const CSS_WIDE = new Set(["inherit", "initial", "unset", "revert", "revert-layer"]);
const SYSTEM_FONTS = new Set([
  "caption",
  "icon",
  "menu",
  "message-box",
  "small-caption",
  "status-bar",
]);
const SIZE_KEYWORDS = new Set([
  "xx-small",
  "x-small",
  "small",
  "medium",
  "large",
  "x-large",
  "xx-large",
  "xxx-large",
  "smaller",
  "larger",
]);

export function parseSheet(text: string, file: string): Sheet {
  const ast = parse(text, {
    positions: true,
    // css-tree keeps what it cannot parse as raw nodes, as browsers drop it.
    onParseError: () => {},
  });
  return { file, ast };
}

const lineOf = (node: CssNode): number => node.loc?.start.line ?? 1;

/**
 * Every URL the sheet loads: `url()`s, `@import` strings and `image-set()`
 * strings. A custom property's value is raw text whose relative URLs resolve
 * where it is used, so only its absolute URLs are taken, for `external_url`.
 */
export function sheetRefs(sheet: Sheet): Ref[] {
  // An `@import`, with a string or `url()`, is reported as an import: a bare
  // name may be a package's CSS. Its Url node is skipped below.
  const refs: Ref[] = [];
  walk(sheet.ast, {
    visit: "Atrule",
    enter(node) {
      const first = node.prelude?.type === "AtrulePrelude" ? node.prelude.children.first : null;
      if (
        node.name.toLowerCase() === "import" &&
        (first?.type === "String" || first?.type === "Url")
      ) {
        refs.push({ ...at(sheet, node), url: first.value, what: "@import", from: "file" });
      }
    },
  });
  const urls = (tree: CssNode, line: (node: CssNode) => number, keep: (url: string) => boolean) => {
    walk(tree, {
      enter(this: WalkContext, node: CssNode) {
        if (node.type === "Url" && this.atrule?.name.toLowerCase() === "import") return;
        if (node.type === "Url" && keep(node.value)) {
          refs.push({
            file: sheet.file,
            line: line(node),
            url: node.value,
            what: "url()",
            from: "file",
          });
        } else if (node.type === "Function" && /^(-webkit-)?image-set$/i.test(node.name)) {
          for (const child of node.children) {
            if (child.type === "String" && keep(child.value)) {
              refs.push({
                file: sheet.file,
                line: line(child),
                url: child.value,
                what: "image-set()",
                from: "file",
              });
            }
          }
        }
      },
    });
  };
  urls(sheet.ast, lineOf, () => true);
  walk(sheet.ast, {
    visit: "Declaration",
    enter(node) {
      if (!node.property.startsWith("--") || node.value.type !== "Raw") return;
      const value = parse(node.value.value, { context: "value", onParseError: () => {} });
      urls(
        value,
        () => lineOf(node),
        (url) => /^\s*(https?:)?\/\//i.test(url),
      );
    },
  });
  return refs;
}

function at(sheet: Sheet, node: CssNode): { file: string; line: number } {
  return { file: sheet.file, line: lineOf(node) };
}

/** Lower-cased families the sheet's `@font-face` rules declare. */
export function declaredFonts(sheet: Sheet): string[] {
  const fonts: string[] = [];
  walk(sheet.ast, {
    visit: "Declaration",
    enter(node) {
      if (this.atrule?.name.toLowerCase() !== "font-face") return;
      if (node.property.toLowerCase() !== "font-family") return;
      const [family] = families(node.value);
      if (family !== undefined) fonts.push(family.name);
    },
  });
  return fonts;
}

/** Adds the sheet's custom property declarations to `vars`, after any already there. */
export function collectVars(sheet: Sheet, vars: Map<string, string[]>): void {
  walk(sheet.ast, {
    visit: "Declaration",
    enter(node) {
      if (!node.property.startsWith("--")) return;
      vars.set(node.property, [...(vars.get(node.property) ?? []), generate(node.value)]);
    },
  });
}

/** `css_transition` and `font_not_declared` in one sheet. */
export function lintSheet(sheet: Sheet, context: StyleContext): Finding[] {
  const findings: Finding[] = [];
  walk(sheet.ast, {
    visit: "Declaration",
    enter(node) {
      if (this.atrule?.name.toLowerCase() === "font-face") return;
      findings.push(
        ...lintDeclaration(
          node.property,
          candidates(node.value, context),
          generate(node.value),
          { file: sheet.file, line: lineOf(node) },
          context,
        ),
      );
    },
  });
  return findings;
}

/** The same rules over the declarations of a script's inline `style` objects. */
export function lintInline(
  declarations: InlineDeclaration[],
  file: string,
  context: StyleContext,
): Finding[] {
  return declarations.flatMap((declaration) =>
    lintDeclaration(
      declaration.property,
      expandVars(declaration.value, context.vars, 0).map((text) =>
        parse(text, { context: "value", onParseError: () => {} }),
      ),
      declaration.value,
      { file, line: declaration.line },
      context,
    ),
  );
}

function lintDeclaration(
  written: string,
  values: CssNode[],
  text: string,
  where: { file: string; line: number },
  context: StyleContext,
): Finding[] {
  // `-webkit-transition` animates as `transition` does.
  const property = written.toLowerCase().replace(/^-(webkit|moz|ms|o)-/, "");
  const findings: Finding[] = [];
  if (
    (property === "transition" ||
      property === "transition-duration" ||
      property === "transition-delay") &&
    values.some(takesTime)
  ) {
    findings.push(
      finding("css_transition", {
        ...where,
        message: `${property}: ${text} animates on the wall clock, not on the frame`,
        fix: "remove the transition and compute the changing value from useFrame(), or use a @keyframes animation, which reel seeks",
      }),
    );
  }
  if (property === "font-family" || property === "font") {
    const missing = undeclared(property, values, context);
    if (missing.length > 0) {
      findings.push(
        finding("font_not_declared", {
          ...where,
          message: `font ${missing.map((name) => `"${name}"`).join(", ")} has no @font-face, so the machine's installed fonts decide what renders`,
          fix: "add an @font-face with the font file (in src/, imported from CSS) to a stylesheet the video imports, or use a generic family such as sans-serif",
        }),
      );
    }
  }
  return findings;
}

/**
 * The values a declaration can take, with every `var()` replaced by each
 * value the module sees for it, or by its fallback when it sees none. A
 * `var()` with neither gives nothing to judge. At most 16 combinations.
 */
function candidates(value: Declaration["value"], context: StyleContext): CssNode[] {
  if (value.type !== "Value") return [];
  return expandVars(generate(value), context.vars, 0).map((text) =>
    parse(text, { context: "value", onParseError: () => {} }),
  );
}

function expandVars(text: string, vars: Map<string, string[]>, depth: number): string[] {
  const at = text.search(/var\(/i);
  if (at === -1) return [text];
  if (depth > 8) return [];
  let level = 0;
  let comma = -1;
  let end = -1;
  for (let i = at + 3; i < text.length && end === -1; i++) {
    if (text[i] === "(") level++;
    else if (text[i] === ")" && --level === 0) end = i;
    else if (text[i] === "," && level === 1 && comma === -1) comma = i;
  }
  if (end === -1) return [];
  const name = text.slice(at + 4, comma === -1 ? end : comma).trim();
  const values = vars.get(name) ?? (comma === -1 ? [] : [text.slice(comma + 1, end)]);
  const out: string[] = [];
  for (const one of values) {
    for (const expanded of expandVars(
      text.slice(0, at) + one + text.slice(end + 1),
      vars,
      depth + 1,
    )) {
      if (out.push(expanded) >= 16) return out;
    }
  }
  return out;
}

/** Whether a transition value has a duration or delay other than zero; without one nothing animates. */
function takesTime(value: CssNode): boolean {
  if (value.type !== "Value") return false;
  // Each comma-separated transition animates only with a time other than
  // zero, and not when its property is `none`.
  const items: CssNode[][] = [[]];
  for (const node of value.children) {
    if (node.type === "Operator" && node.value === ",") items.push([]);
    else items.at(-1)!.push(node);
  }
  return items.some((item) => {
    if (item.some((node) => node.type === "Identifier" && node.name.toLowerCase() === "none")) {
      return false;
    }
    return item.some((node) => {
      if (node.type === "Dimension") return seconds(node) !== 0;
      // A calc() of times is summed; anything else is left to the runtime.
      if (node.type === "Function" && node.name.toLowerCase() === "calc") {
        const total = timeSum(node);
        return total !== undefined && total !== 0;
      }
      return false;
    });
  });
}

/** A time dimension in seconds; 0 for any other unit. */
function seconds(node: CssNode): number {
  if (node.type !== "Dimension" || !/^m?s$/i.test(node.unit)) return 0;
  return Number(node.value) / (node.unit.toLowerCase() === "ms" ? 1000 : 1);
}

/** The value of a `calc()` that adds and subtracts times only; `undefined` for anything else. */
function timeSum(calc: CssNode): number | undefined {
  if (calc.type !== "Function") return undefined;
  let total = 0;
  let sign = 1;
  for (const node of calc.children) {
    if (node.type === "Operator" && (node.value === "+" || node.value === "-")) {
      sign = node.value === "-" ? -1 : 1;
    } else if (node.type === "Dimension" && /^m?s$/i.test(node.unit)) {
      total += sign * seconds(node);
    } else if (node.type !== "WhiteSpace") {
      return undefined;
    }
  }
  return total;
}

/**
 * Families in a `font-family` or `font` declaration that would come from
 * the machine: those before the first generic or declared family. Families
 * after it only fill in glyphs it lacks.
 */
function undeclared(property: string, values: CssNode[], context: StyleContext): string[] {
  const missing = new Set<string>();
  for (const value of values) {
    const list = property.toLowerCase() === "font" ? shorthandFamilies(value) : families(value);
    for (const family of list) {
      if (CSS_WIDE.has(family.name) && !family.quoted) break;
      if ((GENERIC_FAMILIES.has(family.name) && !family.quoted) || context.fonts.has(family.name)) {
        break;
      }
      missing.add(family.written);
    }
  }
  return [...missing];
}

type Family = { name: string; written: string; quoted: boolean };

/** The comma-separated families of a `font-family` value; lower-cased names, as fonts match. */
function families(value: CssNode): Family[] {
  if (value.type !== "Value") return [];
  return familiesOf(value.children.toArray());
}

function familiesOf(nodes: CssNode[]): Family[] {
  const list: Family[] = [];
  let words: string[] = [];
  let quoted: string | undefined;
  const end = () => {
    const written = quoted ?? words.join(" ");
    if (written !== "")
      list.push({ name: written.toLowerCase(), written, quoted: quoted !== undefined });
    words = [];
    quoted = undefined;
  };
  for (const node of nodes) {
    if (node.type === "Operator" && node.value === ",") end();
    else if (node.type === "String") quoted = node.value;
    else if (node.type === "Identifier") words.push(node.name);
    // Anything else (a var() among other tokens) makes the family unknowable.
    else return [];
  }
  end();
  return list;
}

/** The families of a `font` shorthand: everything after the size and optional `/ line-height`. */
function shorthandFamilies(value: CssNode): Family[] {
  if (value.type !== "Value") return [];
  const nodes = value.children.toArray();
  const first = nodes[0];
  if (
    nodes.length === 1 &&
    first?.type === "Identifier" &&
    SYSTEM_FONTS.has(first.name.toLowerCase())
  ) {
    return [];
  }
  const size = nodes.findIndex(
    (node) =>
      node.type === "Dimension" ||
      node.type === "Percentage" ||
      (node.type === "Number" && node.value === "0") ||
      (node.type === "Identifier" && SIZE_KEYWORDS.has(node.name.toLowerCase())) ||
      (node.type === "Function" && /^(calc|clamp|min|max)$/i.test(node.name)),
  );
  if (size === -1) return [];
  let start = size + 1;
  if (nodes[start]?.type === "Operator" && (nodes[start] as { value: string }).value === "/")
    start += 2;
  return familiesOf(nodes.slice(start));
}

/** Whether a selector list selects `<video>` or `<audio>`, by tag or by a media element's id. */
export function selectsMedia(selector: string, mediaIds: Set<string>): boolean {
  let list: CssNode;
  try {
    list = parse(selector, { context: "selectorList" });
  } catch {
    return false;
  }
  if (list.type !== "SelectorList") return false;
  return list.children.some((one) => {
    if (one.type !== "Selector") return false;
    const parts = one.children.toArray();
    const last = parts.slice(parts.findLastIndex((part) => part.type === "Combinator") + 1);
    return last.some(
      (part) =>
        (part.type === "TypeSelector" && /^(video|audio)$/i.test(part.name)) ||
        (part.type === "IdSelector" && mediaIds.has(part.name)),
    );
  });
}

/**
 * The URLs a CSS value written as a string loads: its `url()`s and
 * `image-set()` strings, read from the parsed value, so a string that only
 * contains `url(` loads nothing.
 */
export function valueUrls(text: string): string[] {
  const urls: string[] = [];
  walk(parse(text, { context: "value", onParseError: () => {} }), {
    enter(node: CssNode) {
      if (node.type === "Url") urls.push(node.value);
      else if (node.type === "Function" && /^(-webkit-)?image-set$/i.test(node.name)) {
        for (const child of node.children) if (child.type === "String") urls.push(child.value);
      }
    },
  });
  return urls;
}
