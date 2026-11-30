import { Clip, Reel, Sequence, wipe } from "reel";

// "in" wipes over "out" on frames 20-29: on frame 20 it is entirely clipped.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="out" frames={30}>
          <div style={{ position: "absolute", inset: 0, background: "#dc2626" }} />
          <div style={{ display: "contents" }}>
            <span style={{ position: "absolute", top: 10, left: 10 }}>Visible</span>
            <span>Boxless parent</span>
          </div>
        </Clip>
        <Clip name="in" frames={30} enter={wipe(10)}>
          <p style={{ margin: 0, padding: 20, background: "#2563eb" }}>Wiped in</p>
        </Clip>
      </Sequence>
    </Reel>
  );
}
