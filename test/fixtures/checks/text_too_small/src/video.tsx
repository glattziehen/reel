import { Clip, Reel, Montage } from "reel";

// Clips of 10 frames at 10 fps, so "bad" shows on frames 0–9. Each clip
// holds one case; only the element marked "expect" may be reported. The
// minimum is 0.018 × 180 = 3.24 px.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, left: 60, top: 70 } as const;

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip name="bad" frames={10} style={page}>
          <p /* expect */ style={{ ...text, fontSize: 12, scale: 0.2 }}>Tiny print</p>
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <p style={{ ...text, fontSize: 12 }}>Tiny print</p>
        </Clip>
        <Clip name="label" frames={10} style={page}>
          {/* A chart tick or code label: 20 px at 1080. */}
          <p style={{ ...text, fontSize: 12, scale: 0.3 }}>Small label</p>
        </Clip>
      </Montage>
    </Reel>
  );
}
