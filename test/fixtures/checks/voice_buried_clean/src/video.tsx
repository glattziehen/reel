import { Clip, Reel } from "reel";

// The same voice over the music 12 dB down: the voice leads by about 11 dB.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={180}>
      <Clip frames={180} style={{ background: "#000" }}>
        <audio src="/music.mp3" data-volume="0.25" />
      </Clip>
      <Clip start={15} frames={125}>
        <audio src="/voice.mp3" />
      </Clip>
    </Reel>
  );
}
