import { Clip, Reel } from "reel";

// The title is on screen from frame 0.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={20} style={{ background: "#000", color: "#fff", font: "16px sans-serif" }}>
        <p style={{ position: "absolute", margin: 0, left: 60, top: 80 }}>First frame</p>
      </Clip>
    </Reel>
  );
}
