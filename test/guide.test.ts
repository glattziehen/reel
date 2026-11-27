import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import { guideTopics, readGuide } from "../src/guide/guide.ts";
import { reel } from "./reel.ts";

const review = new URL("../templates/guides/review.md", import.meta.url);

describe("reel guide", () => {
  test("review prints the reviewer brief from the built package", async () => {
    const result = await reel("guide", "review");

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${(await readFile(review, "utf8")).trimEnd()}\n`);
  });

  test("the brief is also found when running from source", async () => {
    expect(await guideTopics()).toEqual(["findings", "review"]);
    expect(await readGuide("review")).toBe((await readFile(review, "utf8")).trimEnd());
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

  test("an unknown topic exits 2 and lists the topics", async () => {
    const result = await reel("guide", "pacing");

    expect(result.code).toBe(2);
    expect(result.stderr).toBe('reel: unknown guide topic "pacing"; topics: findings, review\n');
  });

  test("a missing topic exits 2 and lists the topics", async () => {
    const result = await reel("guide");

    expect(result.code).toBe(2);
    expect(result.stderr).toBe("reel: reel guide needs a topic: findings, review\n");
  });

  test("--json is a usage error", async () => {
    const result = await reel("guide", "review", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: "reel guide prints Markdown and has no --json",
    });
  });
});
