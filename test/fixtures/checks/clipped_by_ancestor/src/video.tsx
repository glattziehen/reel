import { Clip, Reel, Sequence } from "reel";

// Clips of 10 frames at 10 fps, so "bad" shows on frames 0–9. Each clip
// holds one case; only the element marked "expect" may be reported.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const mask = { position: "absolute", left: 60, top: 60, width: 200, overflow: "hidden" } as const;

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="bad" frames={10} style={page}>
          <div style={{ ...mask, height: 10 }}>
            <p /* expect */ style={{ margin: 0 }}>Cut text</p>
          </div>
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <div style={{ ...mask, height: 30 }}>
            <p style={{ margin: 0 }}>Cut text</p>
          </div>
        </Clip>
        <Clip name="allowed" frames={10} style={page}>
          <div style={{ ...mask, height: 10 }} data-allow-overflow>
            <p style={{ margin: 0 }}>Cut text</p>
          </div>
        </Clip>
      </Sequence>
    </Reel>
  );
}
