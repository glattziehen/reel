import { Clip, Reel, Sequence, useFrame } from "reel";

// Clips of 20 frames at 10 fps: clean 0–19, bad 20–39. The bad text shows
// on frames 25–27 only, too short for three words.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, left: 60, top: 80 } as const;

function Flash() {
  const frame = useFrame();
  return (
    <p /* expect */ style={{ ...text, opacity: frame >= 5 && frame < 8 ? 1 : 0 }}>
      Three short words
    </p>
  );
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="clean" frames={20} style={page}>
          <p style={text}>Three short words</p>
        </Clip>
        <Clip name="bad" frames={20} style={page}>
          <Flash />
        </Clip>
      </Sequence>
    </Reel>
  );
}
