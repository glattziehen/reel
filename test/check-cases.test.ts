import { describe, expect, test } from "vitest";
import { check, checkFiles } from "./check.ts";
import { linkModules, project, reelIn, withWorkers } from "./reel.ts";

/** A clip of five stacked labels that overlap each other, inside `wrapper`, and a title over the first. */
const packed = (wrapper: string) => ({
  "src/video.tsx": `import { Clip, Reel } from "reel";
const text = { position: "absolute", margin: 0, font: "16px sans-serif", color: "#fff" } as const;
export default function Video() {
  return (
    <Reel width={320} height={180} fps={2}>
      <Clip name="calendar" frames={4} style={{ background: "#000" }}>
        <div ${wrapper}>
          {[0, 1, 2, 3, 4].map((i) => <p key={i} style={{ ...text, left: 60, top: 60 + i * 4 }}>Meeting {i}</p>)}
        </div>
        <h1 style={{ ...text, left: 60, top: 56 }}>Title</h1>
      </Clip>
    </Reel>
  );
}`,
});

describe.concurrent("reel check: cases that once went wrong", () => {
  test("text_overlap names the text that paints on top, by z-index, not document order", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel } from "reel";
const text = { position: "absolute", margin: 0, font: "16px sans-serif", color: "#fff" } as const;
export default function Video() {
  return (
    <Reel width={320} height={180} fps={2}>
      <Clip frames={4} style={{ background: "#000" }}>
        <p style={{ ...text, left: 60, top: 60, zIndex: 50 }}>First line</p>
        <p style={{ ...text, left: 70, top: 66, zIndex: 10 }}>Second line</p>
      </Clip>
    </Reel>
  );
}`,
    });

    // 2 fps, below the default 2 samples per second: every frame is sampled.
    expect(result.sampled).toEqual([0, 1, 2, 3]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        code: "text_overlap",
        line: 7,
        message: expect.stringMatching(/^"First line" overlaps "Second line"/),
      }),
    ]);
  });

  test("words of two sizes on one line do not overlap as lines", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel } from "reel";
export default function Video() {
  return (
    <Reel width={640} height={360} fps={10}>
      <Clip frames={10} style={{ background: "#000", color: "#fff" }}>
        <div style={{ position: "absolute", left: 200, top: 100, font: "bold 120px serif" }}>m<span style={{ fontSize: 60, marginLeft: -20 }}>m</span></div>
      </Clip>
    </Reel>
  );
}`,
    });

    expect(result.findings).toEqual([]);
  });

  test("a heading revealed by a wipe is a transition, not clipped text", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, Montage, wipe } from "reel";
const page = { background: "#111", color: "#fff", display: "grid", placeContent: "center", font: "96px sans-serif" };
export default function Video() {
  return (
    <Reel width={1280} height={720} fps={30}>
      <Montage>
        <Clip name="a" frames={60} style={page}><h1 style={{ margin: 0 }}>First</h1></Clip>
        <Clip name="b" frames={60} enter={wipe(34, "left")} style={page}><h1 style={{ margin: 0 }}>Second</h1></Clip>
      </Montage>
    </Reel>
  );
}`,
    });

    expect(result.findings).toEqual([]);
  });

  test("clips mapped from one JSX line, each entering with a slide, are each read as one line", async () => {
    const result = await check("clips-mapped-slide");

    expect(result.findings).toEqual([]);
  });

  test("a title over one label, then another, is two short overlaps, not one long one", async () => {
    const result = await checkFiles(
      {
        "src/video.tsx": `import { Reel, useFrame } from "reel";
const text = { position: "absolute", margin: 0, font: "16px sans-serif", color: "#fff" } as const;
function Scene() {
  const frame = useFrame();
  return (
    <div style={{ position: "absolute", inset: 0, background: "#000" }}>
      <p style={{ ...text, left: 100, top: 60 }}>Title</p>
      {frame < 4 ? <p style={{ ...text, left: 105, top: 64 }}>Label A</p> : null}
      {frame >= 4 && frame < 8 ? <p style={{ ...text, left: 105, top: 64 }}>Label B</p> : null}
    </div>
  );
}
export default function Video() {
  return <Reel width={320} height={180} fps={10} frames={30}><Scene /></Reel>;
}`,
      },
      "--samples",
      "10",
    );

    expect(result.findings.filter((one) => one.code === "text_overlap")).toEqual([]);
  });

  test("--scene with --at checks only its frames: a frame elsewhere that throws on the way is not this frame's", async () => {
    const result = await checkFiles(
      {
        "src/video.tsx": `import { Clip, Reel, Montage, useFrame } from "reel";
function Breaks() {
  if (useFrame() === 1) throw new Error("broken");
  return null;
}
const text = { position: "absolute", left: 100, top: 60, margin: 0, font: "16px sans-serif", color: "#fff" } as const;
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip name="clean" frames={10} style={{ background: "#000" }}><p style={text}>Fine</p></Clip>
        <Clip name="after" frames={10} style={{ background: "#000" }}><Breaks /></Clip>
      </Montage>
    </Reel>
  );
}`,
      },
      "--scene",
      "clean",
      "--at",
      "5",
    );

    expect(result.findings).toEqual([]);
    expect(result.code).toBe(0);
  });

  test("data-allow hides the codes it names inside its element; an overlap with text outside it stays", async () => {
    const result = await checkFiles(packed('data-allow="text_overlap"'));

    expect(result.findings.map((one) => one.message.replace(/ \(.*$/, ""))).toEqual([
      '"Title" overlaps "Meeting 0"',
      '"Title" overlaps "Meeting 1"',
    ]);
  });

  test("text output shows three findings of a code per clip and counts the rest", async () => {
    const root = await project(packed(""));
    await linkModules(root);

    const run = await reelIn(root, "check", ...withWorkers([]));

    const lines = run.stdout.split("\n");
    expect(lines.filter((line) => line.startsWith("note text_overlap"))).toHaveLength(3);
    expect(lines.filter((line) => line.includes(" --crop "))).toHaveLength(3);
    expect(lines).toContain("… 6 more text_overlap in calendar (--json lists all)");
  });
});
