import { Clip, Reel, progress, useFrame } from "reel";

// The title fades in from nothing: frame 0 is all black.
function Title() {
  const frame = useFrame();
  return (
    <p
      style={{ position: "absolute", margin: 0, left: 60, top: 80, opacity: progress(frame, 0, 5) }}
    >
      First frame
    </p>
  );
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={20} style={{ background: "#000", color: "#fff", font: "16px sans-serif" }}>
        <Title />
      </Clip>
    </Reel>
  );
}
