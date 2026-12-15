---
name: reel
description: Write, check, look at and render this project's video with reel. Use before writing or editing anything under src/, and before running a reel command.
---

# reel

A video is a React component, the default export of `src/video.tsx` (or of each `src/videos/<name>.tsx` in a project of several; see [videos.md](videos.md)). reel renders each frame on its own, in any order and in several browsers at once, so compute everything shown from the frame number, which `useFrame()` returns. Lengths and positions in time are whole frames at `<Reel fps>`, in code and on the command line.

```tsx
// src/video.tsx
import { Clip, Reel, Montage, fade } from "reel";
import { Title } from "./scenes/title";
import "./styles.css";

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Montage>
        <Clip name="title" frames={105}>
          <Title heading="Hello" lines={["Made of frames", "Rendered by reel"]} />
        </Clip>
        <Clip name="end" frames={75} enter={fade()}>
          <Title heading="Thank you" lines={[]} />
        </Clip>
      </Montage>
    </Reel>
  );
}
```

```tsx
// src/scenes/title.tsx
import { appear, useFrame } from "reel";

export function Title({ heading, lines }: { heading: string; lines: string[] }) {
  const frame = useFrame(); // 0 on the first frame of the enclosing clip
  return (
    // A slow push-in keeps the picture moving once the entrances settle.
    <div style={{ height: "100%", display: "grid", placeContent: "center", gap: 24, textAlign: "center", background: "#0f172a", color: "white", scale: 1 + frame * 0.0004 }}>
      <h1 style={{ ...appear(frame), fontSize: 140, margin: 0 }}>{heading}</h1>
      {lines.map((line, i) => (
        <p key={line} style={{ ...appear(frame, i + 1), fontSize: 56, margin: 0 }}>
          {line}
        </p>
      ))}
    </div>
  );
}
```

Write plain HTML elements, styled inline or with imported CSS files. Import the files you use (`import logo from "./logo.png"`) or put them in `public/` (`/logo.png`); the render has no network.

## Direction

Make it move like a video, not a slideshow. These are defaults; when the user asks for something else, follow the user.

- Bring content in with an eased entrance: `appear(frame, i)` fades it in and rises it over 0.8 s, each sibling 0.2 s after the one before. A scale-in of your own works too.
- Join scenes with a transition: `enter={fade()}`, `slide()` or `wipe()`, 0.6 s without a number.
- Keep something moving through each scene, such as a slow push-in (`scale: 1 + frame * 0.0004`).
- Interpolate a value that changes with `progress` and `lerp` rather than jumping it between steps.
- Show one idea per scene, in type larger than a slide's: headings of 100 px or more at 1080p.

## The fourteen names from `reel`

- `Reel`: the video; `width`, `height`, `fps`, and optional `frames`.
- `Clip`: shows its children for `frames` frames from `start`; `name` labels it.
- `Montage`: plays its `Clip` children back to back.
- `fade(n?)`, `slide(n?, from?)`, `wipe(n?, from?)`: transitions for a clip's `enter`, over `n` frames or 0.6 s; `slide("left")` gives only the side.
- `appear(frame, order?)`: the style of an element entering, spread first in its `style`; see [animation.md](animation.md).
- `useFrame()`: the frame, from 0 at the enclosing clip's start; outside any clip, the video's frame. A render at a higher rate than `fps` returns the frames between, such as 12.5; see [animation.md](animation.md).
- `useReel()`: the video's `{ width, height, fps, frames }`, in a component rendered inside `<Reel>` (not in the one that returns it).
- `progress(frame, from, to, ease?)`: 0 until `from`, 1 from `to`.
- `lerp(a, b, p)`: from `a` to `b` as `p` goes from 0 to 1.
- `ease`: `linear`, `in`, `out`, `inOut`, `back`, `spring`.
- `random(seed)`: a number in [0, 1), the same for the same seed.
- `zoom([x, y, w, h], p)`: the `objectViewBox` of a `<video>` or `<img>`, from the whole picture to that region of the file's pixels; [media.md](media.md) also shows an outline that stays on its target through the zoom.
- `caption(line, frame)`: the caption showing at `frame` of a line transcribed by `reel audio --json`, and its spoken word; see [captions.md](captions.md).
- `cue(line, word, nth?)`: the frame of such a line on which `word` is spoken, to time an element to it; see [voiceover.md](voiceover.md).

## The loop

1. Write or edit the components.
2. Run `npm run -s reel -- check` until it reports no error. Then read each note: if it describes something you did not mean, change it; if the design is deliberate, keep it as it is and tell the user why in one line. Never change a deliberate design, or add markup, only to make a note go away.
3. Run `npm run -s reel -- frames` and look at the sheets whose paths it prints. In a project of several videos, add `--video <name>` (see [videos.md](videos.md)).
   The default sheets show each scene about 0.5 s in, at its middle and 0.5 s before its end, which can miss an entrance or the moment everything has settled. To see chosen moments of one scene, pass its frames as your code counts them, from 0 at the clip's start: `npm run -s reel -- frames --scene <name> --at 0,36,110` writes one labelled sheet of those frames.
   A sheet's tiles are small. To read a caption, a label or the area of a finding, crop to it: `npm run -s reel -- frames --at 45 --crop 200,100,1000,800` writes only that region of frame 45 (x, y, width, height in video pixels), enlarged up to 4 times. A finding's `rect` is in the same pixels, so pass its `x,y,w,h` as they are.
   Sheets are stills: they hide how fast things move and where the voice falls against the picture. You cannot watch a video, so review motion and sound as text. `npm run -s reel -- inspect --scene <name> --range 0-30` prints each element's moves over that clip's frames 0 to 30, with the frames each move starts and stops on: check an entrance, a stagger or a collision there; see [animation.md](animation.md). `npm run -s reel -- audio` without a file reports how the mix sounds: each track's frames and loudness and which is a voice, each scene's level, limiter cuts and silences.
4. Run `npm run -s reel -- render` only when the user asks for the video file; it writes `render.mp4`, and prints the path of each file it writes. For smoother motion, `--fps 60` renders a 30 fps video at 60 with the same timing and twice the frames. For a higher resolution, `--scale 2` renders a 1920×1080 video at 3840×2160 with the same layout; it takes about 1.3 times as long. Renders capture at 2× and scale down; `--capture 4` captures at 4× for the smoothest slow motion, at about 2.5 times the time.

Every command takes `--json`; it exits 1 when it reports an error finding (`reel doctor`: when FFmpeg or Chromium is missing), 2 when it could not run. `npm run -s reel -- inspect --at <frame>` prints a frame as text (each element's clip, source line, box and text) for exact positions; the text view groups repeated elements, which `--json` lists one by one; both cut text at 80 characters. Frame numbers in `--at` and `--range` count from the end when negative: `--at -1` is the last frame, `--range -30--1` the last 30 (of the clip, with `--scene`); output names them counted from the start. If the user wants to watch, start `npm run -s reel -- preview` in the background and give them its URL. For a video too heavy to play live, offer a draft of the scene: `npm run -s reel -- render --scene <name> --draft -o .reel/<name>.mp4` renders that clip with its sound at half resolution, in about a fifth of the time a full render of it takes.

## Topics, read when the task needs one

- [animation.md](animation.md): before animating anything beyond `appear` and a transition, and before state that builds up frame by frame (a queue, a simulation).
- [diagrams.md](diagrams.md): before a diagram that moves: things travelling along lines or curves, flows that loop, lines drawn in.
- [timeline.md](timeline.md): placing clips, layers, transitions, and lengths.
- [media.md](media.md): images, footage or audio files, zooming into or outlining part of a screen recording, timing to music beats.
- [fonts.md](fonts.md): any typeface other than the system default, or text that must fit a box whatever its length (`data-fit`).
- [videos.md](videos.md): more than one video from this project, such as a 16:9 and a 9:16 cut.
- [canvas-3d.md](canvas-3d.md): drawing on a `<canvas>`, WebGL or three.js.
- [findings.md](findings.md): a finding whose message and fix do not tell you what to change.
- [review.md](review.md): only when the user asks for a review, or has comments from `reel preview` (`.reel/comments.md`).
- [captions.md](captions.md): before captioning speech word by word.
- [voiceover.md](voiceover.md): before adding narration, and to make scenes as long as their lines or time an element to a spoken word.
- [sound-effects.md](sound-effects.md), [icons.md](icons.md): before adding that kind of asset.
