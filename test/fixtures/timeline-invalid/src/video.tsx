import { Clip, Reel, Sequence } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip frames={10}>one</Clip>
        <Clip frames={10} start={5}>
          two
        </Clip>
      </Sequence>
    </Reel>
  );
}
