import { Clip, Reel } from "reel";
// Written by the test: one second of 64×36 frames.
import clip from "./clip.mp4";

// The fragment starts past the source's end, so the video never has a frame to show.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={5} style={{ background: "#fff" }}>
        <div style={{ display: "flex", alignItems: "flex-start" }}>
          <video src={`${clip}#t=5`} muted />
          <i style={{ display: "block", width: 10, height: 10, background: "#f00" }} />
        </div>
      </Clip>
    </Reel>
  );
}
