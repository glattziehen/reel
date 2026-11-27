/** Attributes whose value is one URL. */
const URL_ATTRIBUTES = ["src", "href", "poster", "data", "xlink:href"];

/**
 * Rewrites relative URLs in the attributes of parsed module markup to
 * absolute ones against `base`, the module's directory. A shadow root has no
 * base URL of its own, so without this every module would resolve against the
 * page. `<style>` elements are not touched here; `mountModule` links them from
 * the module's directory instead.
 */
export function resolveMarkup(fragment: DocumentFragment, base: URL): void {
  for (const element of fragment.querySelectorAll("*")) {
    for (const name of URL_ATTRIBUTES) {
      // A <reel-scene src> names a module directory, which mountModule resolves as a project path.
      if (name === "src" && element.localName === "reel-scene") continue;
      const value = element.getAttribute(name);
      if (value !== null) element.setAttribute(name, resolveUrl(value, base));
    }
    const srcset = element.getAttribute("srcset");
    if (srcset !== null) element.setAttribute("srcset", resolveSrcset(srcset, base));
    if (
      element.hasAttribute("style") &&
      (element instanceof HTMLElement || element instanceof SVGElement)
    ) {
      resolveDeclarations(element.style, base);
    }
  }
}

function resolveUrl(value: string, base: URL): string {
  const trimmed = value.trim();
  // Fragment-only references point into the same tree, as in SVG <use href="#id"> or url(#clip).
  if (trimmed === "" || trimmed.startsWith("#")) return value;
  try {
    return new URL(trimmed, base).href;
  } catch {
    return value;
  }
}

/**
 * Rewrites url() values in a style attribute. The browser has already parsed
 * it, and reads each value back in canonical form: every URL as `url("…")`
 * and every string double-quoted, whatever case, quoting or escapes the
 * author used. Custom properties keep their raw text and are left alone.
 */
function resolveDeclarations(style: CSSStyleDeclaration, base: URL): void {
  for (let i = 0; i < style.length; i++) {
    const name = style.item(i);
    if (name.startsWith("--")) continue;
    const value = style.getPropertyValue(name);
    if (!value.includes("url(")) continue;
    style.setProperty(name, resolveCanonicalUrls(value, base), style.getPropertyPriority(name));
  }
}

/** Resolves every `url("…")` in canonically serialized CSS, skipping strings. */
export function resolveCanonicalUrls(css: string, base: URL): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    if (css[i] === '"') {
      const end = stringEnd(css, i);
      out += css.slice(i, end);
      i = end;
    } else if (css.startsWith('url("', i)) {
      const end = stringEnd(css, i + 4);
      const url = unescapeCss(css.slice(i + 5, end - 1));
      out += `url(${quoteCss(resolveUrl(url, base))}`;
      i = end;
    } else {
      out += css[i];
      i++;
    }
  }
  return out;
}

/** Every `url("…")` in canonically serialized CSS, unescaped and unresolved. */
export function canonicalUrls(css: string): string[] {
  const urls: string[] = [];
  let i = 0;
  while (i < css.length) {
    if (css[i] === '"') {
      i = stringEnd(css, i);
    } else if (css.startsWith('url("', i)) {
      const end = stringEnd(css, i + 4);
      urls.push(unescapeCss(css.slice(i + 5, end - 1)));
      i = end;
    } else {
      i++;
    }
  }
  return urls;
}

/** Index just past the double-quoted string that starts at `start`. */
function stringEnd(css: string, start: number): number {
  let i = start + 1;
  while (i < css.length) {
    if (css[i] === "\\") i += 2;
    else if (css[i] === '"') return i + 1;
    else i++;
  }
  return css.length;
}

function unescapeCss(text: string): string {
  return text.replace(/\\(?:([0-9a-fA-F]{1,6})\s?|([\s\S]))/g, (_, hex?: string, char?: string) =>
    hex === undefined ? (char ?? "") : String.fromCodePoint(Number.parseInt(hex, 16)),
  );
}

function quoteCss(text: string): string {
  return `"${text.replace(/["\\]/g, "\\$&").replace(/\n/g, "\\a ")}"`;
}

/**
 * Resolves each candidate URL in a `srcset`, parsed as the HTML standard's
 * "parse a srcset attribute": a URL is a run of non-whitespace (so it may
 * contain commas, as data URLs do) with trailing commas removed, and its
 * descriptors run to the next comma outside parentheses.
 */
function resolveSrcset(srcset: string, base: URL): string {
  const candidates: string[] = [];
  let i = 0;
  for (;;) {
    while (i < srcset.length && /[\s,]/.test(srcset[i]!)) i++;
    if (i >= srcset.length) break;
    const start = i;
    while (i < srcset.length && !/\s/.test(srcset[i]!)) i++;
    let url = srcset.slice(start, i);
    let descriptors = "";
    if (url.endsWith(",")) {
      url = url.replace(/,+$/, "");
    } else {
      const descriptorStart = i;
      let depth = 0;
      while (i < srcset.length && !(srcset[i] === "," && depth === 0)) {
        if (srcset[i] === "(") depth++;
        else if (srcset[i] === ")") depth = Math.max(0, depth - 1);
        i++;
      }
      descriptors = srcset.slice(descriptorStart, i).trim();
      i++;
    }
    const resolved = resolveUrl(url, base);
    candidates.push(descriptors === "" ? resolved : `${resolved} ${descriptors}`);
  }
  return candidates.join(", ");
}
