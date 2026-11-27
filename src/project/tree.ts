import { readFile } from "node:fs/promises";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import type { Finding } from "../checks/findings.ts";
import { checkScenes, isProblem, moduleLabel, type SceneRef } from "../runtime/scenes.ts";
import { locateFile, locateInside, rootAt, type Root } from "./paths.ts";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

/** A `<reel-scene>` element in a module's `scene.html`, as the runtime would read it. */
export type SceneTag = SceneRef & {
  line: number;
  /** Offsets in the file: the element's first character, and the end of its end tag (or of its content when it has none). */
  from: number;
  to: number;
  /** False when the source has no `</reel-scene>` for it. */
  closed: boolean;
};

/** A `<reel-sequence>` element. */
export type SequenceTag = {
  line: number;
  /** Offsets of its start tag. */
  from: number;
  to: number;
  /** Offset of `</reel-sequence>`; `undefined` when the source has none. */
  close: number | undefined;
};

export type ModuleMarkup = { sequences: SequenceTag[]; scenes: SceneTag[] };

/** A module and the modules it mounts, as read from markup without a browser. */
export type ModuleNode = {
  /** Project-relative directory; `""` for the project root. */
  path: string;
  markup: ModuleMarkup;
  /** Children that exist and are valid, in document order. */
  children: ModuleNode[];
};

const HTML = "http://www.w3.org/1999/xhtml";

/** Where a node sits: its sequence and the ancestors the scene rules care about. */
type Context = { sequence: number | null; inScene: boolean; foreign: boolean; inSelect: boolean };

/**
 * Finds the `<reel-sequence>` and `<reel-scene>` elements in `scene.html`.
 * parse5 implements the HTML standard's parser, as Chromium does, and parses
 * as a fragment in a `<template>`, as `mountModule` does; `<template>`
 * contents are skipped, as `querySelectorAll` skips them.
 */
export function parseMarkup(html: string): ModuleMarkup {
  const sequences: SequenceTag[] = [];
  const scenes: SceneTag[] = [];
  // `shift` places nodes of a re-parsed `<select>` body in the whole file.
  const visit = (node: Node, context: Context, shift: { offset: number; line: number }) => {
    if (!("tagName" in node)) return;
    const element = node as Element;
    const location = element.sourceCodeLocation;
    context = { ...context, foreign: context.foreign || element.namespaceURI !== HTML };
    if (element.tagName === "reel-sequence" && location && !context.inSelect) {
      context = { ...context, sequence: sequences.length };
      sequences.push({
        line: location.startLine,
        from: location.startOffset,
        to: location.startTag?.endOffset ?? location.startOffset,
        close: location.endTag?.startOffset,
      });
    } else if (element.tagName === "reel-scene" && location) {
      const attribute = (name: string) =>
        element.attrs.find((candidate) => candidate.name === name)?.value ?? null;
      scenes.push({
        src: attribute("src"),
        start: attribute("start"),
        overlap: attribute("overlap"),
        sequence: context.sequence,
        nested: context.inScene,
        foreign: context.foreign,
        inSelect: context.inSelect,
        line: shift.line + location.startLine - 1,
        from: shift.offset + location.startOffset,
        to: shift.offset + location.endOffset,
        closed: location.endTag !== undefined,
      });
      context = { ...context, inScene: true };
    } else if (element.tagName === "select" && location?.startTag) {
      // parse5 drops other elements inside <select>; Chromium keeps them.
      // Parsing the select's body on its own finds the scenes Chromium sees.
      const from = shift.offset + location.startTag.endOffset;
      const to = shift.offset + (location.endTag?.startOffset ?? location.endOffset);
      const inner = { offset: from, line: shift.line + location.startTag.endLine - 1 };
      for (const child of parse(html.slice(from, to)).childNodes) {
        visit(child, { ...context, inSelect: true }, inner);
      }
    }
    for (const child of element.childNodes) visit(child, context, shift);
  };
  const context = { sequence: null, inScene: false, foreign: false, inSelect: false };
  for (const node of parse(html).childNodes) visit(node, context, { offset: 0, line: 1 });
  return { sequences, scenes };
}

// A <template>'s document has no browsing context, so Chromium parses its
// markup with scripting disabled: <noscript> content is markup, not text.
const parse = (html: string) =>
  parseFragment(html, { sourceCodeLocationInfo: true, scriptingEnabled: false });

/**
 * The text of every `<style>` in `scene.html`, in document order, as
 * `querySelectorAll("style")` on the parsed markup finds them: SVG `<style>`
 * included, `<template>` contents skipped.
 */
export function inlineStyles(html: string): string[] {
  const styles: string[] = [];
  const text = (node: Node): string =>
    "value" in node
      ? (node as DefaultTreeAdapterTypes.TextNode).value
      : "childNodes" in node
        ? (node as Element).childNodes.map(text).join("")
        : "";
  const visit = (node: Node) => {
    if (!("tagName" in node)) return;
    const element = node as Element;
    if (element.tagName === "style") styles.push(text(element));
    for (const child of element.childNodes) visit(child);
  };
  for (const node of parseFragment(html, { scriptingEnabled: false }).childNodes) visit(node);
  return styles;
}

const prefix = (path: string): string => (path === "" ? "" : `${path}/`);

/**
 * Reads the module tree below module `path` of the project at `projectRoot`.
 * Applies the runtime's `<reel-scene>` rules (`checkScenes`) and reports
 * missing modules, modules outside the project, cycles and invalid markup as
 * findings in document order, each at the `<reel-scene>` line that causes it.
 * It cannot check durations. `root` is `undefined` when module `path` itself
 * has no `scene.html`.
 */
export async function readTree(
  projectRoot: string,
  path = "",
): Promise<{ root: ModuleNode | undefined; findings: Finding[] }> {
  const project = await rootAt(projectRoot);
  const own = `${prefix(path)}scene.html`;
  const problem = await moduleProblem(project, path, own, undefined);
  if (problem !== undefined) return { root: undefined, findings: [problem] };
  const { node, findings } = await readNode(project, path, []);
  return { root: node, findings };
}

type Read = { node: ModuleNode; findings: Finding[] };

/** A finding when module `path` has no `scene.html` inside the project; reported in `file`. */
async function moduleProblem(
  project: Root,
  path: string,
  file: string,
  line: number | undefined,
): Promise<Finding | undefined> {
  const located = await locateFile(project, `${prefix(path)}scene.html`);
  const at = { file, ...(line === undefined ? {} : { line }) };
  if (located === "outside") {
    return {
      code: "module_markup_invalid",
      severity: "error",
      ...at,
      message: `module ${moduleLabel(path)} lies outside the project through a symlink`,
      fix: "move the module into the project, or point <reel-scene src> at one inside it",
    };
  }
  if (located === "missing") {
    return missingFile(at, `module ${moduleLabel(path)} has no scene.html`, path);
  }
  return undefined;
}

/** Reads one module and, in parallel, its children. */
async function readNode(project: Root, path: string, ancestors: string[]): Promise<Read> {
  const file = `${prefix(path)}scene.html`;
  const located = await locateInside(project, file);
  const markup = parseMarkup(
    typeof located === "string" ? "" : await readFile(located.real, "utf8"),
  );
  const findings: Finding[] = [];
  const script = await locateFile(project, `${prefix(path)}scene.js`);
  if (script === "missing") {
    findings.push(
      missingFile(
        { file: `${prefix(path)}scene.js` },
        `module ${moduleLabel(path)} has no scene.js`,
        path,
      ),
    );
  } else if (script === "outside") {
    // The server answers 403 for it, so the module cannot load.
    findings.push({
      code: "module_markup_invalid",
      severity: "error",
      file: `${prefix(path)}scene.js`,
      message: `module ${moduleLabel(path)}'s scene.js lies outside the project through a symlink`,
      fix: "replace the symlink with the file, or move its target into the project",
    });
  }
  const checked = checkScenes(path, ancestors, markup.scenes);
  // Per scene: its own finding, then its subtree's, so the result is in document order.
  const reads = markup.scenes.map(async (scene, i): Promise<Finding[] | Read> => {
    const result = checked[i]!;
    if (isProblem(result)) return [{ ...result, severity: "error", file, line: scene.line }];
    const problem = await moduleProblem(project, result.path, file, scene.line);
    if (problem !== undefined) return [problem];
    return readNode(project, result.path, [...ancestors, path]);
  });
  const results = await Promise.all(reads);
  return {
    node: {
      path,
      markup,
      children: results.flatMap((result) => ("node" in result ? [result.node] : [])),
    },
    findings: [
      ...findings,
      ...results.flatMap((result) => ("node" in result ? result.findings : result)),
    ],
  };
}

function missingFile(at: { file: string; line?: number }, message: string, path: string): Finding {
  return {
    code: "missing_file",
    severity: "error",
    ...at,
    message,
    fix: `create ${prefix(path)}scene.html and ${prefix(path)}scene.js, or fix the <reel-scene src>`,
  };
}
