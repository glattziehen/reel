import { Clip, Reel, Sequence } from "reel";

// The test writes src/clean.mp4 and a src/partial.mp4 cut short, as a
// screen capture still being written.
const fill = { width: "100%", height: "100%" } as const;

export default function Video() {
  return (
    <Reel width={320} height={180} fps={30}>
      <Sequence>
        <Clip name="clean" frames={10}>
          <video src="src/clean.mp4" muted style={fill} />
        </Clip>
        <Clip name="partial" frames={10}>
          <video src="src/partial.mp4" style={fill} />
        </Clip>
      </Sequence>
    </Reel>
  );
}
