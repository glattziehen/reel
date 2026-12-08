import { Clip, Reel, Montage, lerp, progress, useFrame } from "reel";

// At 10 fps: bad 0–59 shows nothing changing for 6 s; clean 60–79 moves;
// allowed 80–139 is held on purpose. Under 15 s, so not silent_film.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, left: 60, top: 80 } as const;

function Moving() {
  const x = lerp(0, 40, progress(useFrame(), 0, 20));
  return <p style={{ ...text, translate: `${x}px 0` }}>Moving along</p>;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip name="bad" frames={60} style={page}>
          <p style={text}>Still</p>
        </Clip>
        <Clip name="clean" frames={20} style={page}>
          <Moving />
        </Clip>
        <Clip name="allowed" frames={60} style={page} data-hold>
          <p style={text}>Still</p>
        </Clip>
      </Montage>
    </Reel>
  );
}
