import { describe, expect, test } from "vitest";
import { startServer } from "../src/browser/server.ts";
import { openSession, type View } from "../src/browser/session.ts";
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
  test("reel check reports only text too long at the minimum size, and finds no sampled frame that depends on the path to it", async () => {
    const root = await fixtureProject("fit");

    const run = await reelIn(root, "check", ...withWorkers(["--json"]));

    const findings: Finding[] = JSON.parse(run.stdout).findings;
    // The fixture's clips are short and still on purpose.
    const layout = findings.filter((finding) => finding.code !== "line_too_brief");
    const key = (f: { code: string; clip?: string | undefined }) => `${f.clip} ${f.code}`;
    expect(
      layout
        .map(({ code, line, clip }) => ({ code, line, clip }))
        .toSorted((a, b) => key(a).localeCompare(key(b))),
    ).toEqual([
      { code: "text_overflow", line: 73, clip: "floor" },
      { code: "text_overflow", line: 78, clip: "tiny" },
      { code: "text_too_small", line: 78, clip: "tiny" },
      // toggled spills once data-fit is gone.
      { code: "text_overflow", line: 25, clip: "toggled" },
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

/** The computed font size of each shown fitted element, and the one that drops data-fit. */
function sizes(view: View): Promise<string[]> {
  return view.evaluate(
    () =>
      [...document.querySelectorAll<HTMLElement>("[data-fit], [data-case]")]
        .filter((element) => element.checkVisibility())
        .map((element) => getComputedStyle(element).fontSize),
    undefined,
  );
}

test("data-fit: one page seeking forward and another seeking backward agree on every frame", async () => {
  const root = await fixtureProject("fit");
  const server = await startServer(root);
  try {
    const session = await openSession(server, { scale: 1, video: "video" });
    try {
      const [forward, backward] = await Promise.all([session.open(), session.open()]);
      const frames = Array.from({ length: session.info.frames }, (_, i) => i);
      // Also the size the typed line's layout effect saw as React committed.
      const typed: string[] = [];
      const read = async (view: View, order: number[]) => {
        const found = new Map<number, string[]>();
        for (const frame of order) {
          await view.seek(frame);
          found.set(frame, await sizes(view));
          if (frame >= 40 && frame < 50)
            typed.push(
              (await view.evaluate(() => (window as { typedSize?: string }).typedSize, undefined))!,
            );
        }
        return found;
      };
      const [ahead, back] = await Promise.all([
        read(forward, frames),
        read(backward, frames.toReversed()),
      ]);

      for (const frame of frames)
        expect(back.get(frame), `frame ${frame}`).toEqual(ahead.get(frame));
      // image: the label fits; the picture beside it spills. tiny: authored below the floor, kept. animated: the fit wins over the animation.
      // toggled: its own size again once data-fit is gone.
      expect(ahead.get(65)).toEqual(["5px"]);
      expect(parseFloat(ahead.get(85)![0]!)).toBeLessThan(48);
      expect(ahead.get(92)).toHaveLength(1);
      expect(parseFloat(ahead.get(92)![0]!)).toBeLessThan(48);
      expect(ahead.get(97)).toEqual(["48px"]);
      expect(ahead.get(75)).toEqual(["48px"]);
      // floor: the minimum. tight: tight leading does not shrink a label that fits.
      expect(ahead.get(55)).toEqual(["6.48px"]);
      expect(ahead.get(105)).toEqual(["48px"]);
      // typed: React commits at the authored size whatever the frame before.
      expect(new Set(typed)).toEqual(new Set(["48px"]));
      // typed: its own size while the text is short, smaller once it has grown.
      expect(ahead.get(40)).toEqual(["48px"]);
      expect(parseFloat(ahead.get(49)![0]!)).toBeLessThan(48);
    } finally {
      await session.close();
    }
  } finally {
    await server.close();
  }
});
