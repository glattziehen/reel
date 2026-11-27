import { generate, parse, walk, type CssNode, type Declaration, type WalkContext } from "css-tree";
import { finding, type Finding } from "../findings.ts";
import type { EmbeddedCss } from "./markup.ts";
import type { Ref } from "./refs.ts";

/** A parsed stylesheet, a `<style>` or a `style` attribute. */
export type Sheet = {
  /** Where it is written, for findings. */
  file: string;
  /** Project-relative directory its URLs resolve against. */
  base: string;
  ast: CssNode;
};

/** What a sheet's rules need from the rest of the project. */
export type StyleContext = {
  /** Lower-cased families that have an `@font-face` where this sheet applies. */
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

export function parseSheet(css: EmbeddedCss, file: string, base: string): Sheet {
  const ast = parse(css.text, {
    context: css.attribute ? "declarationList" : "stylesheet",
    positions: true,
    line: css.line,
    column: css.column,
    // css-tree keeps what it cannot parse as raw nodes, as browsers drop it.
    onParseError: () => {},
  });
  return { file, base, ast };
}

const lineOf = (node: CssNode): number => node.loc?.start.line ?? 1;

/** The sheet's `@import`s. */
export function sheetImports(sheet: Sheet): Ref[] {
  const imports: Ref[] = [];
  walk(sheet.ast, {
    visit: "Atrule",
    enter(node) {
      if (node.name.toLowerCase() !== "import" || node.prelude?.type !== "AtrulePrelude") return;
      const first = node.prelude.children.first;
      const url = first?.type === "Url" || first?.type === "String" ? first.value : undefined;
      if (url !== undefined) imports.push({ ...at(sheet, node), url, what: "@import" });
    },
  });
  return imports;
}

/**
 * Every URL the sheet loads: `url()`s, `@import` strings and `image-set()`
 * strings. A custom property's value is raw text whose relative URLs resolve
 * where it is used, so only its absolute URLs are taken, for `external_url`.
 */
export function sheetRefs(sheet: Sheet): Ref[] {
  // `@import url(…)` is a Url node and is found below; only string imports are added here.
  const refs: Ref[] = [];
  walk(sheet.ast, {
    visit: "Atrule",
    enter(node) {
      const first = node.prelude?.type === "AtrulePrelude" ? node.prelude.children.first : null;
      if (node.name.toLowerCase() === "import" && first?.type === "String") {
        refs.push({ ...at(sheet, node), url: first.value, what: "@import" });
      }
    },
  });
  const urls = (tree: CssNode, line: (node: CssNode) => number, keep: (url: string) => boolean) => {
    walk(tree, {
      enter(this: WalkContext, node: CssNode) {
        if (node.type === "Url" && keep(node.value)) {
          refs.push({
            base: sheet.base,
            file: sheet.file,
            line: line(node),
            url: node.value,
            what: "url()",
          });
        } else if (node.type === "Function" && /^(-webkit-)?image-set$/i.test(node.name)) {
          for (const child of node.children) {
            if (child.type === "String" && keep(child.value)) {
              refs.push({
                base: sheet.base,
                file: sheet.file,
                line: line(child),
                url: child.value,
                what: "image-set()",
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

function at(sheet: Sheet, node: CssNode): { base: string; file: string; line: number } {
  return { base: sheet.base, file: sheet.file, line: lineOf(node) };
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

/** `css_transition`, `host_animation` and `font_not_declared` in one sheet. */
export function lintSheet(sheet: Sheet, context: StyleContext): Finding[] {
  const findings: Finding[] = [];
  // Per enclosing rule: whether it selects the host, so `:host { & { … } }` counts too.
  const host: boolean[] = [];
  walk(sheet.ast, {
    enter(this: WalkContext, node: CssNode) {
      if (node.type === "Rule") {
        host.push(targetsHost(node.prelude, host.at(-1) ?? false));
        return;
      }
      if (node.type !== "Declaration") return;
      const property = node.property.toLowerCase();
      const where = { file: sheet.file, line: lineOf(node) };
      if (this.atrule?.name.toLowerCase() === "font-face") return;
      const values = candidates(node.value, context);
      if (
        (property === "transition" ||
          property === "transition-duration" ||
          property === "transition-delay") &&
        values.some(takesTime)
      ) {
        findings.push(
          finding("css_transition", {
            ...where,
            message: `${property}: ${generate(node.value)} animates on the wall clock, not on seek(t)`,
            fix: "remove the transition and animate the change with a tween on ctx.tl, or a @keyframes animation, which reel seeks",
          }),
        );
      }
      if (
        (property === "animation" || property === "animation-name") &&
        host.at(-1) === true &&
        generate(node.value).trim().toLowerCase() !== "none"
      ) {
        findings.push(
          finding("host_animation", {
            ...where,
            message: `a :host rule sets ${property}; animations on a module's host run on its parent's clock`,
            fix: 'move the animation to a wrapper element inside the module, e.g. <div class="scene">, and animate that',
          }),
        );
      }
      if (property === "font-family" || property === "font") {
        const missing = undeclared(node.property, values, context);
        if (missing.length > 0) {
          findings.push(
            finding("font_not_declared", {
              ...where,
              message: `font ${missing.map((name) => `"${name}"`).join(", ")} has no @font-face in a shared stylesheet or in this module or its children, so the machine's installed fonts decide what renders`,
              fix: "add an @font-face with the font file to a shared stylesheet (fonts in shared/fonts/), or use a generic family such as sans-serif",
            }),
          );
        }
      }
    },
    leave(node: CssNode) {
      if (node.type === "Rule") host.pop();
    },
  });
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

/** Whether a transition value written as text, as scripts set it, takes time. */
export function transitionTakesTime(text: string): boolean {
  return takesTime(parse(text, { context: "value", onParseError: () => {} }));
}

/** Whether a transition value has a duration or delay other than zero; without one nothing animates. */
function takesTime(value: CssNode): boolean {
  let time = false;
  walk(value, {
    visit: "Dimension",
    enter(node) {
      if (/^m?s$/i.test(node.unit) && Number(node.value) !== 0) time = true;
    },
  });
  return time;
}

/**
 * Whether a rule's selectors select the module's own host (or a pseudo-element
 * of it): `:host` or `:host(…)` without a combinator, or `&` without one
 * inside a rule that does.
 */
function targetsHost(prelude: CssNode, parentTargetsHost: boolean): boolean {
  if (prelude.type !== "SelectorList") return false;
  return prelude.children.some((selector) => {
    if (selector.type !== "Selector") return false;
    const first = selector.children.first;
    const start =
      (first?.type === "PseudoClassSelector" && /^host(-context)?$/i.test(first.name)) ||
      (first?.type === "NestingSelector" && parentTargetsHost);
    return start && !selector.children.some((part) => part.type === "Combinator");
  });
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
