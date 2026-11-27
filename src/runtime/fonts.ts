import { resolveCanonicalUrls } from "./resolve.ts";

/**
 * Chromium ignores `@font-face` inside a shadow root, so a module's own fonts
 * would never load. Each module's rules are copied into one document-level
 * sheet, with their `src` URLs made absolute against the stylesheet that held
 * them. Shared stylesheets need none of this: they are linked into the
 * document as well as into every shadow root.
 */
let documentFonts: CSSStyleSheet | undefined;
/** Sort keys of the hoisted rules, in the sheet's order. */
const keys: string[] = [];
const hoisted = new Set<string>();

/**
 * Hoists the `@font-face` rules of module `path`'s `sheets` and of every
 * sheet they `@import`. Modules mount in parallel, so rules are kept sorted
 * by module path, then source order: when two modules declare the same
 * family, the same one wins on every load.
 */
export function hoistFontFaces(path: string, sheets: CSSStyleSheet[]): void {
  const rules: string[] = [];
  collect(sheets, rules);
  rules.forEach((text, index) => {
    if (hoisted.has(text)) return;
    hoisted.add(text);
    const key = `${path}\u0000${String(index).padStart(6, "0")}`;
    let at = keys.findIndex((other) => other > key);
    if (at === -1) at = keys.length;
    keys.splice(at, 0, key);
    fontSheet().insertRule(text, at);
  });
}

/**
 * Collects `@font-face` rules, each wrapped in the conditions that enclose it
 * (`@media` and `@supports` blocks, and the media and supports conditions of
 * the `@import` that brought its sheet in), so a hoisted font applies exactly
 * when it would have in its own sheet. `@layer` blocks are entered without
 * wrapping: in the document they would only order fonts among themselves.
 */
function collect(sheets: CSSStyleSheet[], rules: string[]): void {
  for (const sheet of sheets) {
    if (sheet.href === null) continue;
    collectRules(sheet.cssRules, new URL(sheet.href), [], rules);
  }
}

function collectRules(list: CSSRuleList, base: URL, conditions: string[], rules: string[]): void {
  for (const rule of list) {
    if (rule instanceof CSSImportRule) {
      if (rule.styleSheet === null || rule.styleSheet.href === null) continue;
      const wrap = [...conditions];
      if (rule.supportsText) wrap.push(`@supports ${rule.supportsText}`);
      if (rule.media.mediaText !== "") wrap.push(`@media ${rule.media.mediaText}`);
      collectRules(rule.styleSheet.cssRules, new URL(rule.styleSheet.href), wrap, rules);
    } else if (rule instanceof CSSMediaRule) {
      collectRules(rule.cssRules, base, [...conditions, `@media ${rule.conditionText}`], rules);
    } else if (rule instanceof CSSSupportsRule) {
      collectRules(rule.cssRules, base, [...conditions, `@supports ${rule.conditionText}`], rules);
    } else if (rule instanceof CSSLayerBlockRule) {
      collectRules(rule.cssRules, base, conditions, rules);
    } else if (rule instanceof CSSFontFaceRule) {
      // cssText serializes every URL as url("…"), which resolveCanonicalUrls expects.
      const text = resolveCanonicalUrls(rule.cssText, base);
      rules.push(conditions.reduceRight((inner, condition) => `${condition} { ${inner} }`, text));
    }
  }
}

function fontSheet(): CSSStyleSheet {
  if (documentFonts === undefined) {
    documentFonts = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, documentFonts];
  }
  return documentFonts;
}
