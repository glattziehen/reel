import { Clip, Reel, Sequence } from "reel";

// Children from an iterator, which yields them only once.
function* clips() {
  yield (
    <Clip key="only" frames={3} style={{ background: "#08f" }}>
      <div style={{ width: 40, height: 40, background: "#fff" }} />
    </Clip>
  );
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10} frames={3}>
      <Sequence>{clips()}</Sequence>
    </Reel>
  );
}
