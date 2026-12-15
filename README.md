# reel

[![CI](https://img.shields.io/github/actions/workflow/status/glattziehen/reel/ci.yml?style=flat-square&branch=main)](https://github.com/glattziehen/reel/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40glattziehen%2Freel?logo=npm&logoColor=white&style=flat-square)](https://npmx.dev/package/@glattziehen/reel)

**Put your agent in the director’s chair.**

https://github.com/user-attachments/assets/ae6554f6-16ea-4b61-9f20-9b9df42279ee

<sub>Made with reel. Source in [`demo/`](demo/).</sub>

reel lets a coding agent make a video the way it writes any other code. A video is a React component, and what it shows is a function of the frame number. reel checks that component for the mistakes agents make, lets the agent look at its frames, and renders an MP4.

```tsx
import { Clip, Montage, Reel, appear, fade, useFrame } from "reel";

function Title() {
  const frame = useFrame();
  // Fades and rises into place over the first frames.
  return <h1 style={appear(frame)}>Costs rise every year</h1>;
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Montage>
        <Clip name="title" frames={90}><Title /></Clip>
        <Clip name="end" frames={60} enter={fade()}><h1>and nobody notices</h1></Clip>
      </Montage>
    </Reel>
  );
}
```

## The loop

1. **Write.** The agent writes plain React, HTML and CSS. `useFrame()` gives the current frame; everything on screen is computed from it.
2. **Check.** `reel check` runs types, lint and measured checks on sampled frames. Each finding names its code, its JSX line and the fix.
3. **Look.** `reel frames` writes labelled contact sheets, and `reel inspect` describes a frame, or how elements move, as text. The agent reviews its video without watching it.
4. **Render.** `reel render` captures every frame in parallel headless Chromium and encodes an MP4.

## What you get

- **Plain React.** Sixteen names from `reel` (`Reel`, `Clip`, `Montage`, `useFrame`, `appear`, `fade` and a few helpers); the web platform does the rest.
- **The same frame, every time.** Frames render in any order, on any machine, with identical pixels. Clocks, timers and CSS transitions are caught before they break that.
- **Findings made for agents.** One schema, a stable code, a source line and a fix. Every command takes `--json`.
- **Fast, sharp renders.** Parallel workers, frames captured at twice the size and scaled down once.
- **Sound.** `<audio>` and `<video>` play where their clip is, mixed by FFmpeg. Captions and cues come from word timestamps.
- **A preview for you.** `reel preview` opens a live viewer with a scrubber, a timeline and review comments your agent reads back.
- **Instructions included.** `reel init` writes a short `AGENTS.md` block and a skill your agent reads on demand.

## Get started

You need Node 24 or newer and FFmpeg on your `PATH`.

```sh
npm pack github:glattziehen/reel
npm install -g ./glattziehen-reel-*.tgz
reel init my-video   # a project with an example video
cd my-video
npm run -s reel -- doctor      # checks FFmpeg and Chromium
```

Then ask your agent for a video. It finds its instructions in `AGENTS.md`.
