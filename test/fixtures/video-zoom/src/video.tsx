import { Reel, progress, useFrame, zoom } from "reel";
// Written by the test: 640×360, blue with a yellow bottom-right quarter.
import clip from "./clip.mp4";

// Frame 0 shows the whole frame, frame 2 the yellow quarter, frame 1 half way.
export default function Video() {
  const p = progress(useFrame(), 0, 2);
  return (
    <Reel width={320} height={180} fps={10} frames={3}>
      <video
        src={clip}
        muted
        style={{ width: "100%", height: "100%", objectViewBox: zoom([320, 180, 320, 180], p) }}
      />
    </Reel>
  );
}
