import { Clip, Reel, Montage, lerp, progress, useFrame } from "reel";

// Clips of 10 frames at 10 fps, so "bad" shows on frames 0–9. Each clip
// holds one case; only the element marked "expect" may be reported.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const box = { position: "absolute", left: 60, top: 60, height: 24, whiteSpace: "nowrap" } as const;

/** Scrolls left inside a padded bar that clips it, for the clip's 10 frames. */
function Marquee() {
  const x = lerp(0, -120, progress(useFrame(), 0, 10));
  return (
    <div style={{ ...box, width: 200, padding: "0 10px", overflow: "hidden" }}>
      <div style={{ translate: `${x}px 0` }}>Rate news</div>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip name="bad" frames={10} style={page}>
          <div /* expect */ style={{ ...box, width: 60 }}>Overflowing words</div>
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <div style={{ ...box, width: 200 }}>Overflowing words</div>
        </Clip>
        <Clip name="fit" frames={10} style={page}>
          {/* The defect's twin: the text shrinks until it fits. */}
          <div style={{ ...box, width: 60 }} data-fit>
            Overflowing words
          </div>
        </Clip>
        <Clip name="allowed" frames={10} style={page}>
          <div style={{ ...box, width: 60 }} data-allow-overflow>
            Overflowing words
          </div>
        </Clip>
        <Clip name="contents" frames={10} style={page}>
          {/* A wrapper without a box: its parent lays out the text. */}
          <div style={{ display: "grid", placeContent: "center", position: "absolute", inset: 0 }}>
            <div style={{ display: "contents" }}>
              <span>Inline words</span>
            </div>
          </div>
        </Clip>
        <Clip name="italic" frames={10} style={page}>
          {/* A box sized to its text: the italic's ink overhangs it, its letters do not. */}
          <div style={{ display: "grid", placeItems: "center", position: "absolute", inset: 0 }}>
            <h1 style={{ margin: 0, font: "italic 700 60px serif" }}>Off</h1>
          </div>
        </Clip>
        <Clip name="marquee" frames={10} style={page}>
          <Marquee />
        </Clip>
        <Clip name="emphasis" frames={10} style={page}>
          {/* A word scaled up for emphasis: its transform, not layout, places it. */}
          <p style={{ position: "absolute", left: 60, top: 60, margin: 0 }}>
            Go{" "}
            <span style={{ display: "inline-block", scale: "1.6" }}>
              <b>fast</b>
            </span>
          </p>
        </Clip>
        <Clip name="badge" frames={10} style={page}>
          {/* A badge nudged up with position: relative, out of its line's box. */}
          <p style={{ position: "absolute", left: 60, top: 60, margin: 0 }}>
            Alerts <span style={{ position: "relative", top: -12, fontSize: 10 }}>9+</span>
          </p>
        </Clip>
        <Clip name="ellipsis" frames={10} style={page}>
          <div style={{ ...box, width: 60, overflow: "hidden", textOverflow: "ellipsis" }}>
            Overflowing words
          </div>
        </Clip>
      </Montage>
    </Reel>
  );
}
