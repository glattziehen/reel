Read this when placing audio, mixing music or cutting to beats.

# Sound

Keep each audio element mounted with fixed properties. Place it in time with a Clip. Use its own src, e.g. `<audio src="/bed.mp3" />`.

A `<video>` or `<audio>` plays from the first frame of its enclosing clip and stops where that clip stops showing. Outside every clip it plays from frame 0 to the end of the video. To start a sound at frame 75, wrap it in `<Clip start={75} frames={…}>`; give the clip at least the sound's length in frames, or it is cut short.

- Trim the source with a media fragment: `#t=4` starts 4 s into the file, `#t=4,9` also stops at 9 s. These are seconds in the file, not frames.
- `data-volume="0.5"` scales a sound's level; it may exceed 1. To change it over time, give `frame:gain` points instead, frames counted from the clip's first frame (from frame 0 outside every clip): `data-volume="0:0 15:1"` fades in over 15 frames. The gain is linear between points and holds before the first and after the last ([Music](#music-fades-ducking-and-loops)).
- `data-loudness={-16}` levels a sound to that integrated loudness in LUFS, measured over what it plays: lines recorded at different levels come out even, with no `ffmpeg loudnorm` step. `data-volume` then scales the levelled sound: `data-loudness={-28} data-volume="0:1 20:0.3"` ducks a bed levelled to −28 LUFS. `npm run -s reel -- audio` shows the gain applied.
- `loop` on an `<audio>` repeats it until its clip stops showing; with `#t=4,9` it repeats that stretch.
- The mix reads only the clip, the `#t=` trim, `data-volume`, `data-loudness`, `data-speed`, `loop` on an `<audio>`, a `<video>`'s `data-hold` and its `muted`: `playbackRate`, styles and an opacity fade do not change what is heard, and `muted` on an `<audio>` does not silence it; use `data-volume="0"`. Footage does not loop: `loop` on a `<video>` is `timeline_invalid`.

## Music: fades, ducking and loops

A music bed usually runs under the whole video: outside every clip, at about 0.6, `loop` when it is shorter than the video, faded out over its last 1–2 s. Here the video is 540 frames (18 s), the music 12 s:

```tsx
// src/video.tsx
import { Clip, Reel, Montage } from "reel";
import footage from "./footage.mp4";

const fill = { width: "100%", height: "100%", objectFit: "cover" } as const;

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <audio src="/music.mp3" loop data-volume="0:0.6 480:0.6 540:0" />
      <Montage>
        <Clip frames={180}>
          <video src={footage} muted style={fill} />
        </Clip>
        <Clip frames={180}>
          <video src={`${footage}#t=3`} muted data-speed="0.5" style={fill} />
        </Clip>
        <Clip frames={180}>
          <video src={footage} muted style={fill} />
        </Clip>
      </Montage>
    </Reel>
  );
}
```

Under a voice, duck the music by about 12 dB (0.6 to 0.15) from 10 frames before the first line starts until the last one ends, and bring it back over 10 frames. With lines of 141 and 156 frames (from `reel audio`) at frames 30 and 181:

```tsx
// src/video.tsx
import { Clip, Reel } from "reel";
import footage from "./footage.mp4";

const fill = { width: "100%", height: "100%", objectFit: "cover" } as const;

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Clip frames={360}>
        <video src={footage} muted data-speed="0.5" style={fill} />
      </Clip>
      <audio src="/music.mp3" loop data-volume="0:0.6 20:0.6 30:0.15 337:0.15 347:0.6" />
      <Clip start={30} frames={141}>
        <audio src="/voice/01.wav" />
      </Clip>
      <Clip start={181} frames={156}>
        <audio src="/voice/02.wav" />
      </Clip>
    </Reel>
  );
}
```

The preview caps gain at 1. The render applies the specified gain.

## Timing to audio

`npm run -s reel -- audio <file> --fps 30 --details` reports a sound's length in frames at the video's fps, its peak, loudness, tempo and beats, each beat as a frame. Substitute the project FPS. Use those numbers instead of guessing:

```sh
npm run -s reel -- audio public/music.mp3 --fps 30 --json
```

The JSON holds `frames` (the frames that hold the whole sound), `peak.frame`, and `beatFrames`, the frames of the beats it detected, which may be empty; `tempo` is there when it can fit a rate to them. To cut on the beat, make each scene's clip span from one chosen beat to the next: with beats at frames 0, 15, 30, 45, …, scenes of 30 frames cut on every second beat. A transition `enter={fade(n)}` starts the incoming clip `n` frames before the previous one ends: to start the transition on a beat, add `n` to the previous clip's `frames`; to finish it on the beat, add `n` to the incoming clip's `frames`. With `whisper-cli` and a model installed, the JSON also has `words`, each with its first and last frame, for captions; `npm run -s reel -- doctor` reports whether it is installed.

`npm run -s reel -- audio` without a file measures the video's own mix instead: each track's loudness, each scene's level, a voice's lead over music, limiter cuts and silences ([voiceover.md](voiceover.md#check-the-mix)).
