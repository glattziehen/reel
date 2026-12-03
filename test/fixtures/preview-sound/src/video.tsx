import { Clip, Reel } from "reel";

// The test writes public/tone.wav, 1 s long: from 0.05 s to its end it
// repeats from frame 0, its gain falling from 1 to 0.1 over the 90 frames.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={90}>
      <Clip frames={90}>
        <audio src="/tone.wav#t=0.05" loop data-volume="0:1 90:0.1" />
      </Clip>
    </Reel>
  );
}
