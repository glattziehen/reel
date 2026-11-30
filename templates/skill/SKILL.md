---
name: reel
description: Write, look at and render this project's video with reel. Use before writing or editing anything under src/, and before running a reel command.
---

# reel

A video is a React component, the default export of `src/video.tsx`. What it shows is a pure function of the frame number: read the frame with `useFrame()` and compute styles from it. Time is counted in whole frames everywhere, in code and on the command line.

```tsx
import { Clip, Reel, Sequence, fade, ease, lerp, progress, useFrame } from "reel";

function Title() {
  const frame = useFrame(); // 0 on the first frame of the enclosing clip
  const p = progress(frame, 0, 20, ease.out); // 0 → 1 over frames 0–20
  return <h1 style={{ opacity: p, translate: `0 ${lerp(40, 0, p)}px` }}>Hello</h1>;
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="intro" frames={90}><Title /></Clip>
        <Clip name="end" frames={60} enter={fade(15)}><p>Thanks</p></Clip>
      </Sequence>
    </Reel>
  );
}
```

Write plain HTML elements styled with inline styles or CSS files. Put one scene per file in `src/scenes/`, and files referenced by URL in `public/`.

## The ten names from `reel`

- `Reel`: the video; `width`, `height`, `fps`. Its length is where its last clip ends unless `frames` sets it.
- `Clip`: shows its children for `frames` frames, from `start` frames into the enclosing clip (default 0). It fills its parent; later clips paint on top. `name` labels it in sheets and selects it with `--scene`. A clip whose child is a component needs `frames`.
- `Sequence`: plays its `Clip` children back to back; its clips take no `start`.
- `fade(n)`, `slide(n, from?)`, `wipe(n, from?)`: a transition for `enter` on a clip in a `Sequence`, other than the first. It starts the clip `n` frames before the previous one ends.
- `useFrame()`: the current frame, local to the enclosing clip.
- `useReel()`: `{ width, height, fps, frames }` of the video.
- `progress(frame, from, to, ease?)`: 0 at or before `from`, 1 at or after `to`.
- `lerp(a, b, p)`: from `a` to `b` as `p` goes from 0 to 1.
- `ease`: `linear`, `in`, `out`, `inOut`, and `back` and `spring`, which overshoot 1 before settling.
- `random(seed)`: a number in [0, 1), the same for the same seed. Use it instead of `Math.random`; use frames instead of clocks and timers.

## Commands

Run each in the project directory; add `--json` for machine-readable output. A command exits 1 when it reports an error finding and 2 when it cannot run.

- `npx reel check`: types, lint, and measurements of sampled frames. Run it after every change until no error is left. Each finding names its file, line, clip and frames, and a fix. `data-allow-overflow`, `data-allow-overlap` or `data-hold` on an element or a `Clip` keeps a warning you mean.
- `npx reel frames`: contact sheets of every named clip early, middle and late, in `.reel/frames/`; `--at <f,…>` the frames you name. Look at them after `reel check` passes.
- `npx reel render`: encodes `render.mp4`. Run it only when the user asks for the file. `--range <a-b>` and `--scene <name>` render part of the video.
- `npx reel audio <file>`: duration, loudness and beat times of a sound file.
- `npx reel doctor`: reports missing FFmpeg or Chromium and how to install them.
