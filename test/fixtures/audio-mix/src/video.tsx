import { Clip, Reel, Sequence } from "reel";
// Written by the test. click.wav: a click 0.1 s in. clicks.wav: clicks at 0
// and 0.8 s. talk.mov: a click in its sound at 1 s.
import click from "./click.wav";
import clicks from "./clicks.wav";
import talk from "./talk.mov";

// Its clicks.wav starts at the clip's frame 10, 0.5 s in; the click at
// 0.8 s into the file falls after the clip's end.
function Half() {
  return (
    <Clip start={10} frames={10}>
      <audio src={clicks} data-volume="0.5" />
    </Clip>
  );
}

export default function Video() {
  return (
    <Reel width={160} height={90} fps={20} frames={60}>
      <Clip frames={10}>
        {/* Only the click at 0.8 s, 0.1 s in: the second ends before it. */}
        <audio src={`${clicks}#t=0.7,0.9`} />
        <audio src={`${clicks}#t=0.5,0.75`} />
        {/* Its click at 1 s is not heard. */}
        <video src={talk} muted style={{ display: "none" }} />
      </Clip>
      <Clip start={5} frames={20}>
        <audio src={click} />
      </Clip>
      <Clip start={4} frames={20}>
        <video src={`${talk}#t=0.5`} style={{ display: "none" }} />
      </Clip>
      <Clip start={40} frames={20}>
        {/* A click 0.8 s into its samples, after a 40 ms gap in its timestamps. */}
        {/* Relative, as a path in public/ may be written. */}
        <audio src="gap.mkv" />
      </Clip>
      <Sequence>
        <Clip name="a" frames={20} />
        <Clip name="b1" frames={20}>
          <Half />
        </Clip>
        <Clip name="b2" frames={20}>
          <Half />
        </Clip>
      </Sequence>
    </Reel>
  );
}
