import { Clip, Reel } from "reel";

// A voice line at −17 LUFS over music at −16 LUFS: both at full volume.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={180}>
      <Clip frames={180} style={{ background: "#000" }}>
        <audio src="/music.mp3" />
      </Clip>
      <Clip start={15} frames={125}>
        <audio src="/voice.mp3" />
      </Clip>
    </Reel>
  );
}
