---
name: reel
description: Create, edit, check, review, preview or render a video in a reel project.
---

# Make a video

Follow the user's brief and use their assets first. For new assets, follow the sourcing and credit rules below. Keep assets local. Import files from `src/` or use `/photo.jpg` for `public/photo.jpg`. Rendering has no network access.

## Plan the shots

Decide what the viewer should take away. Give each shot a focal point. Show the change itself when possible. A shrinking queue can explain faster service better than a title about speed.

Choose type, colours and spacing that belong together. Check legibility at viewing size. Use motion to guide attention or connect shots. Let a composition rest while the viewer reads. Time cuts to the story, speech or beat.

## Build

Replace the example in `src/video.tsx`. Its default export returns a React tree. reel draws frames independently in any order. Derive every change from `useFrame()` inside a scene. Use `random(seed)` for repeatable variation. Avoid clocks, timers, CSS transitions and state carried over from earlier frames.

```tsx
// src/video.tsx
import { Clip, Reel, ease, progress, useFrame } from "reel";
import "./styles.css";

function Queue() {
  const p = progress(useFrame(), 12, 66, ease.inOut);
  return (
    <div style={{ height: "100%", display: "grid", placeContent: "center", gap: 48, background: "#142733", color: "white" }}>
      <strong style={{ fontSize: 108 }}>Waiting: {Math.round(40 - 30 * p)}</strong>
      <div style={{ width: 1000, background: "#354954" }}>
        <div style={{ height: 56, width: (100 - 75 * p) + "%", background: "#66edc4" }} />
      </div>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Clip name="queue" frames={105}><Queue /></Clip>
    </Reel>
  );
}
```

- Set durations in whole frames. Each clip starts its own clock at 0. Higher output FPS can give fractional frames.
- Sequence named clips directly inside `<Montage>`. Siblings outside it layer. Each transition overlaps two clips, so subtract its length from the total. `enter={fade(12)}` overlaps 12 frames.
- Spread `appear(frame, i)` into a style for staggered entrances. Interpolate with `lerp(a, b, progress(frame, start, end, ease.out))`.

## Verify

Run `npm run -s reel -- <command>` from the project.

1. Run `check`. Fix errors and unintended notes. Use `data-allow="<code>"` for deliberate exceptions on the affected element.
2. Run `frames` and open the printed sheets. Check focus, readability and continuity. Use `frames --cuts` for seams or `frames --scene queue --at 0,36,-1` for local frames in this example. Inspect motion with `inspect --scene queue --range 0-30` and sound with `audio`.
3. After fixes, repeat the check and look at the affected frames again. Finish when checks pass and the shots communicate the brief.
4. On request, start `preview` in the background and share its URL, or run `render` for an MP4. See `render --help` for quality options.

## Read as needed

- [Overlapping layers, nested clips or transitions](timeline.md)
- [Custom motion](animation.md), [simulations](simulation.md), [motion reports](motion.md)
- [Moving diagrams](diagrams.md), [canvas or WebGL](canvas-3d.md)
- [Footage and animated images](media.md), [music and mixing](music.md)
- [Generate narration](synthesis.md), [time scenes to speech](voiceover.md), [word captions](captions.md)
- [Source fonts](fonts.md), [fit variable text](fit.md), [source icons](icons.md), [source effects](sound-effects.md)
- [Multiple videos or aspect ratios](videos.md)
- [Unclear findings](findings.md), [visual review on request](review.md), [preview comments](comments.md)
