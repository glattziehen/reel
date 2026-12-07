import { Clip, Reel, Sequence } from "reel";

// Written by the test: public/quiet.wav is public/loud.wav 14 dB down, as
// two lines recorded at different levels. Both are levelled to −20 LUFS.
// The scene "start" cuts the second line to its first 40 frames.
export default function Video() {
  return (
    <Reel width={160} height={90} fps={30}>
      <Sequence>
        <Clip name="one" frames={130}>
          <audio src="/quiet.wav" data-loudness={-20} />
        </Clip>
        <Clip name="two" frames={130}>
          <audio src="/loud.wav" data-loudness={-20} />
          <Clip name="start" frames={40}>
            <div />
          </Clip>
        </Clip>
      </Sequence>
    </Reel>
  );
}
