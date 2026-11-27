import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import { guideTopics, readGuide } from "../src/guide/guide.ts";
import { reel } from "./reel.ts";

const review = new URL("../templates/guides/review.md", import.meta.url);
const topics = ["findings", "fonts", "icons", "review", "sound-effects", "voiceover"];

/** The brief as printed: the file without its front matter. */
async function body(file: URL): Promise<string> {
  const text = await readFile(file, "utf8");
  return text.slice(text.indexOf("\n---\n") + 5).trim();
}

describe("reel guide", () => {
  test("review prints the reviewer brief from the built package, without its front matter", async () => {
    const result = await reel("guide", "review");

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${await body(review)}\n`);
    expect(result.stdout).toMatch(/^# Review brief/);
  });

  test("the briefs are also found when running from source", async () => {
    expect((await guideTopics()).map((topic) => topic.name)).toEqual(topics);
    expect(await readGuide("review")).toBe(await body(review));
  });

  test("every topic has a one-line description", async () => {
    for (const topic of await guideTopics()) {
      expect(topic.description, topic.name).toMatch(/^\S.{10,120}$/);
    }
  });

  test("findings lists exactly the codes of the plan's finding catalog", async () => {
    const codes = (text: string) =>
      new Set(
        [...text.matchAll(/^\| `([a-z_]+)`(?: \/ `([a-z_]+)`)? \|/gm)].flatMap((m) =>
          m.slice(1).filter(Boolean),
        ),
      );
    const plan = await readFile(new URL("../plans/reel.md", import.meta.url), "utf8");
    const catalog = plan.slice(
      plan.indexOf("### Finding catalog"),
      plan.indexOf("## Agent surface"),
    );

    expect(codes((await readGuide("findings"))!)).toEqual(codes(catalog));
  });

  test("no topic lists every topic with its description and exits 0", async () => {
    const result = await reel("guide");

    expect(result.code).toBe(0);
    const lines = result.stdout.trimEnd().split("\n");
    expect(lines[0]).toBe("reel guide <topic> prints one of these:");
    expect(lines.slice(1).map((line) => line.trim().split(/\s+/)[0])).toEqual(topics);
    for (const topic of await guideTopics()) {
      expect(result.stdout).toContain(topic.description);
    }
  });

  test("an unknown topic exits 2 and lists the topics", async () => {
    const result = await reel("guide", "pacing");

    expect(result.code).toBe(2);
    expect(result.stderr).toBe(
      `reel: unknown guide topic "pacing"; topics: ${topics.join(", ")}\n`,
    );
  });

  test("--json is a usage error", async () => {
    const result = await reel("guide", "review", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: "reel guide prints Markdown and has no --json",
    });
  });
});
