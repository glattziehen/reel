import { Clip, Reel, Sequence } from "reel";

// Clips of 10 frames at 10 fps, so "bad" shows on frames 0–9. Each clip
// holds one case; only the element marked "expect" may be reported.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const box = { position: "absolute", left: 60, top: 60, height: 24, whiteSpace: "nowrap" } as const;

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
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
      </Sequence>
    </Reel>
  );
}
