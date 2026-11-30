import { Clip, Reel } from "reel";
// Written by the test. mute.mp4 has no sound; empty.wav no samples;
// late.mov a click at 0, its sound starting 0.4 s into the file.
import empty from "./empty.wav";
import late from "./late.mov";
import mute from "./mute.mp4";

export default function Video() {
  return (
    <Reel width={160} height={90} fps={10}>
      <Clip frames={10}>
        <audio src="/gone.wav" />
        <audio src={empty} />
        <video src={mute} style={{ display: "none" }} />
        <video src={late} style={{ display: "none" }} />
        <audio src="https://example.com/music.mp3" />
        {/* A WAV whose codec tag FFmpeg does not know: it has packets, but no sound. */}
        <audio src="/odd.wav" />
        {/* Clicks at 0.227 s and 0.6 s, in MP3, whose decoder is not exact right after a seek. */}
        <audio src="/clicks.mp3" />
        {/* What a ?inline import gives: the file's bytes, not a file. */}
        <audio src="data:audio/wav;base64,UklGRg==" />
      </Clip>
    </Reel>
  );
}
