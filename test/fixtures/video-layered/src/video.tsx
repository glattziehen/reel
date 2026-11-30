import { Clip, Reel } from "reel";
// Written by the test: one second of 64×36 frames.
import clip from "./clip.mp4";
import "./styles.css";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={3} style={{ background: "#fff" }}>
        <video src={clip} muted style={{ left: 20 }} />
        <video className="late" src={`${clip}#t=5`} muted style={{ left: 160 }} />
        <video className="blank" src={clip} muted style={{ left: 280 }} />
      </Clip>
    </Reel>
  );
}
