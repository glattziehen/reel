import { describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { fixtureProject, reelIn, withWorkers } from "./reel.ts";

type Row = { clip?: string; tag: string; text?: string; rect: { w: number; h: number } };

/** The rows of `reel inspect --at <frame> --json` in the project at `root`. */
async function rows(root: string, frame: number): Promise<Row[]> {
  const run = await reelIn(root, "inspect", "--at", String(frame), "--json");
  expect(run.code, run.stdout + run.stderr).toBe(0);
  return JSON.parse(run.stdout).elements;
}

/** The width of the text in the frame's `span`, which shrinks to its text. */
async function spanWidth(root: string, frame: number): Promise<number> {
  return (await rows(root, frame)).find((row) => row.tag === "span")!.rect.w;
}

// Fixture `fit`: clips of 10 frames at 10 fps, boxes 400 px wide; every text
// has data-fit and, but for "short", spills out of its box at 48 px.
describe.concurrent("data-fit", () => {
  test("reel check reports only text too long at the minimum size, and every frame is deterministic", async () => {
    const root = await fixtureProject("fit");

    const run = await reelIn(root, "check", ...withWorkers(["--json"]));

    const findings: Finding[] = JSON.parse(run.stdout).findings;
    // The fixture's clips are short and still on purpose.
    const layout = findings.filter(
      (finding) => finding.code !== "line_too_brief" && finding.code !== "mostly_still",
    );
    expect(layout.map(({ code, line, clip }) => ({ code, line, clip }))).toEqual([
      { code: "text_overflow", line: 50, clip: "floor" },
    ]);
  });

  test("a line shrinks to just inside its box, measured in its web font once it has loaded", async () => {
    const root = await fixtureProject("fit");

    // Measured in the fallback font before Inter loads, the line came out 427 px.
    for (const frame of [15, 25]) {
      const width = await spanWidth(root, frame);
      expect(width, `frame ${frame}`).toBeLessThanOrEqual(400);
      expect(width, `frame ${frame}`).toBeGreaterThan(390);
    }
  });

  test("text that fits keeps its size, and text that grows by frame shrinks as it grows", async () => {
    const root = await fixtureProject("fit");

    const [short, early, late] = await Promise.all([
      rows(root, 35),
      spanWidth(root, 40),
      spanWidth(root, 49),
    ]);

    // 48 px sans-serif, as authored: the line box is 55 px tall.
    expect(short.find((row) => row.tag === "span")!.rect.h).toBe(55);
    expect(early).toBeLessThan(400);
    expect(late).toBeLessThanOrEqual(400);
    expect(late).toBeGreaterThan(390);
  });
});
