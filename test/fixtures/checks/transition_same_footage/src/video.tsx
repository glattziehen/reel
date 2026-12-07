import { Clip, Reel, Sequence, fade } from "reel";
// Written by the test: three seconds of footage each.
import recording from "./recording.mp4";
import other from "./other.mp4";

const fill = { position: "absolute", inset: 0, width: "100%", height: "100%" } as const;

// Clips of 10 frames at 10 fps. `blend` and `held` fade between two moments
// of one file, `held` over a picture that `data-hold` keeps; `cut` joins the
// same file without a transition, `other` fades from another file, `late`
// shows the file only after its fade, and `ran-out` enters after the
// picture before it ran out.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="start" frames={10}>
          <video src={`${recording}#t=0`} muted style={fill} />
        </Clip>
        <Clip /* expect */ name="blend" frames={10} enter={fade(4)}>
          <video src={`${recording}#t=1`} muted style={fill} />
        </Clip>
        <Clip name="cut" frames={10}>
          <video src={`${recording}#t=2`} muted style={fill} />
        </Clip>
        <Clip name="other" frames={10} enter={fade(4)}>
          <video src={other} muted style={fill} />
        </Clip>
        <Clip name="before" frames={10}>
          <video src={`${recording}#t=0`} muted style={fill} />
        </Clip>
        <Clip name="late" frames={10} enter={fade(4)}>
          <Clip start={5} frames={5}>
            <video src={`${recording}#t=1`} muted style={fill} />
          </Clip>
        </Clip>
        <Clip name="short" frames={10}>
          <video src={`${recording}#t=0,0.5`} muted style={fill} />
        </Clip>
        <Clip name="ran-out" frames={10} enter={fade(4)}>
          <video src={`${recording}#t=1`} muted style={fill} />
        </Clip>
        <Clip name="still" frames={10}>
          <video src={`${recording}#t=0,0.5`} muted data-hold style={fill} />
        </Clip>
        <Clip /* expect */ name="held" frames={10} enter={fade(4)}>
          <video src={`${recording}#t=1`} muted style={fill} />
        </Clip>
      </Sequence>
    </Reel>
  );
}
