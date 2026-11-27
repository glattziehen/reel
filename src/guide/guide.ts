import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { templatesDir } from "../assets.ts";

const guidesDir = join(templatesDir, "guides");

/** Topics `reel guide` can print: one Markdown file each in `templates/guides/`. */
export async function guideTopics(): Promise<string[]> {
  const files = await readdir(guidesDir);
  return files
    .filter((file) => file.endsWith(".md"))
    .map((file) => file.slice(0, -3))
    .toSorted();
}

/** The brief for `topic`, or undefined when there is no such topic. */
export async function readGuide(topic: string): Promise<string | undefined> {
  if (!(await guideTopics()).includes(topic)) return undefined;
  return (await readFile(join(guidesDir, `${topic}.md`), "utf8")).trimEnd();
}
