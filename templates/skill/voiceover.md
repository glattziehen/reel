Read this when timing scenes to a recording or transcribing speech for captions.

# Time scenes to speech

Use the video's FPS, even in a bare project. This works before the video compiles.

```sh
npm run -s reel -- audio public/voice/*.wav --fps 30 --write src/voice --require-words
```

This writes one JSON file per recording, e.g. `src/voice/01.json`. All files must analyse successfully before any replacement. Use a dedicated directory. Import the JSON and regenerate after changing the audio or FPS. Check the transcript with `audio public/voice/01.wav --fps 30 --details`. Correct misheard words in the JSON before using them.

For whole-line timing only, omit `--require-words` and use `line.frames`. For word cues and captions, keep it so missing speech leaves existing transcripts intact.

## Word timings

If the file contains speech but has no words, run `npm run -s reel -- doctor` to check whisper.cpp and its model. Install both into `~/.cache/whisper.cpp`, where reel finds them without a `PATH` or environment change. It skips what exists; building needs `cmake` and a C++ compiler:

```sh
dir="${XDG_CACHE_HOME:-$HOME/.cache}/whisper.cpp"
mkdir -p "$dir"
if ! command -v whisper-cli > /dev/null && [ ! -x "$dir/whisper-cli" ]; then
  if command -v brew > /dev/null; then brew install whisper-cpp
  else
    { [ -d "$dir/v1.9.6" ] || git clone -q --depth 1 --branch v1.9.6 https://github.com/ggml-org/whisper.cpp "$dir/v1.9.6" 2> "$dir/build.log"; } &&
      cmake -S "$dir/v1.9.6" -B "$dir/v1.9.6/build" -DCMAKE_BUILD_TYPE=Release >> "$dir/build.log" 2>&1 &&
      cmake --build "$dir/v1.9.6/build" -j --target whisper-cli >> "$dir/build.log" 2>&1 &&
      ln -sf "$dir/v1.9.6/build/bin/whisper-cli" "$dir/whisper-cli"
  fi
fi
[ -f "$dir/model.bin" ] || { curl -fsSL -o "$dir/model.part" https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin && mv "$dir/model.part" "$dir/model.bin"; }
npm run -s reel -- doctor
```

`ggml-base.bin` (148 MB) hears any language; for English only, `ggml-base.en.bin` is more accurate. If the build fails, read `$dir/build.log`. If you cannot install, cue on whole lines instead: start a new audio file where an element should appear and place the element by that line's clip.

## Scene timing

Each scene lasts its line plus a pause before and after it, so a scene grows and shrinks with its line. `cue(line, "word")` is the frame of the line's audio on which that word starts, so an element appears as the word is spoken. The word is matched ignoring case and punctuation; a phrase (`"next one"`) or a count (`cue(line, "one", 2)`, the second "one") picks between repeats. A word the transcript does not hold fails the video with `timeline_invalid`, quoting what it does hold.

```tsx
// src/video.tsx
import { Clip, Reel, Montage, appear, cue, fade, useFrame } from "reel";
import costs from "./voice/01.json";
import remedy from "./voice/02.json";

// The silence before each line and after it: 0.3 s and 0.9 s at 30 fps. The
// pause after is longer than the fade (18 frames), so two lines never overlap.
const LEAD = 9;
const TAIL = 27;

function Scene({ heading, detail, at }: { heading: string; detail: string; at: number }) {
  const frame = useFrame();
  return (
    <div style={{ height: "100%", display: "grid", placeContent: "center", gap: 32, textAlign: "center", background: "#0f172a", color: "white" }}>
      <h1 style={{ ...appear(frame), fontSize: 140, margin: 0 }}>{heading}</h1>
      <p style={{ ...appear(frame - at), fontSize: 64, margin: 0 }}>{detail}</p>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Montage>
        <Clip name="costs" frames={LEAD + costs.frames + TAIL}>
          <Clip start={LEAD} frames={costs.frames}>
            <audio src="/voice/01.wav" data-loudness={-16} />
          </Clip>
          <Scene heading="Costs" detail="Up 12% a year" at={LEAD + cue(costs, "rise")} />
        </Clip>
        <Clip name="remedy" frames={LEAD + remedy.frames + TAIL} enter={fade()}>
          <Clip start={LEAD} frames={remedy.frames}>
            <audio src="/voice/02.wav" data-loudness={-16} />
          </Clip>
          <Scene heading="One switch" detail="Costs stop rising" at={LEAD + cue(remedy, "stop")} />
        </Clip>
      </Montage>
    </Reel>
  );
}
```

`data-loudness={-16}` brings every line to −16 LUFS in the mix, however loud it was recorded, so lines match without editing the files. `cue` counts from the line's start, which is `LEAD` frames into its scene: add `LEAD` for a frame of the scene. `appear(frame - at)` starts the entrance 0.2 s before the word, so it is already moving as the word starts. A caption of the line goes in the clip with its `<audio>`, which shows exactly while the line plays; for word-by-word captions read [captions.md](captions.md). A caption is subject to the read-time check (`line_too_brief`): a short line spoken quickly can be too brief, so give its clip some of the `TAIL`, or split the line. Duck music under the lines with `data-volume` points ([music.md](music.md)). Footage that must last as long as a line is timed in [media.md](media.md#timing-footage).

## Check the mix

Run `npm run -s reel -- audio` with music or effects under the voice. Aim for a voice lead of at least 10 dB in each scene. Start with `data-loudness={-28}` on the music and -16 on speech. Check the measured lead and lower competing tracks as needed. Below 6 dB, `voice_buried` suggests gains. Lines shorter than 1.5 s escape this check.
