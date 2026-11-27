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
    expect(await guideTopics()).toEqual(["review"]);
    expect(await readGuide("review")).toBe((await readFile(review, "utf8")).trimEnd());
  });

  test("an unknown topic exits 2 and lists the topics", async () => {
    const result = await reel("guide", "pacing");

    expect(result.code).toBe(2);
    expect(result.stderr).toBe('reel: unknown guide topic "pacing"; topics: review\n');
  });

  test("a missing topic exits 2 and lists the topics", async () => {
    const result = await reel("guide");

    expect(result.code).toBe(2);
    expect(result.stderr).toBe("reel: reel guide needs a topic: review\n");
  });

  test("--json is a usage error", async () => {
    const result = await reel("guide", "review", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: "reel guide prints Markdown and has no --json",
    });
  });
});
