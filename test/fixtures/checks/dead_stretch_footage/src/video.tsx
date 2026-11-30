import { Clip, Reel, Sequence } from "reel";
// Written by the test: still.mp4, 5 s of one grey; moving.mp4, 1 s, a new colour every frame.
import moving from "./moving.mp4";
import still from "./still.mp4";

const fill = { position: "absolute", inset: 0, width: "100%", height: "100%" } as const;

// Clips of 40 frames at 10 fps. `playing` shows footage that never changes
// for 4 s: data-hold on it holds nothing yet, so it is a dead stretch.
// `held` plays 0.5 s, then holds its picture for 3.5 s on purpose.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="playing" frames={40}>
          <video src={still} muted data-hold style={fill} />
        </Clip>
        <Clip name="held" frames={40}>
          <video src={`${moving}#t=0,0.5`} muted data-hold style={fill} />
        </Clip>
      </Sequence>
    </Reel>
  );
}
