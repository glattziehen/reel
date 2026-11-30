Read this when the video uses images, footage or audio files, or must be timed to music.

# Media

Images, footage and sound are the standard `<img>`, `<video>` and `<audio>` elements. Use only files the user gives you, or assets a topic tells you how to fetch ([sound-effects.md](sound-effects.md), [voiceover.md](voiceover.md), [icons.md](icons.md), [fonts.md](fonts.md)). Copy each file into the project: the render cannot reach the network, so a URL to another host is `external_url` (in source) or `network_request_blocked` (at run time).

Refer to a file either way:

- Import it from `src/`: `import photo from "./photo.jpg"`, then `src={photo}`.
- Put it in `public/` and write its path: `public/music.mp3` is `src="/music.mp3"`.

A path that names no file is `missing_file`. Set the file as the tag's own `src`: reel reads no `<source>` children, and with only those the tag is `timeline_invalid`; and audio or video imported inline (`?inline`, a `data:` URL) is `media_unreadable`.

```tsx
// src/video.tsx
import { Clip, Reel, Sequence, fade } from "reel";
import footage from "./footage.mp4";
import "./styles.css";

const fill = { width: "100%", height: "100%", objectFit: "cover" } as const;

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <audio src="/music.mp3" data-volume="0.6" />
      <Sequence>
        <Clip name="photo" frames={90}>
          <img src="/photo.jpg" style={fill} />
        </Clip>
        <Clip name="footage" frames={120} enter={fade(15)}>
          <video src={`${footage}#t=1,5`} muted style={fill} />
        </Clip>
      </Sequence>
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
- `data-volume="0.5"` scales a sound's level for the whole element; it may exceed 1. The mix reads only the clip, the `#t=` trim, `data-volume` and a `<video>`'s `muted`: `loop`, `playbackRate`, styles and an opacity fade do not change what is heard, and `muted` on an `<audio>` does not silence it; use `data-volume="0"`. To fade music in or out, make a faded copy with FFmpeg, such as `ffmpeg -i music.mp3 -af "afade=t=out:st=25:d=3" public/music-faded.mp3`.
- A `<video>` is heard unless it has `muted`. Footage without a sound track must have `muted`, or `reel check` reports `media_unreadable`.
- Before the source's first frame and after its last, the `<video>` paints nothing but keeps its size, and no check reports it. If footage must fill its clip, make sure the source, after its `#t=` start, lasts at least the clip's `frames / fps` seconds. `object-fit`, transforms, filters and styles computed from the frame apply as usual.
- Render every `<video>` and `<audio>` on every frame with a fixed `src`, `muted` and `data-volume`; place it in time with its clip. reel reads them once, when the video loads, so one that appears, changes or disappears later (`{frame > 30 && <audio …/>}`) is `media_added_late`.
- reel shows each video frame and mixes the audio itself, so `autoPlay`, `.play()`, `.pause()` and writing `currentTime` do nothing useful and are `media_playback_call`.
- A video longer than 15 s with no `<audio>` and no unmuted `<video>` gets the `silent_film` note; it implies no change.

## Timing to audio

`npx reel audio <file>` reports a sound's length in frames at the video's fps, its peak, loudness, tempo and beats, each beat as a frame. Use those numbers instead of guessing:

```sh
npx reel audio public/music.mp3 --json
```

The JSON holds `frames` (the frames that hold the whole sound), `peak.frame`, and `beatFrames`, the frames of the beats it detected, which may be empty; `tempo` is there when it can fit a rate to them. To cut on the beat, make each scene's clip span from one chosen beat to the next: with beats at frames 0, 15, 30, 45, …, scenes of 30 frames cut on every second beat. A transition `enter={fade(n)}` starts the incoming clip `n` frames before the previous one ends: to start the transition on a beat, add `n` to the previous clip's `frames`; to finish it on the beat, add `n` to the incoming clip's `frames`. With `whisper-cli` and a model installed, the JSON also has `words`, each with its first and last frame, for captions; `npx reel doctor` reports whether it is installed.

## Images

- `<img>`, SVG files and CSS `background-image` work as in a web page; reel waits until each image a frame shows is decoded.
- An animated GIF, APNG, WebP or AVIF, or an animated SVG, plays on the browser's clock: `animated_image`. Convert it to a video and show it with `<video muted>`: `ffmpeg -i in.gif -pix_fmt yuv420p -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" src/in.mp4`.
- An SVG shown as an image cannot load other files: `image_external_resource`. Put the SVG's markup in the component as JSX instead.
- A file that exists but does not decode is `media_unreadable`.
