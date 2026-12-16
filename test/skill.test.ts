import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { templatesDir } from "../src/assets.ts";
import { catalog } from "../src/checks/findings.ts";

const skill = join(templatesDir, "skill");
const read = (name: string) => readFile(join(skill, name), "utf8");
const topics = (await readdir(skill)).filter((name) => name !== "SKILL.md").sort();

describe("the skill", () => {
  test("findings.md lists every code of the catalog, once", async () => {
    const codes = [...(await read("findings.md")).matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]);
    expect(codes.toSorted()).toEqual(Object.keys(catalog).toSorted());
  });

  test("SKILL.md links every topic, and each topic opens with when to read it", async () => {
    const router = await read("SKILL.md");
    const linked = [...router.matchAll(/\]\(([\w-]+\.md)\)/g)].map((m) => m[1]);
    expect([...new Set(linked)].toSorted()).toEqual(topics);
    for (const topic of topics) {
      expect((await read(topic)).split("\n")[0], topic).toMatch(/^Read this (before|when|only)\b/);
    }
  });

  test("topic links point to existing files and sections", async () => {
    for (const name of ["SKILL.md", ...topics]) {
      for (const [, file, section] of (await read(name)).matchAll(
        /\]\(([\w-]+\.md)?(?:#([\w-]+))?\)/g,
      )) {
        const target = await read(file ?? name);
        if (!section) continue;
        const headings = [...target.matchAll(/^#+ (.+)$/gm)].map((m) =>
          m[1]!
            .toLowerCase()
            .replace(/[^\w -]/g, "")
            .replaceAll(" ", "-"),
        );
        expect(headings, name).toContain(section);
      }
    }
  });
});
