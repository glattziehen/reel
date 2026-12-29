---
name: reel
description: Create, edit, check, review, preview or render a video in a reel project.
---

# Build

`src/video.tsx` default-exports a React component that returns `<Reel width={…} height={…} fps={…}>`. Import reel components and helpers from `"reel"`.

- reel renders frames independently, in any order. Derive changes from `useFrame()` inside a scene. Use `random(seed)` for repeatable variation.
- Give each scene a unique `<Clip name="…" frames={…}>`. Durations are whole frames. Each clip's clock starts at 0. Put clips directly inside `<Montage>` to sequence them. Outside it, siblings layer.
- Rendering has no network access. Import local assets or reference files in `public/` from `/`. Declare non-generic fonts with local `@font-face` rules.

# Verify

Run `npm run -s reel -- <command>` from the project.

1. Run `check`. Fix errors and unintended notes.
2. Run `frames` and open the sheets. Check the result against the brief. Use `frames --cuts` or `frames --scene <name> --at <frames>` to inspect them. With `--scene`, frames count from the clip's start. `-1` is the last frame.
   Inspect crossings directly. Text checks can miss short overlaps and collisions with shapes.
3. After fixes, repeat the check and inspect the affected frames again.

Each `frames` run replaces previous sheets in its output directory. Use separate `-o <dir>` paths to keep several sets.

After changes, start `preview` in the background and share its URL unless the user declined it. Run `render` for an MP4 on request.

# Read as needed

- [Clip timing, layers and transitions](timeline.md)
- [Motion, paths, simulations, canvas and 3D](animation.md)
- [Footage, zoom and animated images](media.md)
- [Audio placement, beats and mixing](audio.md)
- [Speech timing and captions](voiceover.md)
- [Text fitting, check thresholds and deliberate exceptions](findings.md)
- [Motion reports, visual review and preview comments](review.md)
- [Multiple videos](videos.md)
