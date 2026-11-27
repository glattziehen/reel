import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { reelVersion, templatesDir } from "../assets.ts";
import { CONFIG_FILE, defaultConfig, type ProjectConfig } from "./config.ts";

export type FileChange = { path: string; action: "created" | "updated" | "unchanged" };

/**
 * Who owns a file decides what a refresh may do to it (plan: Files have one of
 * three owners). User-owned files are created once and never modified; the
 * reel-owned and shared tiers join this union with their own write rules.
 */
type Owner = "user";

type ProjectFile = { path: string; content: string; owner: Owner };

const projectTemplateDir = join(templatesDir, "project");

/**
 * Scaffolds a project in `dir`, creating the directory if needed, and creates
 * whatever is missing from an existing one. Returns one change per file.
 */
export async function initProject(dir: string): Promise<FileChange[]> {
  const projectRoot = resolve(dir);
  const changes: FileChange[] = [];
  for (const file of await projectFiles()) {
    changes.push(await writeOwned(projectRoot, file));
  }
  return changes;
}

async function projectFiles(): Promise<ProjectFile[]> {
  const config: ProjectConfig = { ...defaultConfig, reel: reelVersion };
  const files: ProjectFile[] = [
    { path: CONFIG_FILE, content: `${JSON.stringify(config, null, 2)}\n`, owner: "user" },
  ];
  const entries = await readdir(projectTemplateDir, { recursive: true, withFileTypes: true });
  for (const entry of entries.filter((candidate) => candidate.isFile())) {
    const absolute = join(entry.parentPath, entry.name);
    files.push({
      path: relative(projectTemplateDir, absolute).split(sep).join("/"),
      content: await readFile(absolute, "utf8"),
      owner: "user",
    });
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

async function writeOwned(projectRoot: string, file: ProjectFile): Promise<FileChange> {
  const target = join(projectRoot, file.path);
  await mkdir(dirname(target), { recursive: true });
  switch (file.owner) {
    case "user":
      try {
        await writeFile(target, file.content, { flag: "wx" });
        return { path: file.path, action: "created" };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST")
          return { path: file.path, action: "unchanged" };
        throw error;
      }
  }
}
