import { readFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { existsSync } from "node:fs";

/** The contents of `reel.json`. */
export type ProjectConfig = {
  width: number;
  height: number;
  fps: number;
  /** Stylesheets loaded for every module, as project-relative paths. */
  shared: string[];
  /** The `reel` version that last ran `reel init`. */
  reel?: string;
};

/** A module directory inside a project, with the project's settings. */
export type ModuleRef = {
  /** Absolute path of the directory holding `reel.json`. */
  projectRoot: string;
  config: ProjectConfig;
  /** Module directory relative to the project root, `/`-separated; `""` for the root module. */
  module: string;
};

export const CONFIG_FILE = "reel.json";

export const defaultConfig: ProjectConfig = {
  width: 1920,
  height: 1080,
  fps: 30,
  shared: ["shared/tokens.css"],
};

/**
 * Walks up from `dir` to the nearest `reel.json` and reads it. `dir` must be
 * a module: a directory holding `scene.html`.
 */
export async function locateModule(dir: string): Promise<ModuleRef> {
  const moduleDir = resolve(dir);
  if (!existsSync(moduleDir)) throw new Error(`${moduleDir} does not exist`);
  const ref = await locateProject(moduleDir);
  if (!existsSync(join(moduleDir, "scene.html"))) {
    throw new Error(`${moduleDir} is not a module: it has no scene.html`);
  }
  return ref;
}

/**
 * The project around `path`, which need not exist yet, and `path`'s
 * project-relative directory in `module`.
 */
export async function locateProject(path: string): Promise<ModuleRef> {
  const target = resolve(path);
  let projectRoot = target;
  while (!existsSync(join(projectRoot, CONFIG_FILE))) {
    const parent = dirname(projectRoot);
    if (parent === projectRoot) {
      throw new Error(
        `${target} is not inside a reel project: no ${CONFIG_FILE} found; run \`reel init\` first`,
      );
    }
    projectRoot = parent;
  }
  const configPath = join(projectRoot, CONFIG_FILE);
  const config = parseConfig(await readFile(configPath, "utf8"), configPath);
  return { projectRoot, config, module: relative(projectRoot, target).split(sep).join("/") };
}

export function parseConfig(text: string, path: string): ProjectConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${path} must hold a JSON object`);
  }
  const record = raw as Record<string, unknown>;
  const positiveInteger = (key: string, fallback: number): number => {
    const value = record[key] ?? fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
      throw new Error(`${path}: "${key}" must be a positive integer, got ${JSON.stringify(value)}`);
    }
    return value;
  };
  const shared = record["shared"] ?? defaultConfig.shared;
  if (!Array.isArray(shared) || !shared.every((entry) => typeof entry === "string")) {
    throw new Error(`${path}: "shared" must be an array of project-relative paths`);
  }
  const reel = record["reel"];
  if (reel !== undefined && typeof reel !== "string") {
    throw new Error(`${path}: "reel" must be a version string`);
  }
  return {
    width: positiveInteger("width", defaultConfig.width),
    height: positiveInteger("height", defaultConfig.height),
    fps: positiveInteger("fps", defaultConfig.fps),
    shared,
    ...(reel === undefined ? {} : { reel }),
  };
}
