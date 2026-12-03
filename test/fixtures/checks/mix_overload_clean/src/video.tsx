import { Clip, Reel } from "reel";

// Two copies of a tone peaking at 0.35 once the mix spreads it to stereo,
// each at volume 1: the sum peaks at 0.71, under the limiter.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={30}>
      <Clip frames={30} style={{ background: "#000" }}>
        <audio src="/tone.wav" data-volume="1" />
        <audio src="/tone.wav" data-volume="1" />
      </Clip>
    </Reel>
  );
}
