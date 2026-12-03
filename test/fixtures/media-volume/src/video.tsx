import { Clip, Reel } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={20}>
        {/* Frames must rise. */}
        <audio src="/music.wav" data-volume="0:1 15:1 10:0" />
      </Clip>
    </Reel>
  );
}
