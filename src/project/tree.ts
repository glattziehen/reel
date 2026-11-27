import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Finding } from "../checks/findings.ts";
import { modulePath } from "../runtime/protocol.ts";

/** A `<reel-scene>` element in a module's `scene.html`. */
export type SceneTag = {
  /** The `src` attribute as written, entities decoded. */
  src: string;
  /** The child's project-relative directory; `undefined` when `src` names none inside the project. */
  path: string | undefined;
  /** `start` and `overlap` as written; validated by `readTree`. */
  start?: string;
  overlap?: string;
  /** Index into `ModuleMarkup.sequences`; `undefined` outside any sequence. */
  sequence: number | undefined;
  line: number;
  /** Offsets of the element in the file: `<reel-scene` up to the end of `</reel-scene>`. */
  from: number;
  to: number;
  /** False when another `<reel-scene>` starts before this one's end tag. */
  closed: boolean;
};

/** A `<reel-sequence>` element. */
export type SequenceTag = {
  line: number;
  /** Offsets of its start tag. */
  from: number;
  to: number;
  /** Offset of `</reel-sequence>`; `undefined` when it is never closed. */
  close: number | undefined;
};

export type ModuleMarkup = { sequences: SequenceTag[]; scenes: SceneTag[] };

/** A module and the modules it mounts, as read from markup without a browser. */
export type ModuleNode = {
  /** Project-relative directory; `""` for the project root. */
  path: string;
  markup: ModuleMarkup;
  /** Children that exist, in document order. */
  children: ModuleNode[];
};

/** Elements whose content is text, not markup, or is never mounted (`<template>`). */
const OPAQUE = new Set([
  "script",
  "style",
  "template",
  "textarea",
  "title",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
]);

/**
 * Finds the `<reel-sequence>` and `<reel-scene>` elements in `scene.html` of
 * module `path`. A small scanner, not a full HTML parser: it knows comments,
 * attributes and elements whose content is not markup, which is all the
 * module tree depends on.
 */
export function parseMarkup(html: string, path: string): ModuleMarkup {
  const lines = lineStarts(html);
  const sequences: SequenceTag[] = [];
  const scenes: SceneTag[] = [];
  const openSequences: number[] = [];
  const openScenes: SceneTag[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    const end = /^<\/([a-zA-Z][^\s/>]*)[^>]*>?/.exec(html.slice(lt));
    if (end !== null) {
      const name = end[1]!.toLowerCase();
      if (name === "reel-scene") {
        const scene = openScenes.pop();
        if (scene !== undefined) scene.to = lt + end[0].length;
      } else if (name === "reel-sequence") {
        const index = openSequences.pop();
        if (index !== undefined) sequences[index]!.close = lt;
      }
      i = lt + end[0].length;
      continue;
    }
    const tag = startTag(html, lt);
    if (tag === undefined) {
      i = lt + 1;
      continue;
    }
    i = tag.end;
    if (tag.name === "reel-sequence") {
      openSequences.push(sequences.length);
      sequences.push({ line: lineOf(lines, lt), from: lt, to: tag.end, close: undefined });
    } else if (tag.name === "reel-scene") {
      for (const open of openScenes) open.closed = false;
      const src = tag.attributes.get("src") ?? "";
      const start = tag.attributes.get("start");
      const overlap = tag.attributes.get("overlap");
      const scene: SceneTag = {
        src,
        path: modulePath(path, src),
        ...(start === undefined ? {} : { start }),
        ...(overlap === undefined ? {} : { overlap }),
        sequence: openSequences.at(-1),
        line: lineOf(lines, lt),
        from: lt,
        to: tag.end,
        closed: true,
      };
      scenes.push(scene);
      openScenes.push(scene);
    } else if (OPAQUE.has(tag.name)) {
      const close = html.toLowerCase().indexOf(`</${tag.name}`, tag.end);
      i = close === -1 ? html.length : close;
    }
  }
  return { sequences, scenes };
}

type StartTag = { name: string; attributes: Map<string, string>; end: number };

/** Parses the start tag at `at`; `undefined` when `<` does not open one. */
function startTag(html: string, at: number): StartTag | undefined {
  const name = /^<([a-zA-Z][^\s/>]*)/.exec(html.slice(at, at + 256));
  if (name === null) return undefined;
  const attributes = new Map<string, string>();
  let i = at + name[0].length;
  for (;;) {
    while (i < html.length && /[\s/]/.test(html[i]!)) i++;
    if (i >= html.length) return { name: name[1]!.toLowerCase(), attributes, end: i };
    if (html[i] === ">") return { name: name[1]!.toLowerCase(), attributes, end: i + 1 };
    const attribute = /^[^\s/>][^\s/>=]*/.exec(html.slice(i))![0];
    i += attribute.length;
    while (i < html.length && /\s/.test(html[i]!)) i++;
    let value = "";
    if (html[i] === "=") {
      i++;
      while (i < html.length && /\s/.test(html[i]!)) i++;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        const end = close === -1 ? html.length : close;
        value = html.slice(i + 1, end);
        i = end + 1;
      } else {
        const raw = /^[^\s>]*/.exec(html.slice(i))![0];
        value = raw;
        i += raw.length;
      }
    }
    const key = attribute.toLowerCase();
    if (!attributes.has(key)) attributes.set(key, decodeEntities(value));
  }
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Decodes the character references an attribute value is likely to hold. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, ref: string) => {
    if (ref.startsWith("#x") || ref.startsWith("#X"))
      return String.fromCodePoint(Number.parseInt(ref.slice(2), 16));
    if (ref.startsWith("#")) return String.fromCodePoint(Number.parseInt(ref.slice(1), 10));
    return NAMED[ref.toLowerCase()] ?? match;
  });
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return starts;
}

/** 1-based line of offset `at`. */
function lineOf(starts: number[], at: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid]! <= at) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

const isSeconds = (value: string): boolean =>
  value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;

const prefix = (path: string): string => (path === "" ? "" : `${path}/`);

/**
 * Reads the module tree below module `path` of the project at `projectRoot`.
 * Reports missing modules, cycles and invalid `<reel-scene>` markup as
 * findings in document order, each located at the `<reel-scene>` that causes
 * it. `root` is `undefined` when module `path` itself has no `scene.html`.
 */
export async function readTree(
  projectRoot: string,
  path = "",
): Promise<{ root: ModuleNode | undefined; findings: Finding[] }> {
  const own = `${prefix(path)}scene.html`;
  if (!existsSync(join(projectRoot, own))) {
    return {
      root: undefined,
      findings: [missingFile(own, undefined, `module ${label(path)} has no scene.html`, path)],
    };
  }
  const { node, findings } = await readNode(projectRoot, path, []);
  return { root: node, findings };
}

type Read = { node: ModuleNode; findings: Finding[] };

/** Reads one module and, in parallel, its children. */
async function readNode(projectRoot: string, path: string, ancestors: string[]): Promise<Read> {
  const file = `${prefix(path)}scene.html`;
  const markup = parseMarkup(await readFile(join(projectRoot, file), "utf8"), path);
  const findings: Finding[] = [];
  if (!existsSync(join(projectRoot, prefix(path), "scene.js"))) {
    findings.push(
      missingFile(
        `${prefix(path)}scene.js`,
        undefined,
        `module ${label(path)} has no scene.js`,
        path,
      ),
    );
  }
  const chain = [...ancestors, path];
  // Per scene: its own findings, then its subtree's, so the result is in document order.
  const reads = markup.scenes.map(
    async (scene, index): Promise<{ own: Finding[]; child?: Read }> => {
      const own: Finding[] = [];
      const tag = `<reel-scene src="${scene.src}">`;
      const invalid = (message: string, fix: string) =>
        own.push({
          code: "module_markup_invalid",
          severity: "error",
          file,
          line: scene.line,
          message,
          fix,
        });
      if (!scene.closed) {
        invalid(
          `${tag} is not closed before the next <reel-scene>`,
          "close every <reel-scene> with </reel-scene>: HTML has no self-closing custom elements",
        );
      }
      for (const name of ["start", "overlap"] as const) {
        const value = scene[name];
        if (value !== undefined && !isSeconds(value)) {
          invalid(
            `${tag} has ${name}="${value}", which is not a number of seconds >= 0`,
            `set ${name} to a number of seconds, e.g. ${name}="0.5"`,
          );
        }
      }
      const first = !markup.scenes
        .slice(0, index)
        .some((other) => other.sequence !== undefined && other.sequence === scene.sequence);
      if (scene.overlap !== undefined && scene.start === undefined && first) {
        invalid(
          `${tag} has an overlap but no scene before it`,
          "remove overlap from the first scene of a sequence",
        );
      }
      if (scene.path === undefined) {
        invalid(
          `${tag} does not name a module directory inside the project`,
          "set src to the child module's directory, relative to this module",
        );
        return { own };
      }
      if (chain.includes(scene.path)) {
        own.push({
          code: "module_cycle",
          severity: "error",
          file,
          line: scene.line,
          message: `modules mount each other: ${[...chain, scene.path].map(label).join(" → ")}`,
          fix: `remove the ${tag} that closes the cycle`,
        });
        return { own };
      }
      if (!existsSync(join(projectRoot, scene.path, "scene.html"))) {
        own.push(
          missingFile(file, scene.line, `module ${scene.path} has no scene.html`, scene.path),
        );
        return { own };
      }
      return { own, child: await readNode(projectRoot, scene.path, chain) };
    },
  );
  const results = await Promise.all(reads);
  return {
    node: {
      path,
      markup,
      children: results.flatMap((result) => (result.child ? [result.child.node] : [])),
    },
    findings: [
      ...findings,
      ...results.flatMap((result) => [...result.own, ...(result.child?.findings ?? [])]),
    ],
  };
}

function missingFile(
  file: string,
  line: number | undefined,
  message: string,
  path: string,
): Finding {
  return {
    code: "missing_file",
    severity: "error",
    file,
    ...(line === undefined ? {} : { line }),
    message,
    fix: `create ${prefix(path)}scene.html and ${prefix(path)}scene.js, or fix the <reel-scene src>`,
  };
}

/** A module's name in messages. */
function label(path: string): string {
  return path === "" ? "(root)" : path;
}
