import { readFile } from "node:fs/promises";
import { posix } from "node:path";
import { parse, type CssNode } from "css-tree";
import type { ModuleRef } from "../../project/config.ts";
import { locateInside, rootAt, type Root } from "../../project/paths.ts";
import { readTree, type ModuleNode } from "../../project/tree.ts";
import { firstFrameAtOrAfter, framesOf } from "../../runtime/frames.ts";
import { modulePath } from "../../runtime/protocol.ts";
import { finding, type Finding } from "../findings.ts";
import { readMarkup, type Markup } from "./markup.ts";
import { checkRef, classify, type Ref } from "./refs.ts";
import { lintScript } from "./script.ts";
import {
  collectVars,
  declaredFonts,
  lintSheet,
  parseSheet,
  sheetImports,
  sheetRefs,
  type Sheet,
} from "./style.ts";

/** One module's sources, read and parsed. */
type ModuleSources = {
  node: ModuleNode;
  markup: Markup;
  /** Its `<style>`s, `style` attributes, linked stylesheets and their imports. */
  sheets: Sheet[];
  /** Families its own sheets declare with `@font-face`. */
  fonts: string[];
};

const prefix = (path: string): string => (path === "" ? "" : `${path}/`);
const isVendor = (path: string): boolean => path === "vendor" || path.startsWith("vendor/");

/**
 * `reel lint`: the static rules over module `ref` and every module it mounts,
 * their stylesheets and the scripts they import, and the project's shared
 * stylesheets. Reads files only; no browser. Files under `vendor/` are not
 * linted. Findings are ordered by file, then line.
 */
export async function lintModule(ref: ModuleRef): Promise<Finding[]> {
  const project = await rootAt(ref.projectRoot);
  const { root, findings } = await readTree(ref.projectRoot, ref.module);
  if (root === undefined) return findings;
  const files = new Files(project);
  const modules = new Map<string, ModuleNode>();
  const collect = (node: ModuleNode) => {
    if (modules.has(node.path)) return;
    modules.set(node.path, node);
    node.children.forEach(collect);
  };
  collect(root);

  const sharedRefs = ref.config.shared.map((path) => ({
    url: `/${path}`,
    base: "",
    file: "reel.json",
    line: 1,
    what: "shared stylesheet",
  }));
  const shared = await files.sheets(sharedRefs);
  const sources = await Promise.all(
    [...modules.values()]
      .filter((node) => !isVendor(node.path))
      .map(async (node): Promise<ModuleSources> => {
        const file = `${prefix(node.path)}scene.html`;
        const markup = readMarkup((await files.text(file)) ?? "", file, node.path);
        const sheets = [
          ...markup.css.map((css) => parseSheet(css, file, node.path)),
          ...(await files.sheets(markup.refs.filter((one) => one.stylesheet))),
        ];
        return { node, markup, sheets, fonts: sheets.flatMap(declaredFonts) };
      }),
  );

  const vars = new Map<string, string[]>();
  for (const sheet of [...shared, ...sources.flatMap((one) => one.sheets)])
    collectVars(sheet, vars);
  const sharedFonts = new Set(shared.flatMap(declaredFonts));
  for (const sheet of shared) findings.push(...lintSheet(sheet, { fonts: sharedFonts, vars }));

  const byPath = new Map(sources.map((one) => [one.node.path, one]));
  // A module run alone mounts only itself and its children, so only their fonts load with it.
  const subtreeFonts = (node: ModuleNode): string[] => [
    ...(byPath.get(node.path)?.fonts ?? []),
    ...node.children.flatMap(subtreeFonts),
  ];
  const refs: Ref[] = [...sharedRefs, ...shared.flatMap(sheetRefs)];
  const durations = new Map<string, number>();
  const linted = new Set<string>();
  for (const { node, markup, sheets } of sources) {
    findings.push(...markup.findings);
    refs.push(...markup.refs, ...sheets.flatMap(sheetRefs));
    const fonts = new Set([...sharedFonts, ...subtreeFonts(node)]);
    for (const sheet of sheets) {
      if (linted.has(sheet.file) && sheet.file.endsWith(".css")) continue;
      linted.add(sheet.file);
      findings.push(...lintSheet(sheet, { fonts, vars }));
    }
    const facts = {
      selectsMedia: (selector: string) => selectsMedia(selector, markup.mediaIds),
      isMediaId: (id: string) => markup.mediaIds.has(id),
    };
    // scene.js, then every project script it imports, each once.
    const queue: { file: string; scene: boolean }[] = [
      { file: `${prefix(node.path)}scene.js`, scene: true },
    ];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (linted.has(next.file) || isVendor(next.file)) continue;
      linted.add(next.file);
      const source = await files.text(next.file);
      if (source === undefined) continue;
      const result = lintScript(source, {
        ...facts,
        file: next.file,
        dir: posix.dirname(next.file) === "." ? "" : posix.dirname(next.file),
        ...(next.scene ? { scene: { hasChildren: node.markup.scenes.length > 0 } } : {}),
      });
      if (next.scene && result.duration !== undefined) durations.set(node.path, result.duration);
      findings.push(...result.findings);
      refs.push(...result.imports, ...result.external);
      for (const one of result.imports) {
        const target = classify(one.url, one.base);
        if (typeof target === "object" && /\.m?js$/.test(target.path)) {
          queue.push({ file: target.path.slice(1), scene: false });
        }
      }
    }
  }
  findings.push(...overlaps(sources, durations, ref.config.fps));
  const checked = await Promise.all(dedupe(refs).map((one) => checkRef(project, one)));
  findings.push(...checked.filter((one) => one !== undefined));
  return findings
    .map((one, index) => ({ one, index }))
    .sort(
      (a, b) =>
        (a.one.file ?? "").localeCompare(b.one.file ?? "") ||
        (a.one.line ?? 0) - (b.one.line ?? 0) ||
        a.index - b.index,
    )
    .map(({ one }) => one);
}

/** Project files, each read once. */
class Files {
  private readonly cache = new Map<string, Promise<string | undefined>>();

  constructor(private readonly project: Root) {}

  /** The text of a project-relative file; `undefined` when it is missing or outside the project. */
  text(path: string): Promise<string | undefined> {
    let text = this.cache.get(path);
    if (text === undefined) {
      text = locateInside(this.project, path).then((located) =>
        typeof located === "string" ? undefined : readFile(located.real, "utf8"),
      );
      this.cache.set(path, text);
    }
    return text;
  }

  /** The stylesheets `refs` point at, and those they `@import`, outside `vendor/`. */
  async sheets(refs: Ref[], seen = new Set<string>()): Promise<Sheet[]> {
    const found = await Promise.all(
      refs.map(async (one): Promise<Sheet[]> => {
        const target = classify(one.url, one.base);
        if (typeof target !== "object") return [];
        const file = target.path.slice(1);
        if (seen.has(file) || isVendor(file)) return [];
        seen.add(file);
        const text = await this.text(file);
        if (text === undefined) return [];
        const base = posix.dirname(file) === "." ? "" : posix.dirname(file);
        const sheet = parseSheet({ text, line: 1, column: 1, attribute: false }, file, base);
        return [sheet, ...(await this.sheets(sheetImports(sheet), seen))];
      }),
    );
    return found.flat();
  }
}

/**
 * `module_markup_invalid` for an `overlap` longer than the scene before it,
 * where that scene's `duration` is a literal; the runtime checks the rest.
 */
function overlaps(
  sources: ModuleSources[],
  durations: Map<string, number>,
  fps: number,
): Finding[] {
  const findings: Finding[] = [];
  for (const { node } of sources) {
    const previous = new Map<number, string>();
    for (const scene of node.markup.scenes) {
      const path = scene.src === null ? undefined : modulePath(node.path, scene.src);
      if (path === undefined || scene.sequence === null) continue;
      const before = previous.get(scene.sequence);
      previous.set(scene.sequence, path);
      const overlap = Number(scene.overlap);
      const duration = before === undefined ? undefined : durations.get(before);
      if (scene.overlap === null || scene.start !== null || duration === undefined) continue;
      if (!(overlap >= 0) || firstFrameAtOrAfter(overlap, fps) <= framesOf(duration, fps)) continue;
      findings.push(
        finding("module_markup_invalid", {
          file: `${prefix(node.path)}scene.html`,
          line: scene.line,
          message: `<reel-scene src="${scene.src}"> overlaps ${scene.overlap} s, longer than the ${duration} s scene before it`,
          fix: `set overlap to at most ${duration}`,
        }),
      );
    }
  }
  return findings;
}

/** Whether a selector list selects `<video>` or `<audio>`, by tag or by a media element's id. */
function selectsMedia(selector: string, mediaIds: Set<string>): boolean {
  let list: CssNode;
  try {
    list = parse(selector, { context: "selectorList" });
  } catch {
    return false;
  }
  if (list.type !== "SelectorList") return false;
  return list.children.some((one) => {
    if (one.type !== "Selector") return false;
    const parts = one.children.toArray();
    const last = parts.slice(parts.findLastIndex((part) => part.type === "Combinator") + 1);
    return last.some(
      (part) =>
        (part.type === "TypeSelector" && /^(video|audio)$/i.test(part.name)) ||
        (part.type === "IdSelector" && mediaIds.has(part.name)),
    );
  });
}

function dedupe(refs: Ref[]): Ref[] {
  const seen = new Set<string>();
  return refs.filter((one) => {
    const key = `${one.file}:${one.line}:${one.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
