// Which clips an edit touches. A clip shows the file its `<Clip>` is written
// in and every file the names in that element reach through imports
// (`src/diff/content.ts`); stylesheets, the package manifest and files no
// source names touch every clip. Where the source cannot tell, the clip
// counts as edited: a false `unexpected_change` sends an agent to fix code
// that is fine.
import { existsSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, posix, relative } from "node:path";
import { parseScript, lintScript, type ParsedScript } from "../checks/lint/script.ts";
import { parseSheet, sheetRefs } from "../checks/lint/style.ts";
import { isVideoFile } from "../project/config.ts";
import type { ClipInfo } from "../runtime/index.ts";
import { clipRefs, outsideRefs, type ClipRefs } from "./content.ts";

export type Side = "work" | "base";

export type Edits = {
  /** Project files that differ from the base, project-relative. */
  changed: string[];
  /** Changed files that touch every clip. */
  everywhere: string[];
  /**
   * For each edited clip of one side's tree, by `ClipInfo.id`, the changed
   * files it shows, its ancestors' included: what is in an enclosing clip
   * (a wrapper's style, a context's value) reaches the clips inside.
   */
  byClip(side: Side, clips: ClipInfo[]): Map<string, string[]>;
  /**
   * The changed files the working tree's video shows outside `clips` (the
   * ones written in its file): what draws over every clip. Every changed
   * file when its source cannot tell.
   */
  outside(clips: ClipInfo[]): string[];
};

const SOURCE_DIR = "src";
const SCRIPT = /\.(m|c)?(t|j)sx?$/;
const STYLE = /\.css$/;
/** Extensions Vite tries for an import written without one, in its order (`resolve.extensions`). */
const EXTENSIONS = [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx", ".json"];
/** Files that change how every module is compiled or resolved. */
const MANIFEST =
  /^(package\.json|package-lock\.json|npm-shrinkwrap\.json|tsconfig(\.[^/]*)?\.json)$/;

type Tree = { scripts: Map<string, ParsedScript> };

/**
 * Reads the sources of the working tree and, when there is one, the base
 * tree, and maps `changed` onto them. References are followed in both trees,
 * so a deleted file the base used is reached as before.
 */
export async function editsOf(
  roots: { work: string; base?: string },
  changed: string[],
  video: string,
): Promise<Edits> {
  const trees: Partial<Record<Side, Tree>> = {};
  const edges = new Map<string, Set<string>>();
  const sheets = new Set<string>();
  const exists = (path: string) =>
    [roots.work, roots.base].some((root) => root !== undefined && isFile(join(root, path)));
  const link = (from: string, to: string | undefined) => {
    if (to === undefined) return;
    const out = edges.get(from) ?? new Set();
    out.add(to);
    edges.set(from, out);
  };
  for (const side of ["work", "base"] as const) {
    const root = roots[side];
    if (root === undefined) continue;
    const scripts = new Map<string, ParsedScript>();
    for (const file of await sourceFiles(root)) {
      const text = await readFile(join(root, file), "utf8");
      if (STYLE.test(file)) {
        sheets.add(file);
        for (const ref of sheetRefs(parseSheet(text, file))) link(file, target(file, ref, exists));
      } else {
        const parsed = parseScript(file, text);
        scripts.set(file, parsed);
        for (const ref of lintScript(parsed, file).refs) link(file, target(file, ref, exists));
      }
    }
    trees[side] = { scripts };
  }

  const reach = (start: Iterable<string>) => {
    const seen = new Set<string>();
    const queue = [...start];
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      queue.push(...(edges.get(file) ?? []));
    }
    return seen;
  };
  // CSS is global in the page: a rule in any stylesheet can match any clip.
  const styled = reach(sheets);
  // Another video's file, unless this one imports it, never shows here,
  // whichever tree has it: a sibling deleted since the base edits nothing.
  const fromVideo = reach([video]);
  const relevant = changed.filter(
    (file) => !isVideoFile(file) || file === video || fromVideo.has(file),
  );
  const named = new Set([video, ...[...edges.values()].flatMap((out) => [...out])]);
  const everywhere = relevant.filter(
    (file) =>
      MANIFEST.test(file) ||
      STYLE.test(file) ||
      styled.has(file) ||
      // A file no source names may be reached by a path built at run time.
      ((file.startsWith(`${SOURCE_DIR}/`) || file.startsWith("public/")) &&
        !file.endsWith(".d.ts") &&
        !named.has(file)),
  );

  return {
    changed: relevant,
    everywhere,
    byClip(side, clips) {
      const tree = trees[side];
      const edited = new Map<string, string[]>();
      for (const clip of clips) {
        const inherited = clip.parentId === null ? [] : (edited.get(clip.parentId) ?? []);
        const own =
          tree === undefined ? relevant : shows(tree, clip, video, exists, reach, relevant);
        const files = [...new Set([...inherited, ...everywhere, ...own])].sort();
        if (files.length > 0) edited.set(clip.id, files);
      }
      return edited;
    },
    outside(clips) {
      const parsed = trees.work?.scripts.get(video);
      const lines = clips.flatMap((clip) => {
        const match = clip.source === undefined ? null : /^(.*):(\d+)$/.exec(clip.source);
        return match?.[1] === video ? [Number(match[2])] : [];
      });
      const refs = parsed === undefined ? undefined : outsideRefs(parsed, lines);
      if (refs === undefined) return relevant;
      const files = reach(namedBy(video, refs, exists));
      files.add(video);
      return relevant.filter((one) => files.has(one));
    },
  };
}

/** The changed files `clip` shows; every changed file when its source cannot tell. */
function shows(
  tree: Tree,
  clip: ClipInfo,
  video: string,
  exists: (path: string) => boolean,
  reach: (start: Iterable<string>) => Set<string>,
  changed: string[],
): string[] {
  const match = clip.source === undefined ? null : /^(.*):(\d+)$/.exec(clip.source);
  const parsed = match === null ? undefined : tree.scripts.get(match[1]!);
  const refs = parsed === undefined ? undefined : clipRefs(parsed, Number(match![2]));
  // A top-level clip rendered by a component may be wrapped by its caller
  // (a context provider in the video's file), which no clip's source shows.
  if (refs === undefined || (clip.parentId === null && !(match![1] === video && refs.root))) {
    return changed;
  }
  const file = match![1]!;
  // The clip's own file, but not all it imports: only what the clip names.
  const files = reach(namedBy(file, refs, exists));
  files.add(file);
  return changed.filter((one) => files.has(one));
}

/** The project files `refs`, read in `file`, name. */
function namedBy(file: string, refs: ClipRefs, exists: (path: string) => boolean): string[] {
  return [
    ...refs.imports.map((url) => target(file, { url, from: "file" }, exists)),
    // A string may be a URL the page loads, or a path the bundler resolves.
    ...refs.strings.flatMap((url) => [
      target(file, { url, from: "page" }, exists),
      target(file, { url, from: "file" }, exists),
    ]),
  ].filter((one) => one !== undefined);
}

/**
 * The project file a URL written in `file` names, as the bundler or the page
 * resolves it; `undefined` for a package, a URL off the project or nothing.
 */
function target(
  file: string,
  ref: { url: string; from: "file" | "page" },
  exists: (path: string) => boolean,
): string | undefined {
  const url = ref.url.trim();
  if (url === "" || url.startsWith("#") || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) {
    return undefined;
  }
  let path = url.replace(/[?#].*$/s, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // An invalid escape stays as written.
  }
  let candidates: string[];
  if (ref.from === "page" || path.startsWith("/")) {
    const rooted = posix.normalize(posix.join("/", path)).slice(1);
    candidates = [`public/${rooted}`, rooted];
  } else if (/^\.{1,2}\//.test(path)) {
    const joined = posix.normalize(posix.join(posix.dirname(file), path));
    candidates = [
      joined,
      ...EXTENSIONS.map((ext) => joined + ext),
      ...EXTENSIONS.map((ext) => `${joined}/index${ext}`),
    ];
  } else {
    return undefined;
  }
  return candidates.find((one) => !one.startsWith("../") && exists(one));
}

/** Project-relative paths of the scripts and stylesheets under `src/`, with `/` separators. */
async function sourceFiles(root: string): Promise<string[]> {
  const dir = join(root, SOURCE_DIR);
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && (SCRIPT.test(entry.name) || STYLE.test(entry.name)))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split("\\").join("/"))
    .filter((file) => !file.split("/").includes("node_modules") && !file.endsWith(".d.ts"))
    .sort();
}

/** Whether `path` is a file; false for a string that cannot be a path (a long caption). */
function isFile(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return false;
  }
}
