import { Clip, Reel } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip name="outer" frames={20}>
        <Clip name="inner" frames={30}>
          inner
        </Clip>
      </Clip>
    </Reel>
  );
}
