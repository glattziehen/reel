import { Clip, Reel } from "reel";

// 16 s, longer than a video may run without sound. It has an <audio>.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={160} style={{ background: "#000", color: "#fff", font: "16px sans-serif" }}>
        <p style={{ position: "absolute", margin: 0, left: 60, top: 80 }}>Sixteen seconds</p>
        <audio src="/tone.wav" />
      </Clip>
    </Reel>
  );
}
