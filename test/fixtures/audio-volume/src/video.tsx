import { Clip, Reel } from "reel";
// Written by the test. tone.wav: 2 s of 440 Hz. click.wav: 0.5 s, a click
// 0.1 s in. clicks.wav: clicks at 0 and 0.8 s.
import click from "./click.wav";
import clicks from "./clicks.wav";
import tone from "./tone.wav";

export default function Video() {
  return (
    <Reel width={160} height={90} fps={20} frames={120}>
      <Clip frames={40}>
        {/* In over 1 s, held for 0.5 s, out over the last 0.5 s. */}
        <audio src={tone} data-volume="0:0 20:1 30:1 40:0" />
      </Clip>
      <Clip start={40} frames={40}>
        {/* The whole file repeats: clicks at 2.1, 2.6, 3.1 and 3.6 s. */}
        <audio src={click} loop />
      </Clip>
      <Clip start={80} frames={40}>
        {/* 0.6 to 1.1 s of the file repeats, its click 0.2 s in: 4.2, 4.7, 5.2 and 5.7 s. */}
        <audio src={`${clicks}#t=0.6,1.1`} loop data-volume="0.8" />
      </Clip>
    </Reel>
  );
}
