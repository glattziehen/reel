import { Clip, Reel, useFrame } from "reel";
// Written by the test: 2:1 frames.
import wide from "./wide.mp4";

function Moving() {
  const frame = useFrame();
  return (
    <video
      src={wide}
      muted
      style={{
        position: "absolute",
        left: 20,
        top: 20,
        width: 100,
        height: 100,
        objectFit: "cover",
        borderRadius: "50%",
        translate: `${frame * 10}px 0`,
      }}
    />
  );
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={10} style={{ background: "#fff" }}>
        <Moving />
      </Clip>
    </Reel>
  );
}
