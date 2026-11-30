import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import type { Finding } from "../findings.ts";
import { checkRef, type Ref } from "./refs.ts";
import { lintScript, parseScript, type ScriptLint } from "./script.ts";
import {
  collectVars,
  declaredFonts,
  lintInline,
  lintSheet,
  parseSheet,
  sheetRefs,
  type Sheet,
  type StyleContext,
} from "./style.ts";

/** Where the project's own source lives; lint reads every script and stylesheet in it. */
const SOURCE_DIR = "src";
const SCRIPT = /\.(m|c)?(t|j)sx?$/;
const STYLE = /\.css$/;

/**
 * The static rules over every script and stylesheet under `src/`: clocks,
 * timers, media playback, transitions, fonts without `@font-face`, and URLs
 * that leave the project or point at nothing. Reads files only; no browser.
 * Each file is read and parsed once. A script that does not parse is left
 * to the type check, which reports where. Findings are ordered by file, then
 * line.
 */
export async function lintProject(root: string): Promise<Finding[]> {
  const files = await sourceFiles(root);
  const read = await Promise.all(
    files.map(async (file) => ({ file, text: await readFile(join(root, file), "utf8") })),
  );
  const sheets = read
    .filter(({ file }) => STYLE.test(file))
    .map(({ file, text }) => parseSheet(text, file));
  const scripts = read
    .filter(({ file }) => SCRIPT.test(file) && !file.endsWith(".d.ts"))
    .map(({ file, text }): [string, ScriptLint] => [
      file,
      lintScript(parseScript(file, text), file),
    ]);

  // CSS is global in the page: every stylesheet's fonts and custom
  // properties reach every element, as do those of CSS a package provides.
  const packaged = await packageSheets(
    root,
    scripts.flatMap(([, lint]) => lint.packages),
  );
  const context: StyleContext = {
    fonts: new Set([
      ...[...sheets, ...packaged].flatMap(declaredFonts),
      ...scripts.flatMap(([, lint]) => lint.fonts),
    ]),
    vars: new Map(),
  };
  for (const sheet of [...packaged, ...sheets]) collectVars(sheet, context.vars);

  const findings: Finding[] = [];
  const refs: Ref[] = [];
  for (const sheet of sheets) {
    findings.push(...lintSheet(sheet, context));
    refs.push(...sheetRefs(sheet));
  }
  for (const [file, lint] of scripts) {
    findings.push(...lint.findings, ...lintInline(lint.styles, file, context));
    refs.push(...lint.refs);
  }
  const checked = await Promise.all(dedupe(refs).map((one) => checkRef(root, one)));
  findings.push(...checked.filter((one) => one !== undefined));
  const unique = [...new Map(findings.map((one) => [JSON.stringify(one), one])).values()];
  return unique.sort(
    (a, b) =>
      compare(a.file ?? "", b.file ?? "") ||
      (a.line ?? 0) - (b.line ?? 0) ||
      compare(a.code, b.code) ||
      compare(a.message, b.message),
  );
}

/** Project-relative paths of the scripts and stylesheets under `src/`, with `/` separators. */
async function sourceFiles(root: string): Promise<string[]> {
  const dir = join(root, SOURCE_DIR);
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && (SCRIPT.test(entry.name) || STYLE.test(entry.name)))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split("\\").join("/"))
    .filter((file) => !file.split("/").includes("node_modules"))
    .sort();
}

/**
 * The stylesheets of packages the scripts import as CSS
 * (`import "@fontsource/inter"`): they declare fonts the video uses. A
 * package that does not resolve to CSS is skipped.
 */
async function packageSheets(root: string, specifiers: string[]): Promise<Sheet[]> {
  const require = createRequire(join(resolve(root), "package.json"));
  const sheets: Sheet[] = [];
  for (const specifier of new Set(specifiers)) {
    let path: string;
    try {
      path = require.resolve(specifier);
    } catch {
      continue;
    }
    if (!STYLE.test(path)) continue;
    const text = await readFile(path, "utf8").catch(() => undefined);
    if (text !== undefined) sheets.push(parseSheet(text, specifier));
  }
  return sheets;
}

/** Code-unit order, the same on every machine. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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
