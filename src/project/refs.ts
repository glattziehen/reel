// Which project files a file references, read as lint reads them: markup with
// parse5, CSS with css-tree, JavaScript with oxc. `reel diff` and `reel watch`
// both map changed files to modules through this; each applies its own policy
// to a file nothing references.
import { readFile } from "node:fs/promises";
import { extname, posix } from "node:path";
import { parseSync } from "oxc-parser";
import { readMarkup } from "../checks/lint/markup.ts";
import { parseSheet, sheetRefs } from "../checks/lint/style.ts";

/** Reads project files, each once, and the references between them. */
export class ProjectRefs {
  private readonly found = new Map<string, Promise<string[]>>();

  constructor(private readonly projectRoot: string) {}

  /**
   * `files` and every project file they reach, transitively. A missing file
   * is in the result with no references, so creating it counts as a change.
   */
  async closure(files: string[]): Promise<Set<string>> {
    const seen = new Set<string>();
    const walk = async (file: string): Promise<void> => {
      if (seen.has(file)) return;
      seen.add(file);
      await Promise.all((await this.references(file)).map(walk));
    };
    await Promise.all(files.map(walk));
    return seen;
  }

  /** The project files `file` names directly. */
  references(file: string): Promise<string[]> {
    let refs = this.found.get(file);
    if (refs === undefined) {
      refs = readFile(posix.join(this.projectRoot, file), "utf8").then(
        (text) => referencesIn(file, text),
        () => [],
      );
      this.found.set(file, refs);
    }
    return refs;
  }
}

/**
 * The project files the text of `file` (project-relative) names:
 * - markup (`.html`, `.svg`): URL attributes, `srcset`, and `url()` and
 *   `@import` in `<style>` and `style` attributes; not `<reel-scene src>`,
 *   which names a module;
 * - CSS: `url()`, `@import` and `image-set()`;
 * - JavaScript: every string literal and template literal without
 *   substitutions, so imports, dynamic imports and `new URL("…",
 *   import.meta.url)` are found, and a string that happens to name a file
 *   counts too.
 * Relative names resolve against the file's directory, `/…` against the
 * project root; other hosts, `data:` and fragments name nothing.
 */
export function referencesIn(file: string, text: string): string[] {
  const dir = posix.dirname(file) === "." ? "" : posix.dirname(file);
  const kind = extname(file).toLowerCase();
  let urls: string[] = [];
  if (kind === ".html" || kind === ".svg") {
    const markup = readMarkup(text, file, dir);
    urls = [
      ...markup.refs.map((ref) => ref.url),
      ...markup.css.flatMap((css) => sheetRefs(parseSheet(css, file, dir)).map((ref) => ref.url)),
    ];
  } else if (kind === ".css") {
    const sheet = parseSheet({ text, line: 1, column: 1, attribute: false }, file, dir);
    urls = sheetRefs(sheet).map((ref) => ref.url);
  } else if (kind === ".js" || kind === ".mjs") {
    urls = scriptStrings(file, text);
  }
  const paths = new Set<string>();
  for (const url of urls) {
    const path = projectPath(dir, url);
    if (path !== undefined) paths.add(path);
  }
  return [...paths];
}

/** Every string a script spells out whole. */
function scriptStrings(file: string, text: string): string[] {
  const { program } = parseSync(file, text, { sourceType: "module", lang: "js" });
  const strings: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node !== "object" || node === null) return;
    const record = node as Record<string, unknown>;
    if (record["type"] === "Literal" && typeof record["value"] === "string") {
      strings.push(record["value"]);
    } else if (
      record["type"] === "TemplateLiteral" &&
      (record["expressions"] as unknown[]).length === 0
    ) {
      const quasi = (record["quasis"] as { value: { cooked: string | null } }[])[0];
      if (quasi?.value.cooked != null) strings.push(quasi.value.cooked);
    }
    for (const [key, value] of Object.entries(record)) {
      if (key !== "type" && typeof value === "object") visit(value);
    }
  };
  visit(program);
  return strings;
}

/** The project path `url` names from directory `dir`, if it is a plain path inside the project. */
function projectPath(dir: string, url: string): string | undefined {
  const trimmed = url.trim();
  if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith("//")) return undefined;
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed)) return undefined;
  let path = trimmed.replace(/[?#].*$/s, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // An invalid escape stays as written.
  }
  if (path === "") return undefined;
  const joined = path.startsWith("/")
    ? posix.normalize(path.slice(1))
    : posix.normalize(posix.join(dir, path));
  if (joined === "." || joined === ".." || joined.startsWith("../")) return undefined;
  return joined;
}
