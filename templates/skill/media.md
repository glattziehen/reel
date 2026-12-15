Read this when the video uses images, footage (such as a screen recording to time against narration) or audio files, or must be timed to music.

# Media

Images, footage and sound are the standard `<img>`, `<video>` and `<audio>` elements. Use only files the user gives you, or assets a topic tells you how to fetch ([sound-effects.md](sound-effects.md), [voiceover.md](voiceover.md), [icons.md](icons.md), [fonts.md](fonts.md)). Copy each file into the project: the render cannot reach the network, so a URL to another host is `external_url` (in source) or `network_request_blocked` (at run time).

Refer to a file either way:

- Import it from `src/`: `import photo from "./photo.jpg"`, then `src={photo}`.
- Put it in `public/` and write its path: `public/music.mp3` is `src="/music.mp3"`.

A path that names no file is `missing_file`. Set the file as the tag's own `src`: reel reads no `<source>` children, and with only those the tag is `timeline_invalid`; and audio or video imported inline (`?inline`, a `data:` URL) is `media_unreadable`.

```tsx
// src/video.tsx
import { Clip, Reel, Montage, fade } from "reel";
import footage from "./footage.mp4";
import "./styles.css";

const fill = { width: "100%", height: "100%", objectFit: "cover" } as const;

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <audio src="/music.mp3" data-volume="0.6" />
      <Montage>
        <Clip name="photo" frames={90}>
          <img src="/photo.jpg" style={fill} />
        </Clip>
        <Clip name="footage" frames={120} enter={fade()}>
          <video src={`${footage}#t=1,5`} muted style={fill} />
        </Clip>
      </Montage>
      <Clip start={75} frames={30}>
        <audio src="/whoosh.mp3" />
      </Clip>
    </Reel>
  );
}
```

## Placing sound and footage

A `<video>` or `<audio>` plays from the first frame of its enclosing clip and stops where that clip stops showing. Outside every clip it plays from frame 0 to the end of the video. To start a sound at frame 75, wrap it in `<Clip start={75} frames={…}>`; give the clip at least the sound's length in frames, or it is cut short.

- Trim the source with a media fragment: `#t=4` starts 4 s into the file, `#t=4,9` also stops at 9 s. These are seconds in the file, not frames.
- `data-volume="0.5"` scales a sound's level; it may exceed 1. To change it over time, give `frame:gain` points instead, frames counted from the clip's first frame (from frame 0 outside every clip): `data-volume="0:0 15:1"` fades in over 15 frames. The gain is linear between points and holds before the first and after the last ([Music](#music-fades-ducking-and-loops)).
- `data-loudness={-16}` levels a sound to that integrated loudness in LUFS, measured over what it plays: lines recorded at different levels come out even, with no `ffmpeg loudnorm` step. `data-volume` then scales the levelled sound: `data-loudness={-28} data-volume="0:1 20:0.3"` ducks a bed levelled to −28 LUFS. `npm run -s reel -- audio` shows the gain applied.
- `loop` on an `<audio>` repeats it until its clip stops showing; with `#t=4,9` it repeats that stretch.
- The mix reads only the clip, the `#t=` trim, `data-volume`, `data-loudness`, `data-speed`, `loop` on an `<audio>`, a `<video>`'s `data-hold` and its `muted`: `playbackRate`, styles and an opacity fade do not change what is heard, and `muted` on an `<audio>` does not silence it; use `data-volume="0"`. Footage does not loop: `loop` on a `<video>` is `timeline_invalid`.
- A `<video>` is heard unless it has `muted`. Footage without a sound track must have `muted`, or `reel check` reports `media_unreadable`.
- Footage that runs out before its clip ends is `media_ends_early`: after its end the `<video>` paints nothing (its box stays). Hold, fit or shorten it ([Timing footage](#timing-footage)). A sound that ends before its clip is silent after it, which is fine. `object-fit`, transforms, filters and styles computed from the frame apply as usual.
- Render every `<video>` and `<audio>` on every frame with fixed `src`, `muted`, `data-volume`, `data-loudness`, `data-speed`, `loop` and, on a `<video>`, `data-hold`; place it in time with its clip. reel reads them once, when the video loads, so one that appears, changes or disappears later (`{frame > 30 && <audio …/>}`) is `media_added_late`.
- reel shows each video frame and mixes the audio itself, so `autoPlay`, `.play()`, `.pause()` and writing `currentTime` do nothing useful and are `media_playback_call`.
- A video longer than 15 s with no `<audio>` and no unmuted `<video>` gets the `silent_film` note; it implies no change.

## Timing footage

Times inside a file are seconds (`#t=`, `reel frames <file>`); times on the timeline are frames.

- **Look first.** `npm run -s reel -- frames signup.mp4` writes a sheet of the file with each frame's time and a grid in the file's own pixels, and lists the changes: `1.500–4.200s at x 300, y 96, 1100×260` means the picture changes there from 1.5 s and is still from 4.2 s on; each time names its frame exactly, so copy it into `#t=`. `--at 4.2` shows one time large; `--range 4-8` a spread. `--json` gives `changes` and `width`, `height`.
- **Hold:** `data-hold` keeps the picture at the video's end (its `#t=` end, else the file's last frame) until its clip ends; its sound stops there. To freeze mid-recording, end one clip's video at the freeze, `#t=0,4.2` with `data-hold`, and continue in the next clip from `#t=4.2`. While the picture holds, `dead_stretch` does not count it as a dead stretch.
- **Cut** between two clips of one recording: give the second clip no `enter`. A `fade`, `slide` or `wipe` there shows two moments of the recording at once, a double image while it moves, and is `transition_same_footage`.
- **Speed:** `data-speed="2"` plays a `<video>` or `<audio>` twice as fast, picture and sound, pitch kept. `data-speed="fit"` plays `#t=a,b` over exactly its clip's frames.
- **Zoom:** `zoom([x, y, w, h], p)` from `reel` is the `objectViewBox` style: the whole frame at `p = 0`, the region (the file's pixels, read off the grid) at 1. Give the region the element's aspect, 16:9 for a full-frame video, or `object-fit` letterboxes it. It is as sharp as the file: zooming 2× into a 1080p video needs a 2160p recording to stay crisp. To outline part of the picture through the zoom, see [Highlighting part of the picture](#highlighting-part-of-the-picture).

Narration over a screen recording: type while line 1 plays, hold until it ends, then zoom into the results as the recording goes on. `reel frames signup.mp4` showed typing from 1.5 s, still from 4.2 s, and the results panel at x 880–1840, y 330–870; `reel audio` gave line 1 141 frames and line 2 156.

```tsx
// src/video.tsx
import { Clip, Reel, Montage, ease, progress, useFrame, zoom } from "reel";

const fill = { width: "100%", height: "100%" } as const;

function Results() {
  const p = progress(useFrame(), 0, 30, ease.inOut);
  const style = { ...fill, objectViewBox: zoom([880, 330, 960, 540], p) };
  return <video src="/signup.mp4#t=4.2" muted data-hold style={style} />;
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Montage>
        <Clip name="typing" frames={151}>
          <video src="/signup.mp4#t=1.5,4.2" muted data-hold style={fill} />
          <audio src="/voice/01.wav" />
        </Clip>
        <Clip name="results" frames={171}>
          <Results />
          <audio src="/voice/02.wav" />
        </Clip>
      </Montage>
    </Reel>
  );
}
```

Each clip is its line's frames plus a pause (10 and 15 frames). The typing video holds once 1.5–4.2 s has played. If a line is shorter than the typing, use `data-speed="fit"` on the typing video instead of the hold.

### Highlighting part of the picture

To outline a button or a result in the recording, draw it in the recording's own pixels, the numbers you read off the grid, on an `<svg>` laid over the `<video>`. Its `viewBox` is the part of the recording that `zoom(region, p)` shows at the same `p`: `lerp` each of `0 0 width height` (the file's size, from `reel frames <file> --json`) to the region's numbers. The outline then stays on its target through the zoom.

```tsx
// src/scenes/results.tsx
import { ease, lerp, progress, useFrame, zoom, type Region } from "reel";

const [W, H] = [1920, 1080]; // the recording's size
const region: Region = [880, 330, 960, 540];
const target: Region = [1000, 670, 420, 160];
const layer = { position: "absolute", inset: 0, width: "100%", height: "100%" } as const;

export function Results() {
  const frame = useFrame();
  const p = progress(frame, 0, 30, ease.inOut);
  const [x, y, w, h] = region;
  // The part of the recording zoom(region, p) shows, in the recording's pixels.
  const view = [lerp(0, x, p), lerp(0, y, p), lerp(W, w, p), lerp(H, h, p)].join(" ");
  return (
    <div style={{ position: "relative", height: "100%" }}>
      <video src="/signup.mp4#t=4.2" muted data-hold style={{ ...layer, objectViewBox: zoom(region, p) }} />
      <svg viewBox={view} style={layer}>
        <rect
          x={target[0]} y={target[1]} width={target[2]} height={target[3]} rx={12}
          fill="none" stroke="#facc15" strokeWidth={6} vectorEffect="non-scaling-stroke"
          opacity={progress(frame, 30, 40)}
        />
      </svg>
    </div>
  );
}
```

- `vectorEffect="non-scaling-stroke"` keeps the outline 6 px wide while the zoom grows; anything else in the SVG, `rx` and text included, grows with the picture.
- The SVG fits its `viewBox` as a `<video>` fits by default (`object-fit: contain`). Over a video with `object-fit: cover`, give the `<svg>` `preserveAspectRatio="xMidYMid slice"`.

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

`reel render` mixes these gains exactly; `reel preview` plays them too, above 1 at 1.

## Timing to audio

`npm run -s reel -- audio <file>` reports a sound's length in frames at the video's fps, its peak, loudness, tempo and beats, each beat as a frame. Use those numbers instead of guessing:

```sh
npm run -s reel -- audio public/music.mp3 --json
```

The JSON holds `frames` (the frames that hold the whole sound), `peak.frame`, and `beatFrames`, the frames of the beats it detected, which may be empty; `tempo` is there when it can fit a rate to them. To cut on the beat, make each scene's clip span from one chosen beat to the next: with beats at frames 0, 15, 30, 45, …, scenes of 30 frames cut on every second beat. A transition `enter={fade(n)}` starts the incoming clip `n` frames before the previous one ends: to start the transition on a beat, add `n` to the previous clip's `frames`; to finish it on the beat, add `n` to the incoming clip's `frames`. With `whisper-cli` and a model installed, the JSON also has `words`, each with its first and last frame, for captions; `npm run -s reel -- doctor` reports whether it is installed.

`npm run -s reel -- audio` without a file measures the video's own mix instead: each track's loudness, each scene's level, a voice's lead over music, limiter cuts and silences ([voiceover.md](voiceover.md#7-hear-the-mix)).

## Images

- `<img>`, SVG files and CSS `background-image` work as in a web page; reel waits until each image a frame shows is decoded.
- An animated GIF, APNG, WebP or AVIF in an `<img>` plays in step with the video: it starts on its clip's first frame and loops, each of its frames shown for its own delay (a GIF delay of 10 ms or less shows for 100 ms, as in browsers), in the render and the preview alike. Add `data-hold` to play it once and keep its last frame. Place it with a `Clip` to choose when it starts (example below).
- The same file as a CSS `background-image`, or an animated SVG, plays on the browser's clock: `animated_image`. Show a GIF, APNG, WebP or AVIF with `<img>` instead; animate an SVG's markup from the frame in JSX.
- An SVG shown as an image cannot load other files: `image_external_resource`. Put the SVG's markup in the component as JSX instead.
- A file that exists but does not decode is `media_unreadable`.

```tsx
// src/scenes/reaction.tsx
import { Clip } from "reel";

export function Reaction() {
  return (
    <div style={{ height: "100%", background: "#0f172a", color: "white", textAlign: "center" }}>
      <h1 style={{ margin: 0, paddingTop: 120, fontSize: 72 }}>When the build passes</h1>
      {/* The GIF starts half a second into the scene, then loops. */}
      <Clip start={15} frames={75} style={{ display: "grid", placeItems: "end center" }}>
        <img src="/wave.gif" alt="" style={{ width: 480, marginBottom: 160 }} />
      </Clip>
    </div>
  );
}
```
