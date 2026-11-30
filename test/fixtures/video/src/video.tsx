import { Clip, Reel, Sequence } from "reel";
// Written by the test: frames of variable rate, timestamps from 1.5 s.
import vfr from "./vfr.mp4";

const fill = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  objectFit: "fill",
} as const;

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip style={{ background: "#fff" }}>
        <Sequence>
          <Clip name="blank" frames={5} />
          <Clip name="footage" frames={25}>
            <Clip start={3} frames={22}>
              <video src={`${vfr}#t=0.45`} muted style={fill} />
            </Clip>
          </Clip>
        </Sequence>
      </Clip>
    </Reel>
  );
}
