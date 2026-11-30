import { Clip, Reel } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={5}>
        <audio src="/click.wav#t=soon" />
      </Clip>
    </Reel>
  );
}
