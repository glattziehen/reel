import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { access, link, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, join, posix, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { templatesDir } from "../assets.ts";
import { modulePath } from "../runtime/protocol.ts";
import { locateProject } from "./config.ts";
import { locateInside, rootAt, wouldBeInside } from "./paths.ts";
import { parseMarkup, type ModuleMarkup, type SceneTag } from "./tree.ts";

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
const LOCK_TIMEOUT_MS = 10_000;
/** A lock whose owner cannot be checked was left by a process that died once it is this old. */
const STALE_LOCK_MS = 30_000;

/**
 * Scaffolds a module in `dir` and inserts its `<reel-scene>` into the
 * nearest ancestor module's `<reel-sequence>`: after `options.after`, or at
 * the end. The parent's markup is otherwise left byte for byte as it was.
 * Concurrent calls on one parent take turns on a lock file and each re-reads
 * the parent, so none loses another's insertion. When any step fails,
 * nothing is left behind.
 */
export async function addModule(dir: string, options: AddOptions): Promise<AddResult> {
  const { projectRoot, module: path } = await locateProject(dir);
  if (path === "") {
    throw new Error(`${resolve(dir)} is the project root, not a new module directory inside it`);
  }
  const project = await rootAt(projectRoot);
  if (!(await wouldBeInside(project, resolve(dir)))) {
    throw new Error(`${path} lies outside the project through a symlink`);
  }
  const files = ["scene.html", "scene.js"].map((name) => `${path}/${name}`);
  const parent = await parentModule(projectRoot, path);
  const parentFile = join(projectRoot, parent, "scene.html");
  const located = await locateInside(project, `${parent === "" ? "" : `${parent}/`}scene.html`);
  if (located === "outside") throw new Error(`${where(parent)} lies outside the project`);
  await access(parentFile, constants.W_OK).catch(() => {
    throw new Error(`cannot write ${where(parent)}`);
  });
  const afterPath =
    options.after === undefined
      ? undefined
      : relative(projectRoot, resolve(options.after)).split(sep).join("/");

  return withLock(`${parentFile}.reel-lock`, async () => {
    for (const file of files) {
      if ((await locateInside(project, file)) !== "missing")
        throw new Error(`${file} already exists`);
    }
    const markup = await readFile(parentFile, "utf8");
    const updated = insertScene(markup, parent, posix.relative(parent, path), afterPath);
    const moduleDir = join(projectRoot, path);
    const firstCreated = await mkdir(moduleDir, { recursive: true });
    try {
      const values = { duration: String(options.duration), title: escapeHtml(basename(path)) };
      for (const file of files) {
        const template = await readFile(join(moduleTemplateDir, posix.basename(file)), "utf8");
        const content = template.replace(
          /__(duration|title)__/g,
          (_, key: keyof typeof values) => values[key],
        );
        await writeFile(join(projectRoot, file), content, { flag: "wx" });
      }
      await replaceFile(parentFile, updated);
    } catch (error) {
      if (firstCreated !== undefined) await rm(firstCreated, { recursive: true, force: true });
      else await Promise.all(files.map((file) => rm(join(projectRoot, file), { force: true })));
      throw error;
    }
    return { created: files, parent };
  });
}

/**
 * Runs `work` while holding `lock`, a file that names its owner; waits for
 * another holder. A lock is stale when its owner's process has died, or,
 * where that cannot be checked (another host), after `STALE_LOCK_MS`.
 */
async function withLock<T>(lock: string, work: () => Promise<T>): Promise<T> {
  const owner = JSON.stringify({ host: hostname(), pid: process.pid, token: randomUUID() });
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  while (!(await take(lock, owner))) {
    if (await isStale(lock)) await breakStale(lock);
    else if (Date.now() > deadline) throw new Error(`${lock} is held by another reel add`);
    else await sleep(10 + Math.random() * 20);
  }
  try {
    return await work();
  } finally {
    // Only this owner's lock: a stale one is never removed while its owner lives.
    if ((await readFile(lock, "utf8").catch(() => undefined)) === owner) await rm(lock);
  }
}

/**
 * Creates `lock` holding `owner`, unless it exists. A link is created
 * atomically with its content, so no reader sees an empty lock.
 */
async function take(lock: string, owner: string): Promise<boolean> {
  const temporary = `${lock}.${randomUUID()}.tmp`;
  await writeFile(temporary, owner);
  try {
    await link(temporary, lock);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return false;
  } finally {
    await rm(temporary, { force: true });
  }
}

async function isStale(lock: string): Promise<boolean> {
  const [text, info] = await Promise.all([
    readFile(lock, "utf8").catch(() => undefined),
    stat(lock).catch(() => undefined),
  ]);
  // Gone since: not stale, just free.
  if (text === undefined || info === undefined) return false;
  let owner: { host?: unknown; pid?: unknown } = {};
  try {
    owner = JSON.parse(text) as typeof owner;
  } catch {}
  if (owner.host === hostname() && typeof owner.pid === "number") return !isAlive(owner.pid);
  return Date.now() - info.mtimeMs > STALE_LOCK_MS;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Removes the stale `lock`. Contenders take turns on a second lock to break
 * it, and each checks again inside: without that, one could see the stale
 * lock, another remove it and take a fresh one, and the first remove that.
 * The second lock is held for microseconds; one left by a process that died
 * holding it is removed when it is stale in turn.
 */
async function breakStale(lock: string): Promise<void> {
  const breaker = `${lock}.break`;
  const owner = JSON.stringify({ host: hostname(), pid: process.pid, token: randomUUID() });
  if (!(await take(breaker, owner))) {
    if (await isStale(breaker)) await rm(breaker, { force: true });
    return;
  }
  try {
    if (await isStale(lock)) await rm(lock, { force: true });
  } finally {
    await rm(breaker, { force: true });
  }
}

/** Writes `file` through a temporary file and a rename, keeping its mode, so no reader sees half of it. */
async function replaceFile(file: string, content: string): Promise<void> {
  const temporary = `${file}.reel-${process.pid}-${Date.now()}.tmp`;
  try {
    await writeFile(temporary, content, { mode: (await stat(file)).mode });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** The nearest ancestor directory of `path` that is a module; the root is always one. */
async function parentModule(projectRoot: string, path: string): Promise<string> {
  let parent = posix.dirname(path);
  while (parent !== ".") {
    if (await exists(join(projectRoot, parent, "scene.html"))) return parent;
    parent = posix.dirname(parent);
  }
  if (!(await exists(join(projectRoot, "scene.html")))) {
    throw new Error(`the project root has no scene.html to mount ${path} in`);
  }
  return "";
}

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/**
 * `markup` with `<reel-scene src="…">` inserted after the scene for module
 * `after`, which must be a child of a `<reel-sequence>`, or after the last
 * scene of the parent's only sequence. A module without a sequence gains
 * one at its end; one with several needs `after`. New lines use the file's
 * own line ending and indentation. Throws unless the result, parsed again,
 * has the new scene in that sequence and every other scene as before.
 */
export function insertScene(
  markup: string,
  parent: string,
  src: string,
  after: string | undefined,
): string {
  const tree = parseMarkup(markup);
  const [updated, sequence] = insert(markup, tree, parent, src, after);
  const scenes = (markup: ModuleMarkup) =>
    markup.scenes.map((scene) =>
      JSON.stringify([scene.src, scene.sequence, scene.nested, scene.foreign, scene.inSelect]),
    );
  const before = scenes(tree);
  const now = scenes(parseMarkup(updated));
  const at = now.findIndex((scene, i) => scene !== before[i]);
  const expected = JSON.stringify([src, sequence, false, false, false]);
  if (
    now.length !== before.length + 1 ||
    now[at] !== expected ||
    now.slice(at + 1).join() !== before.slice(at).join()
  ) {
    throw new Error(
      `${where(parent)}: the new <reel-scene> would not mount where intended; look for an unclosed element before it, such as <template>`,
    );
  }
  return updated;
}

/** `markup` with the scene inserted, and the index of the sequence it is meant to join. */
function insert(
  markup: string,
  tree: ModuleMarkup,
  parent: string,
  src: string,
  after: string | undefined,
): [string, number] {
  const broken = tree.scenes.find((scene) => !scene.closed || scene.nested);
  if (broken !== undefined) {
    throw new Error(
      `${where(parent)} line ${broken.line}: <reel-scene src="${broken.src ?? ""}"> is not closed; add </reel-scene>`,
    );
  }
  const eol = markup.includes("\r\n") ? "\r\n" : "\n";
  const unit = /^\t/m.test(markup) ? "\t" : "  ";
  const element = `<reel-scene src="${escapeHtml(src)}"></reel-scene>`;
  const insertAfter = (scene: SceneTag) =>
    insertAt(markup, scene.to, `${eol}${indentOf(markup, scene.from)}${element}`);
  if (after !== undefined) {
    const sibling = tree.scenes.find(
      (scene) =>
        scene.sequence !== null && scene.src !== null && modulePath(parent, scene.src) === after,
    );
    if (sibling === undefined) {
      throw new Error(`${where(parent)} has no <reel-scene> for ${after} inside a <reel-sequence>`);
    }
    return [insertAfter(sibling), sibling.sequence!];
  }
  if (tree.sequences.length === 0) {
    const gap = markup === "" || markup.endsWith("\n") ? "" : eol;
    return [`${markup}${gap}<reel-sequence>${eol}${unit}${element}${eol}</reel-sequence>${eol}`, 0];
  }
  if (tree.sequences.length > 1) {
    throw new Error(
      `${where(parent)} has ${tree.sequences.length} <reel-sequence> elements; pass --after <sibling> to choose one`,
    );
  }
  const last = tree.scenes.filter((scene) => scene.sequence === 0).at(-1);
  if (last !== undefined) return [insertAfter(last), 0];
  const sequence = tree.sequences[0]!;
  if (sequence.close === undefined) {
    throw new Error(
      `${where(parent)} line ${sequence.line}: <reel-sequence> has no </reel-sequence>`,
    );
  }
  const indent = indentOf(markup, sequence.from);
  const lineStart = markup.lastIndexOf("\n", sequence.close - 1) + 1;
  // An end tag on its own line keeps it; one after other content moves to a new line.
  if (lineStart > sequence.from && markup.slice(lineStart, sequence.close).trim() === "") {
    return [insertAt(markup, lineStart, `${indent}${unit}${element}${eol}`), 0];
  }
  return [insertAt(markup, sequence.close, `${eol}${indent}${unit}${element}${eol}${indent}`), 0];
}

function insertAt(text: string, at: number, insert: string): string {
  return `${text.slice(0, at)}${insert}${text.slice(at)}`;
}

/** The whitespace that starts the line holding offset `at`. */
function indentOf(text: string, at: number): string {
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart, at))![0];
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
