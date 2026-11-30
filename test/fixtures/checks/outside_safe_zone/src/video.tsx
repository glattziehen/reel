import { Clip, Reel, Sequence } from "reel";

// Clips of 10 frames at 10 fps, so "bad" shows on frames 0–9. Each clip
// holds one case; only the element marked "expect" may be reported.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, left: 60, top: 70 } as const;

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="bad" frames={10} style={page}>
          <p /* expect */ style={{ ...text, left: 8 }}>Near edge</p>
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <p style={{ ...text, left: 60 }}>Near edge</p>
        </Clip>
        <Clip name="allowed" frames={10} style={page}>
          <p style={{ ...text, left: 8 }} data-allow-overflow>
            Near edge
          </p>
        </Clip>
      </Sequence>
    </Reel>
  );
}
