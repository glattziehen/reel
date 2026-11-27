import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { templatesDir } from "../assets.ts";

const guidesDir = join(templatesDir, "guides");

/**
 * Each guide opens with `---`, `description: <when to read it>`, `---`. The description feeds
 * the index `reel guide` prints with no topic, so an agent pays one line per topic to choose;
 * it is not part of the printed brief, which may be handed to another agent as is.
 */
const FRONT_MATTER = /^---\r?\ndescription: (.+)\r?\n---\r?\n+/;

export type GuideTopic = { name: string; description: string };

/** Topics `reel guide` can print, one Markdown file each in `templates/guides/`, sorted by name. */
export async function guideTopics(): Promise<GuideTopic[]> {
  const files = (await readdir(guidesDir)).filter((file) => file.endsWith(".md")).toSorted();
  return Promise.all(
    files.map(async (file) => ({
      name: file.slice(0, -3),
      description: parse(file, await readFile(join(guidesDir, file), "utf8")).description,
    })),
  );
}

/** The brief for `topic`, without its front matter, or undefined when there is no such topic. */
export async function readGuide(topic: string): Promise<string | undefined> {
  if (!(await guideTopics()).some((guide) => guide.name === topic)) return undefined;
  const file = `${topic}.md`;
  return parse(file, await readFile(join(guidesDir, file), "utf8")).body;
}

/** One line per topic, names aligned, for `reel guide` with no topic. */
export function guideIndex(topics: GuideTopic[]): string {
  const width = Math.max(...topics.map((topic) => topic.name.length));
  const lines = topics.map((topic) => `  ${topic.name.padEnd(width)}  ${topic.description}`);
  return ["reel guide <topic> prints one of these:", ...lines].join("\n");
}

function parse(file: string, text: string): { description: string; body: string } {
  const match = FRONT_MATTER.exec(text);
  // A shipped guide without a description is a packaging bug, not user input.
  if (match === null) throw new Error(`templates/guides/${file} has no description front matter`);
  return { description: match[1]!.trim(), body: text.slice(match[0].length).trimEnd() };
}
