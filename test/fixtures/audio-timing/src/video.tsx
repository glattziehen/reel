import { Clip, Reel } from "reel";
// Written by the test: a 2 s tone in public/, and long.mov, 1 s of picture with 3 s of tone.
import long from "./long.mov";

// 0–4 s: the 2 s tone at half speed, to its end. 4–7 s: long.mov held after its picture's 1 s.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={40} style={{ background: "#fff" }}>
        <audio src="/tone.wav" data-speed="0.5" />
      </Clip>
      <Clip start={40} frames={30}>
        <video src={long} data-hold style={{ width: "100%", height: "100%" }} />
      </Clip>
    </Reel>
  );
}
