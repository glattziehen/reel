import { Clip, Reel } from "reel";

// public/clip.avi is written by the test: MPEG-4 Part 2 with B-frames, whose
// packets in AVI carry no timestamps.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={20} style={{ background: "#fff" }}>
        <video
          src="/clip.avi"
          muted
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "fill",
          }}
        />
      </Clip>
    </Reel>
  );
}
