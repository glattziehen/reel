# reel

[![CI](https://img.shields.io/github/actions/workflow/status/glattziehen/reel/ci.yml?style=flat-square&branch=main)](https://github.com/glattziehen/reel/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40glattziehen%2Freel?logo=npm&logoColor=white&style=flat-square)](https://npmx.dev/package/@glattziehen/reel)

**Put your agent in the director’s chair.**

https://github.com/user-attachments/assets/5fd9a904-50b9-42ef-8dd0-993dd29245c2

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
2. **Check.** `reel check` runs types, lint and measured checks on sampled frames. Findings include source locations and suggested fixes where available.
3. **Look.** `reel frames` writes labelled contact sheets, and `reel inspect` describes a frame, or how elements move, as text. The agent reviews its video without watching it.
4. **Render.** `reel render` captures every frame in parallel headless Chromium and encodes an MP4.

## What you get

- **Plain React.** Import the components and helpers you need from `reel`. The web platform does the rest.
- **Repeatable frames.** reel checks for clocks, timers and CSS transitions and compares sampled frames reached in different orders.
- **Findings made for agents.** One schema, stable codes and crop commands for visual findings. Every command takes `--json`.
- **Fast, sharp renders.** Parallel workers, frames captured at twice the size and scaled down once.
- **Sound.** `<audio>` and `<video>` play where their clip is, mixed by FFmpeg. Captions and cues come from word timestamps.
- **A preview for you.** `reel preview` serves a live viewer with a scrubber, a timeline and review comments your agent reads back. It renders half-resolution drafts in the background and plays them in sync with the sound. After a save, it plays the changed scenes live until their drafts are rendered again. Its Export button renders the video to a file you pick, with the options of `reel render`.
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

## Render an MP4 or MKV

`reel render` uses H.264 (`libx264`) at the video's frame rate. Set `--fps` to sample the same timeline at 1–240 fps.

```sh
reel render --codec av1 --fps 60 --crf 40 --preset 7 --output video.mkv
reel render --codec h264 --crf 18 --preset medium
```

Use `--output` (or `-o`) with a `.mp4` or `.mkv` filename to select the container. The default is MP4.

AV1 requires FFmpeg with `libsvtav1`. Each worker encodes captured frames directly to 10-bit 4:2:0 AV1. Reel joins the segments by stream copy and adds mixed audio as AAC for either codec.

| Codec | CRF | Preset | Default CRF / preset | With `--draft` |
| --- | --- | --- | --- | --- |
| `h264` | 0–51 | x264 names from `ultrafast` to `placebo` | 18 / medium | 28 / ultrafast |
| `av1` | 0–63 | 0–13, higher is faster | 32 / 7 | 40 / 10 |

## Refresh a project after upgrading reel

From the project root, run `npm run -s reel -- init` with the upgraded version. This refreshes instructions only. Upgrade the package separately.

- reel replaces generated files in `.agents/skills/reel/` and removes obsolete generated guides.
- It updates the marked blocks in `AGENTS.md` and `.gitignore`. Keep your own instructions outside those blocks.
- It leaves your video, assets and existing configuration alone. Deleted examples stay deleted.

Review the changes with `git status` and `git diff`. Running the command again with the same version leaves the project unchanged.
