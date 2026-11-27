import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, posix, relative, resolve, sep } from "node:path";
import { templatesDir } from "../assets.ts";
import { locateProject } from "./config.ts";
import { parseMarkup, type ModuleMarkup } from "./tree.ts";

export type AddOptions = {
  /** Directory of the sibling to insert after, as given on the command line. */
  after?: string;
  /** Seconds. */
  duration: number;
};

export type AddResult = {
  /** Project-relative paths of the files written for the new module. */
  created: string[];
  /** The parent module's project-relative directory; `""` for the root. */
  parent: string;
};

const moduleTemplateDir = join(templatesDir, "module");

/**
 * Scaffolds a module in `dir` and inserts its `<reel-scene>` into the
 * nearest ancestor module's `<reel-sequence>`: after `options.after`, or at
 * the end. The parent's markup is otherwise left byte for byte as it was.
 * Nothing is written when any step would fail.
 */
export async function addModule(dir: string, options: AddOptions): Promise<AddResult> {
  const { projectRoot, module: path } = await locateProject(dir);
  if (path === "") {
    throw new Error(`${resolve(dir)} is the project root, not a new module directory inside it`);
  }
  const files = ["scene.html", "scene.js"].map((name) => `${path}/${name}`);
  const existing = files.find((file) => existsSync(join(projectRoot, file)));
  if (existing !== undefined) throw new Error(`${existing} already exists`);
  const parent = parentModule(projectRoot, path);
  const parentFile = join(projectRoot, parent === "" ? "" : parent, "scene.html");
  const markup = await readFile(parentFile, "utf8");
  const afterPath =
    options.after === undefined
      ? undefined
      : relative(projectRoot, resolve(options.after)).split(sep).join("/");
  const updated = insertScene(markup, parent, posix.relative(parent, path), afterPath);

  await mkdir(join(projectRoot, path), { recursive: true });
  const values = { duration: String(options.duration), title: escapeHtml(basename(path)) };
  for (const file of files) {
    const template = await readFile(join(moduleTemplateDir, posix.basename(file)), "utf8");
    const content = template.replace(
      /__(duration|title)__/g,
      (_, key: keyof typeof values) => values[key],
    );
    await writeFile(join(projectRoot, file), content, { flag: "wx" });
  }
  await writeFile(parentFile, updated);
  return { created: files, parent };
}

/** The nearest ancestor directory of `path` that is a module; the root is always one. */
function parentModule(projectRoot: string, path: string): string {
  let parent = posix.dirname(path);
  while (parent !== ".") {
    if (existsSync(join(projectRoot, parent, "scene.html"))) return parent;
    parent = posix.dirname(parent);
  }
  if (!existsSync(join(projectRoot, "scene.html"))) {
    throw new Error(`the project root has no scene.html to mount ${path} in`);
  }
  return "";
}

/**
 * `markup` with `<reel-scene src="…">` inserted after the scene for module
 * `after`, or after the last scene of the only sequence. A module without a
 * sequence gains one at its end.
 */
export function insertScene(
  markup: string,
  parent: string,
  src: string,
  after: string | undefined,
): string {
  const tree = parseMarkup(markup, parent);
  const unclosed = tree.scenes.find((scene) => !scene.closed);
  if (unclosed !== undefined) {
    throw new Error(
      `${where(parent)} line ${unclosed.line}: <reel-scene src="${unclosed.src}"> is not closed; add </reel-scene>`,
    );
  }
  const element = `<reel-scene src="${escapeHtml(src)}"></reel-scene>`;
  if (after !== undefined) {
    const sibling = tree.scenes.find((scene) => scene.path === after);
    if (sibling === undefined) {
      throw new Error(`${where(parent)} has no <reel-scene> for ${after}`);
    }
    return insertAt(markup, sibling.to, `\n${indentOf(markup, sibling.from)}${element}`);
  }
  if (tree.sequences.length === 0) {
    const gap = markup === "" || markup.endsWith("\n") ? "" : "\n";
    return `${markup}${gap}<reel-sequence>\n${indentUnit(markup)}${element}\n</reel-sequence>\n`;
  }
  if (tree.sequences.length > 1) {
    throw new Error(
      `${where(parent)} has ${tree.sequences.length} <reel-sequence> elements; pass --after <sibling> to choose one`,
    );
  }
  return appendToSequence(markup, tree, element);
}

function appendToSequence(markup: string, tree: ModuleMarkup, element: string): string {
  const last = tree.scenes.filter((scene) => scene.sequence === 0).at(-1);
  if (last !== undefined) {
    return insertAt(markup, last.to, `\n${indentOf(markup, last.from)}${element}`);
  }
  const sequence = tree.sequences[0]!;
  const indent = indentOf(markup, sequence.from);
  const inner = `\n${indent}${indentUnit(markup)}${element}`;
  if (sequence.close === undefined) return insertAt(markup, sequence.to, inner);
  // Replace whatever whitespace sits between the tags, so `<reel-sequence></reel-sequence>` opens up too.
  const between = markup.slice(sequence.to, sequence.close);
  if (between.trim() !== "") return insertAt(markup, sequence.to, inner);
  return `${markup.slice(0, sequence.to)}${inner}\n${indent}${markup.slice(sequence.close)}`;
}

function insertAt(text: string, at: number, insert: string): string {
  return `${text.slice(0, at)}${insert}${text.slice(at)}`;
}

/** The whitespace that starts the line holding offset `at`. */
function indentOf(text: string, at: number): string {
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart, at))![0];
}

/** One level of the file's indentation: a tab if it indents with tabs, else two spaces. */
function indentUnit(text: string): string {
  return /^\t/m.test(text) ? "\t" : "  ";
}

function where(parent: string): string {
  return `${parent === "" ? "" : `${parent}/`}scene.html`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
