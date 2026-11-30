import { Clip, Reel, Sequence } from "reel";
// Written by the test: 3 s at 10 fps, each frame its own colour, with clicks.
import clip from "./clip.mov";

const fill = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  objectFit: "fill",
} as const;

// Hold at a fragment's end, double speed, fit, hold at the file's end, and
// no hold: one each, back to back.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip style={{ background: "#fff" }}>
        <Sequence>
          <Clip frames={10}>
            <video src={`${clip}#t=0,0.5`} data-hold style={fill} />
          </Clip>
          <Clip frames={5}>
            <video src={`${clip}#t=0.5`} data-speed="2" style={fill} />
          </Clip>
          <Clip frames={5}>
            <video src={`${clip}#t=1.5,2.5`} data-speed="fit" style={fill} />
          </Clip>
          <Clip frames={8}>
            <video src={`${clip}#t=2.5`} data-hold style={fill} />
          </Clip>
          <Clip frames={4}>
            <video src={`${clip}#t=2.8`} style={fill} />
          </Clip>
        </Sequence>
      </Clip>
    </Reel>
  );
}
