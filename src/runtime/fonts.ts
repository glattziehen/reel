import { resolveCanonicalUrls } from "./resolve.ts";

/**
 * Chromium ignores `@font-face` inside a shadow root, so a module's own fonts
 * would never load. Each module's rules are copied into one document-level
 * sheet, with their `src` URLs made absolute against the stylesheet that held
 * them. Shared stylesheets need none of this: they are linked into the
 * document as well as into every shadow root.
 */
let documentFonts: CSSStyleSheet | undefined;
/**
 * The hoisted rules in the sheet's order. Each has the places in the module
 * tree of every mount that declares it, and sits at the latest of them.
 */
const hoisted: { text: string; keys: number[][] }[] = [];

const latest = (keys: number[][]): number[] => keys.reduce((a, b) => (compare(a, b) >= 0 ? a : b));

/**
 * Hoists the `@font-face` rules of the mount at `position` (its index among
 * its siblings, from the top module down) from its `sheets` and every sheet
 * they `@import`. Modules mount in parallel, so rules are kept in module-tree
 * order (a module before its children, siblings in document order), then
 * source order. A rule several mounts declare keeps its latest place, so the
 * face that wins is the one that would win with every module's rules in one
 * document, in that order, whichever stylesheet loads first.
 */
export function hoistFontFaces(position: number[], sheets: CSSStyleSheet[]): void {
  const rules: string[] = [];
  collect(sheets, rules);
  rules.forEach((text, index) => {
    // The rule index ends the key: within a module, after its own position,
    // and below any child's, whose key has a sibling index there instead.
    const key = [...position, -1, index];
    const existing = hoisted.findIndex((rule) => rule.text === text);
    const keys = existing === -1 ? [key] : [...hoisted[existing]!.keys, key];
    if (existing !== -1) remove(existing);
    place(text, keys);
  });
}

/**
 * Forgets what the mount at `position` and the mounts below it declared: the
 * viewer re-mounts that subtree, which hoists its rules again. A rule another
 * mount still declares stays, at that mount's place.
 */
export function dropFontFaces(position: number[]): void {
  const inside = (key: number[]) => position.every((part, i) => key[i] === part);
  for (let i = hoisted.length - 1; i >= 0; i--) {
    const rule = hoisted[i]!;
    const keys = rule.keys.filter((key) => !inside(key));
    if (keys.length === rule.keys.length) continue;
    remove(i);
    if (keys.length > 0) place(rule.text, keys);
  }
}

function remove(index: number): void {
  hoisted.splice(index, 1);
  fontSheet().deleteRule(index);
}

function place(text: string, keys: number[][]): void {
  const key = latest(keys);
  let at = hoisted.findIndex((rule) => compare(latest(rule.keys), key) > 0);
  if (at === -1) at = hoisted.length;
  hoisted.splice(at, 0, { text, keys });
  fontSheet().insertRule(text, at);
}

function compare(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  }
  return a.length - b.length;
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
      // supportsText is the bare condition of supports(…), which may be a
      // declaration; parenthesized, it is a valid @supports condition.
      if (rule.supportsText) wrap.push(`@supports (${rule.supportsText})`);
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
