import { describe, expect, test } from "vitest";
import { check, checkFiles, expectedLines, located, moving, type Checked } from "./check.ts";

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

    // 2 fps, below the default 4 samples per second: every frame is sampled.
    expect(result.sampled).toEqual([0, 1, 2, 3]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        code: "text_overlap",
        line: 7,
        message: expect.stringMatching(/^"First line" overlaps "Second line"/),
      }),
    ]);
  });

  test("faint text under a transparent overlay is low contrast, not hidden", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel } from "reel";
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={10} style={{ background: "#202020" }}>
        <p style={{ position: "absolute", margin: 0, left: 60, top: 70, font: "16px sans-serif", color: "#242424" }}>Faint words</p>
        <div style={{ position: "absolute", inset: 0, background: "linear-gradient(transparent, transparent 80%, #000)" }} />
      </Clip>
    </Reel>
  );
}`,
    });

    expect(result.findings.map((one) => one.code)).toEqual(["low_contrast"]);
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
      "src/video.tsx": `import { Clip, Reel, Sequence, wipe } from "reel";
const page = { background: "#111", color: "#fff", display: "grid", placeContent: "center", font: "96px sans-serif" };
export default function Video() {
  return (
    <Reel width={1280} height={720} fps={30}>
      <Sequence>
        <Clip name="a" frames={60} style={page}><h1 style={{ margin: 0 }}>First</h1></Clip>
        <Clip name="b" frames={60} enter={wipe(34, "left")} style={page}><h1 style={{ margin: 0 }}>Second</h1></Clip>
      </Sequence>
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

  test("one caption cut across clips rendered from one JSX line is one line, also with --scene", async () => {
    const results = await Promise.all([
      check("caption-across-clips"),
      check("caption-across-clips", "--scene", "part-1"),
      check("caption-moving-cut"),
    ]);

    for (const result of results) expect(result.findings).toEqual([]);
  });

  test("line_too_brief for text in a short clip; with --scene, not at the scene's edges", async () => {
    const [whole, scene] = await Promise.all([
      check("brief-scene"),
      check("brief-scene", "--scene", "short"),
    ]);

    const [line] = await expectedLines("brief-scene");
    const brief = (result: Checked) =>
      result.findings.filter((one) => one.code === "line_too_brief").map(located);
    expect(brief(whole)).toEqual([
      { code: "line_too_brief", file: "src/video.tsx", line, clip: "short", frames: [60, 69] },
    ]);
    // A clip from the same line could carry it on outside the scene, unseen.
    expect(brief(scene)).toEqual([]);
  });

  test("line_too_brief for a title at the end of a video without clips; words clipped out of sight are not read", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Reel, useFrame } from "reel";
function Late() {
  const frame = useFrame();
  return (
    <div style={{ position: "absolute", inset: 0, background: "#000", color: "#fff", font: "32px sans-serif" }}>
      <p style={{ position: "absolute", left: 100, top: 60, margin: 0, width: 300, height: 40, overflow: "hidden", whiteSpace: "nowrap", opacity: frame < 10 ? 1 : 0 }}>
        Hi<span style={{ display: "inline-block", marginLeft: 400 }}>these words never show at all</span>
      </p>
      <p style={{ position: "absolute", left: 100, top: 200, margin: 0, opacity: frame >= 80 ? 1 : 0 }}>Eight words come too late to be read</p>
    </div>
  );
}
export default function Video() {
  return <Reel width={640} height={360} fps={10} frames={90}><Late /></Reel>;
}`,
    });

    // "Hi" shows for 1 s, enough for one word though not for the seven its clipped span holds.
    const brief = result.findings.filter((one) => one.code === "line_too_brief");
    expect(brief.map((one) => [one.line, one.frames])).toEqual([[9, [80, 89]]]);
  });

  test("occlusion: near-transparent text is not hidden by a faint overlay; an opt-out on a layer under the cover does not excuse the cover", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, Sequence } from "reel";
const text = { position: "absolute", left: 60, top: 70, margin: 0, font: "24px sans-serif" } as const;
const box = { position: "absolute", left: 50, top: 60, width: 200, height: 50 } as const;
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="ghost" frames={10} style={{ background: "#000" }}>
          <p style={{ ...text, color: "rgba(255, 255, 255, 0.01)" }}>Ghost words</p>
          <div style={{ ...box, background: "rgba(255, 255, 255, 0.05)" }} />
        </Clip>
        <Clip name="covered" frames={10} style={{ background: "#000" }}>
          <p style={{ ...text, color: "#fff" }}>Covered words</p>
          <div style={{ ...box, background: "rgba(0, 0, 0, 0.05)" }} data-allow-overlap />
          <div style={{ ...box, background: "#08f" }} />
        </Clip>
      </Sequence>
    </Reel>
  );
}`,
    });

    // The ghost text is too faint to read: low contrast, which it is, not hidden.
    expect(result.findings.map((one) => [one.code, one.clip])).toEqual([
      ["low_contrast", "ghost"],
      ["text_occluded", "covered"],
    ]);
  });

  test("contrast: a gradient clipped to text by its parent, and dark text on a panel the author made important, measure their own colours", async () => {
    const result = await checkFiles({
      "src/styles.css": `.headline { background: linear-gradient(90deg, #fde047, #f97316); -webkit-background-clip: text; background-clip: text; color: transparent; }
.panel { background: white !important; }`,
      "src/video.tsx": `import { Clip, Reel, Sequence } from "reel";
import "./styles.css";
const at = { position: "absolute", left: 100, top: 100, margin: 0, font: "bold 40px sans-serif" } as const;
export default function Video() {
  return (
    <Reel width={640} height={360} fps={10}>
      <Sequence>
        <Clip name="gradient" frames={20} style={{ background: "#111" }}>
          <div className="headline" style={at}><span>Gradient text</span></div>
        </Clip>
        <Clip name="panel" frames={20} style={{ background: "#111" }}>
          <div className="panel" style={{ ...at, padding: 20 }}><span style={{ color: "#000" }}>Dark on white</span></div>
        </Clip>
      </Sequence>
    </Reel>
  );
}`,
    });

    expect(moving(result.findings)).toEqual([]);
  });

  test("a title over one label, then another, is two short overlaps, not one long one; two captions on one line are judged apart", async () => {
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
      <p style={{ ...text, left: 100, top: 120 }}>{frame < 4 ? "First caption" : frame < 8 ? "Second caption" : ""}</p>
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
    const brief = result.findings.filter((one) => one.code === "line_too_brief" && one.line === 10);
    expect(brief.map((one) => one.frames)).toEqual([
      [0, 3],
      [4, 7],
    ]);
  });

  test("dead_stretch: a change on every midpoint between samples is seen; data-hold on text clipped out of sight holds nothing", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, Sequence, useFrame } from "reel";
function Blink() {
  return <div style={{ position: "absolute", inset: 0, background: useFrame() % 6 === 3 ? "#123" : "#000" }} />;
}
export default function Video() {
  return (
    <Reel width={320} height={180} fps={24}>
      <Sequence>
        <Clip name="blink" frames={97}><Blink /></Clip>
        <Clip name="held" frames={106} style={{ background: "#000" }}>
          <div style={{ position: "absolute", left: 100, top: 60, width: 100, height: 30, overflow: "hidden", background: "#222" }}>
            <span data-hold style={{ position: "relative", left: 300, color: "#fff", font: "16px sans-serif" }}>Away</span>
          </div>
        </Clip>
      </Sequence>
    </Reel>
  );
}`,
    });

    // The blink starts black, so frame 0 is empty too; that is not what this tests.
    const stills = result.findings.filter((one) => one.code === "dead_stretch");
    expect(stills.map((one) => one.frames)).toEqual([[97, 202]]);
  });

  test("--scene with --at checks only its frames: a frame elsewhere that throws on the way is not this frame's", async () => {
    const result = await checkFiles(
      {
        "src/video.tsx": `import { Clip, Reel, Sequence, useFrame } from "reel";
function Breaks() {
  if (useFrame() === 1) throw new Error("broken");
  return null;
}
const text = { position: "absolute", left: 100, top: 60, margin: 0, font: "16px sans-serif", color: "#fff" } as const;
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="clean" frames={10} style={{ background: "#000" }}><p style={text}>Fine</p></Clip>
        <Clip name="after" frames={10} style={{ background: "#000" }}><Breaks /></Clip>
      </Sequence>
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

  test("contrast measured again when an element appears outside the text's region", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Reel, useFrame } from "reel";
function Scene() {
  const frame = useFrame();
  return (
    <div style={{ position: "absolute", inset: 0, background: "#000" }}>
      {frame >= 5 ? <div style={{ position: "absolute", left: 0, top: 0, width: 10, height: 10, zIndex: 5 }} /> : null}
      <p style={{ position: "absolute", left: 100, top: 60, margin: 0, font: "16px sans-serif", color: "#444" }}>Grey text</p>
    </div>
  );
}
export default function Video() {
  return <Reel width={320} height={180} fps={10} frames={20}><Scene /></Reel>;
}`,
    });

    expect(result.findings.map((one) => [one.code, one.frames])).toEqual([
      ["low_contrast", [0, 19]],
    ]);
  });

  test("a frame that fails between samples is reported at its frame, and the sweep's findings stand", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, useFrame } from "reel";
function Still() {
  if (useFrame() === 1) throw new Error("frame 1");
  return <p style={{ position: "absolute", margin: 0, left: 60, top: 70, font: "16px sans-serif", color: "#fff" }}>Still</p>;
}
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={42} style={{ background: "#000" }}><Still /></Clip>
    </Reel>
  );
}`,
    });

    // Frame 1 is not sampled; the dead stretch looks there and fails.
    expect(result.sampled).not.toContain(1);
    expect(result.sampled.length).toBeGreaterThan(5);
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        code: "runtime_error",
        frames: [1, 1],
        message: "the page threw: frame 1",
      }),
    );
  });

  test("a camera push-in carries the safe zone: a label it pushes past the zone is not reported; one placed outside, or pushed into the outer 5%, is", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, Sequence, lerp, progress, useFrame } from "reel";
const label = { position: "absolute", margin: 0, font: "40px sans-serif", color: "#fff" } as const;
// Pushes in over 2 s to \`to\`, then holds: the held frames are at rest.
function Camera(props: { to: number; children: React.ReactNode }) {
  const scale = lerp(1, props.to, progress(useFrame(), 0, 60));
  return <div style={{ position: "absolute", inset: 0, scale: String(scale) }}>{props.children}</div>;
}
export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="slow" frames={180} style={{ background: "#123" }}>
          <Camera to={1.03}>
            <p style={{ ...label, left: 200, top: 300 }}>Pushed label</p>
            <p style={{ ...label, right: 200, top: 700 }}>Pushed label</p>
            <p style={{ ...label, left: 150, top: 500 }}>Placed outside</p>
          </Camera>
        </Clip>
        <Clip name="far" frames={180} style={{ background: "#123" }}>
          <Camera to={1.2}>
            <p style={{ ...label, left: 200, top: 500 }}>Pushed too far</p>
          </Camera>
        </Clip>
      </Sequence>
    </Reel>
  );
}`,
    });

    expect(
      result.findings
        .filter((one) => one.code === "outside_safe_zone")
        .map((one) => [one.line, one.frames]),
    ).toEqual([
      [16, [0, 179]],
      [21, [225, 359]],
    ]);
  });

  test("contrast is judged once a fade or colour change holds; a blinking cursor does not excuse settled text beside it", async () => {
    const files = {
      "src/video.tsx": `import { Clip, Reel, lerp, progress, useFrame } from "reel";
function Scene() {
  const frame = useFrame();
  const opacity = progress(frame, 0, 120);
  const grey = Math.round(lerp(0x60, 0x8a, progress(frame, 0, 120)));
  const text = { position: "absolute", margin: 0, left: 400, font: "32px sans-serif" } as const;
  return (
    <>
      <p style={{ ...text, top: 200, color: "#8a8a8a", opacity }}>Accent words that pass</p>
      <p style={{ ...text, top: 400, color: "#707070", opacity }}>Accent words that fail</p>
      <p style={{ ...text, top: 600, color: \`rgb(\${grey}, \${grey}, \${grey})\` }}>Colour that settles</p>
      <p style={{ ...text, top: 800, color: "#707070" }}>Typed words<span style={{ opacity: 0.55 + 0.45 * Math.sin(frame / 3) }}>|</span></p>
    </>
  );
}
export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Clip frames={150} style={{ background: "#000" }}><Scene /></Clip>
    </Reel>
  );
}`,
    };
    const results = await Promise.all([checkFiles(files), checkFiles(files, "--samples", "30")]);

    for (const result of results) {
      expect(
        result.findings
          .filter((one) => one.code === "low_contrast")
          .map((one) => [one.line, one.frames]),
      ).toEqual([
        [12, [0, 149]],
        [10, [120, 149]],
      ]);
    }
    // Two checks, one of every frame, ran 60 s on a CI runner.
  }, 120_000);
});
