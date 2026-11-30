---
name: reel
description: Write, check, look at and render this project's video with reel. Use before writing or editing anything under src/, and before running a reel command.
---

# reel

A video is a React component, the default export of `src/video.tsx`. reel renders each frame on its own, in any order and in several browsers at once, so compute everything shown from the frame number, which `useFrame()` returns. Time is counted in whole frames, in code and on the command line.

```tsx
// src/video.tsx
import { Clip, Reel, Sequence, fade } from "reel";
import { Title } from "./scenes/title";
import "./styles.css";

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="title" frames={90}>
          <Title />
        </Clip>
        <Clip name="end" frames={60} enter={fade(15)} style={{ display: "grid", placeItems: "center", background: "#0f172a" }}>
          <p style={{ color: "white", fontSize: 72 }}>Thanks for watching</p>
        </Clip>
      </Sequence>
    </Reel>
  );
}
```

```tsx
// src/scenes/title.tsx
import { ease, lerp, progress, useFrame } from "reel";

export function Title() {
  const frame = useFrame(); // 0 on the first frame of the enclosing clip
  const p = progress(frame, 0, 20, ease.out); // 0 → 1 over frames 0–20
  return (
    <div style={{ height: "100%", display: "grid", placeItems: "center", background: "#0f172a" }}>
      <h1 style={{ color: "white", fontSize: 140, scale: lerp(0.9, 1, p), translate: `0 ${lerp(40, 0, p)}px` }}>
        Hello
      </h1>
    </div>
  );
}
```

Write plain HTML elements, styled inline or with imported CSS files. Import the files you use (`import logo from "./logo.png"`) or put them in `public/` (`/logo.png`); the render has no network.

## The ten names from `reel`

- `Reel`: the video; `width`, `height`, `fps`, and optional `frames`.
- `Clip`: shows its children for `frames` frames from `start`; `name` labels it.
- `Sequence`: plays its `Clip` children back to back.
- `fade(n)`, `slide(n, from?)`, `wipe(n, from?)`: transitions for a clip's `enter`.
- `useFrame()`: the frame, from 0 at the enclosing clip's start; outside any clip, the video's frame.
- `useReel()`: the video's `{ width, height, fps, frames }`, in a component rendered inside `<Reel>` (not in the one that returns it).
- `progress(frame, from, to, ease?)`: 0 until `from`, 1 from `to`.
- `lerp(a, b, p)`: from `a` to `b` as `p` goes from 0 to 1.
- `ease`: `linear`, `in`, `out`, `inOut`, `back`, `spring`.
- `random(seed)`: a number in [0, 1), the same for the same seed.

## The loop

1. Write or edit the components.
2. Run `npx reel check` until it reports no error. Fix each warning too, or keep it on purpose and tell the user why.
3. Run `npx reel frames` and look at the sheets whose paths it prints.
4. Run `npx reel render` only when the user asks for the video file; it writes `render.mp4`.

Every command takes `--json`; it exits 1 when it reports an error finding (`reel doctor`: when FFmpeg or Chromium is missing), 2 when it could not run. `npx reel inspect --at <frame>` prints a frame as text (each element's clip, source line, box and text) for exact positions; the text view groups repeated elements, which `--json` lists one by one; both cut text at 80 characters. If the user wants to watch, start `npx reel preview` in the background and give them its URL.

## Topics, read when the task needs one

- [animation.md](animation.md): before animating anything beyond a fade.
- [timeline.md](timeline.md): placing clips, layers, transitions, and lengths.
- [media.md](media.md): images, footage or audio files, timing to music beats.
- [fonts.md](fonts.md): any typeface other than the system default.
- [canvas-3d.md](canvas-3d.md): drawing on a `<canvas>`, WebGL or three.js.
- [findings.md](findings.md): a finding whose message and fix do not tell you what to change.
- [review.md](review.md): only when the user asks for a review.
- [sound-effects.md](sound-effects.md), [voiceover.md](voiceover.md), [icons.md](icons.md): before adding that kind of asset.
