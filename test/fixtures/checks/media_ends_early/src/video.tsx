import { Clip, Reel, Sequence } from "reel";
// Written by the test: one second of footage, and half a second of tone in public/.
import clip from "./clip.mp4";

const fill = { position: "absolute", inset: 0, width: "100%", height: "100%" } as const;

// Clips of 10 frames at 10 fps. Only `bad` runs out early: a sound that ends
// before its clip is no defect.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="bad" frames={10}>
          <video src={`${clip}#t=0.5`} muted style={fill} /> {/* expect */}
        </Clip>
        <Clip name="clean" frames={10}>
          <video src={clip} muted style={fill} />
        </Clip>
        <Clip name="held" frames={10}>
          <video src={`${clip}#t=0.5`} muted data-hold style={fill} />
        </Clip>
        <Clip name="fitted" frames={10}>
          <video src={`${clip}#t=0.5,0.9`} muted data-speed="fit" style={fill} />
        </Clip>
        <Clip name="short sound" frames={10}>
          <audio src="/tone.wav" />
        </Clip>
      </Sequence>
      <p
        style={{
          position: "absolute",
          margin: 0,
          left: 60,
          top: 80,
          color: "#fff",
          font: "16px sans-serif",
        }}
      >
        Footage
      </p>
    </Reel>
  );
}
