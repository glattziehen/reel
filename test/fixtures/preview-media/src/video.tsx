import { Clip, Reel } from "reel";

// The test writes public/clip.webm and public/tone.wav. The footage is
// muted, so only the tone is in the mix: from frame 15, half a second into
// the file.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={90}>
      <Clip name="footage" frames={90}>
        <video src="/clip.webm" muted style={{ width: "100%", height: "100%" }} />
      </Clip>
      <Clip name="sound" start={15} frames={60}>
        <audio src="/tone.wav#t=0.5" />
      </Clip>
    </Reel>
  );
}
