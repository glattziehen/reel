import { Clip, Reel } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={120}>
      <Clip start={15} frames={90}>
        <audio src="/effect.wav" />
      </Clip>
      <audio src="/music.wav" />
    </Reel>
  );
}
