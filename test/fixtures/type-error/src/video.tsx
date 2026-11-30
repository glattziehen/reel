import { Clip, Reel } from "reel";

// Renders as intended; only its types are wrong.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip name={42} frames={10} style={{ background: "#000" }}>
        <p style={{ color: "#fff", margin: 40, font: "16px sans-serif" }}>Typed</p>
      </Clip>
    </Reel>
  );
}
