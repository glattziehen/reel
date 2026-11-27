/** Attributes whose value is one URL. */
const URL_ATTRIBUTES = ["src", "href", "poster", "data", "xlink:href"];

/**
 * Rewrites relative URLs in parsed module markup to absolute ones against
 * `base`, the module's directory. A shadow root has no base URL of its own,
 * so without this every module would resolve against the page.
 */
export function resolveMarkup(fragment: DocumentFragment, base: URL): void {
  for (const element of fragment.querySelectorAll("*")) {
    for (const name of URL_ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (value !== null) element.setAttribute(name, resolveUrl(value, base));
    }
    const srcset = element.getAttribute("srcset");
    if (srcset !== null) element.setAttribute("srcset", resolveSrcset(srcset, base));
    const style = element.getAttribute("style");
    if (style !== null) element.setAttribute("style", resolveCss(style, base));
    if (element instanceof HTMLStyleElement) {
      element.textContent = resolveCss(element.textContent, base);
    }
  }
}

/** Rewrites `url(...)` and `@import "..."` in CSS text to absolute URLs against `base`. */
export function resolveCss(css: string, base: URL): string {
  return css
    .replace(
      /url\(\s*(["']?)(.*?)\1\s*\)/g,
      (_, quote: string, url: string) => `url(${quote}${resolveUrl(url, base)}${quote})`,
    )
    .replace(
      /@import\s+(["'])(.*?)\1/g,
      (_, quote: string, url: string) => `@import ${quote}${resolveUrl(url, base)}${quote}`,
    );
}

function resolveUrl(value: string, base: URL): string {
  const trimmed = value.trim();
  // Fragment-only references point into the same tree, as in SVG <use href="#id">.
  if (trimmed === "" || trimmed.startsWith("#")) return value;
  try {
    return new URL(trimmed, base).href;
  } catch {
    return value;
  }
}

function resolveSrcset(srcset: string, base: URL): string {
  return srcset
    .split(",")
    .map((candidate) => {
      const [url = "", ...descriptor] = candidate.trim().split(/\s+/);
      return [resolveUrl(url, base), ...descriptor].join(" ");
    })
    .join(", ");
}
