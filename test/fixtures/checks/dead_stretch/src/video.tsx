import { Clip, Reel, Sequence, lerp, progress, useFrame } from "reel";

// Clips of 40 frames at 10 fps: bad 0–39 shows nothing changing for 4 s;
// clean 40–79 moves; allowed 80–119 is held on purpose.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, left: 60, top: 80 } as const;

function Moving() {
  const x = lerp(0, 40, progress(useFrame(), 0, 40));
  return <p style={{ ...text, translate: `${x}px 0` }}>Moving along</p>;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="bad" frames={40} style={page}>
          <p style={text}>Still</p>
        </Clip>
        <Clip name="clean" frames={40} style={page}>
          <Moving />
        </Clip>
        <Clip name="allowed" frames={40} style={page} data-hold>
          <p style={text}>Still</p>
        </Clip>
      </Sequence>
    </Reel>
  );
}
