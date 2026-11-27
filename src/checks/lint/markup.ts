import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { finding, type Finding } from "../findings.ts";
import type { Ref } from "./refs.ts";
import { lineOf, lineStarts } from "./lines.ts";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

/** CSS embedded in markup, with where it starts in the file. */
export type EmbeddedCss = { text: string; line: number; column: number; attribute: boolean };

/** What lint needs from a module's `scene.html`. */
export type Markup = {
  /** `<style>` contents and `style` attributes. */
  css: EmbeddedCss[];
  /** URLs in attributes, `<reel-scene src>` excepted; `stylesheet` marks a `<link rel=stylesheet>`. */
  refs: (Ref & { stylesheet: boolean })[];
  /** `id`s of `<video>` and `<audio>` elements, so scripts can tell a media element by selector. */
  mediaIds: Set<string>;
  findings: Finding[];
};

const SVG = "http://www.w3.org/2000/svg";
const XLINK = "http://www.w3.org/1999/xlink";
/** Attributes the runtime resolves against the module directory; `href` only where it loads something. */
const URL_ATTRIBUTES = new Set(["src", "poster", "data"]);

/**
 * Reads `scene.html` of module `dir` as `mountModule` does: a `<template>`
 * fragment with scripting disabled. Contents of nested `<template>`s are
 * inert, so they are skipped, as are comments.
 */
export function readMarkup(html: string, file: string, dir: string): Markup {
  const markup: Markup = { css: [], refs: [], mediaIds: new Set(), findings: [] };
  const lines = lineStarts(html);
  /** Line and column where an attribute's value starts in the file. */
  const valueStart = (start: number, end: number) => {
    const raw = html.slice(start, end);
    const equals = raw.indexOf("=");
    let offset = start + (equals === -1 ? 0 : equals + 1);
    while (/\s/.test(html[offset] ?? "")) offset++;
    if (html[offset] === '"' || html[offset] === "'") offset++;
    const line = lineOf(lines, offset);
    return { line, column: offset - lines[line - 1]! + 1 };
  };
  const visit = (node: Node) => {
    if (!("tagName" in node)) return;
    const element = node as Element;
    const location = element.sourceCodeLocation;
    const line = (name: string) => location?.attrs?.[name]?.startLine ?? location?.startLine ?? 1;
    const tag = element.tagName;
    const media = tag === "video" || tag === "audio";
    for (const attribute of element.attrs) {
      const name = attribute.prefix === "xlink" ? `xlink:${attribute.name}` : attribute.name;
      const ref = {
        base: dir,
        file,
        line: line(name),
        what: `<${tag} ${name}>`,
        url: attribute.value,
      };
      const where = location?.attrs?.[name];
      if (name === "style") {
        const start =
          where === undefined
            ? { line: line(name), column: 1 }
            : valueStart(where.startOffset, where.endOffset);
        markup.css.push({ text: attribute.value, ...start, attribute: true });
      } else if (/^on/i.test(attribute.name) && attribute.namespace === undefined) {
        markup.findings.push(
          finding("inline_event_handler", {
            file,
            line: line(name),
            message: `<${tag} ${name}> runs code when the browser fires an event, outside build and seek`,
            fix: "move this logic into build or seek",
          }),
        );
      } else if (name === "id" && media) {
        markup.mediaIds.add(attribute.value);
      } else if (name === "autoplay" && media) {
        markup.findings.push(
          finding("media_playback_call", {
            file,
            line: line(name),
            message: `<${tag} autoplay> plays on the wall clock, not on seek(t)`,
            fix: `remove autoplay; reel shows the ${tag === "video" ? "frame" : "sound"} for each t itself`,
          }),
        );
      } else if (name === "src" && tag === "reel-scene") {
        // A module directory; the static tree checks it.
      } else if (name === "src" && tag === "script" && isGsap(attribute.value)) {
        markup.findings.push(gsapLoaded(file, line(name), attribute.value));
      } else if (
        URL_ATTRIBUTES.has(name) ||
        (attribute.namespace === XLINK && attribute.name === "href") ||
        (name === "href" && (tag === "link" || element.namespaceURI === SVG))
      ) {
        const stylesheet =
          tag === "link" &&
          name === "href" &&
          element.attrs.some(
            (other) => other.name === "rel" && /(^|\s)stylesheet(\s|$)/i.test(other.value),
          );
        markup.refs.push({ ...ref, stylesheet });
      } else if (name === "srcset") {
        for (const candidate of srcsetUrls(attribute.value)) {
          markup.refs.push({ ...ref, url: candidate, stylesheet: false });
        }
      }
    }
    if (tag === "style") {
      const text = element.childNodes[0];
      if (text !== undefined && "value" in text) {
        const at = text.sourceCodeLocation;
        markup.css.push({
          text: text.value,
          line: at?.startLine ?? 1,
          column: at?.startCol ?? 1,
          attribute: false,
        });
      }
    }
    for (const child of element.childNodes) visit(child);
  };
  const fragment = parseFragment(html, { sourceCodeLocationInfo: true, scriptingEnabled: false });
  for (const node of fragment.childNodes) visit(node);
  return markup;
}

/** The URLs of a `srcset`: each candidate's first token, by the HTML standard's grammar. */
function srcsetUrls(srcset: string): string[] {
  const urls: string[] = [];
  let rest = srcset;
  for (;;) {
    rest = rest.replace(/^[\s,]+/, "");
    if (rest === "") return urls;
    const url = /^\S+/.exec(rest)![0];
    // A URL ending in commas ends its candidate; otherwise a descriptor follows up to the next comma.
    const bare = url.replace(/,+$/, "");
    urls.push(bare);
    rest = rest.slice(url.length);
    if (bare === url) rest = rest.replace(/^[^,]*/, "");
  }
}

/** Whether a script URL or import specifier names GSAP: `gsap`, `gsap/all`, `…/gsap.min.js`, `gsap@3`. */
export function isGsap(specifier: string): boolean {
  const path = specifier.trim().replace(/[?#].*$/s, "");
  return path.split("/").some((segment) => /^gsap(@[^/]*)?(\.min)?(\.m?js)?$/i.test(segment));
}

export function gsapLoaded(file: string, line: number, specifier: string): Finding {
  return finding("gsap_loaded_by_module", {
    file,
    line,
    message: `the module loads GSAP itself (${specifier.trim()}); a second copy breaks the runtime's timeline control`,
    fix: "remove it and use the runtime's GSAP from build(ctx): ctx.gsap and the paused timeline ctx.tl",
  });
}
