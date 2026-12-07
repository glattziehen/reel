import { Clip, Reel } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={20}>
        {/* A loudness is LUFS, at most 0. */}
        <audio src="/music.wav" data-loudness="loud" />
      </Clip>
    </Reel>
  );
}
