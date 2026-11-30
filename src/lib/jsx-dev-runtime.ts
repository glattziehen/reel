// The JSX factory a project is compiled against in development mode. The
// compiler passes each element's source position; host elements, and reel's
// own components, get it as `data-reel-src="src/scenes/intro.tsx:9"` so the
// probe, findings and the viewer can name the line that drew an element.
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import type { ElementType, Key, ReactElement } from "react";
import { elementSources, SOURCE } from "./timeline.ts";

export { Fragment };
export type { JSX } from "react/jsx-runtime";

type Source = { fileName?: string; lineNumber?: number };

/** Prefix cut from every file name: the project root with a trailing `/`; set by the page runtime. */
let root = "";
const names = new Map<string, string>();

export function setSourceRoot(path: string): void {
  root = path;
  names.clear();
}

export function jsxDEV(
  type: ElementType,
  props: Record<string, unknown>,
  key: Key | undefined,
  isStaticChildren: boolean,
  source?: Source,
): ReactElement {
  const factory = isStaticChildren ? jsxs : jsx;
  if (source?.fileName === undefined) return factory(type, props, key);
  let name = names.get(source.fileName);
  if (name === undefined) {
    name = source.fileName.startsWith(root) ? source.fileName.slice(root.length) : source.fileName;
    names.set(source.fileName, name);
  }
  const line = `${name}:${source.lineNumber}`;
  if (typeof type === "string" || (type as { [SOURCE]?: boolean })[SOURCE] === true) {
    return factory(type, { ...props, "data-reel-src": line }, key);
  }
  // The author's own components keep their props as written; the line is
  // kept beside the element, for a finding about the element itself.
  const element = factory(type, props, key);
  elementSources.set(element, line);
  return element;
}
