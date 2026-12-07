import { Clip, Reel, Sequence } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip name="part">
        <Sequence></Sequence>
      </Clip>
    </Reel>
  );
}
