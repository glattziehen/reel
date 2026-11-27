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

function collect(sheets: CSSStyleSheet[], rules: string[]): void {
  for (const sheet of sheets) {
    for (const rule of sheet.cssRules) {
      if (rule instanceof CSSImportRule && rule.styleSheet !== null) {
        collect([rule.styleSheet], rules);
      } else if (rule instanceof CSSFontFaceRule && sheet.href !== null) {
        // cssText serializes every URL as url("…"), which resolveCanonicalUrls expects.
        rules.push(resolveCanonicalUrls(rule.cssText, new URL(sheet.href)));
      }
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
