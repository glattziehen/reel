import { Clip, Reel, fade } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={10} enter={fade(5)}>
        alone
      </Clip>
    </Reel>
  );
}
