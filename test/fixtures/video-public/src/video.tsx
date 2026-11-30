import { Clip, Reel } from "reel";

// public/clip.webm is written by the test: VP9 at 29.97 fps.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={24}>
      <Clip frames={24} style={{ background: "#fff" }}>
        <video
          src="/clip.webm#t=.37"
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
