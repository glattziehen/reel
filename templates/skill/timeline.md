Read this when placing content in time: scenes back to back, layers that start later, transitions, and how long the video is.

# Timeline

Two components place content in time. A `Clip` shows its children on a window of frames; a `Sequence` plays clips one after another. Everything is in whole frames: at 30 fps, 2.5 s is 75 frames. Keep the fps in one constant if you think in seconds (`const s = (seconds: number) => Math.round(seconds * FPS)`).

```tsx
// src/video.tsx
import { Clip, Reel, Sequence, fade, slide, wipe } from "reel";
import "./styles.css";

const scene = { display: "grid", placeItems: "center", color: "white", fontSize: 96 } as const;

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="problem" frames={90} style={{ ...scene, background: "#7f1d1d" }}>
          <h1>The problem</h1>
        </Clip>
        <Clip name="idea" frames={90} enter={slide(20, "right")} style={{ ...scene, background: "#1e3a8a" }}>
          <h1>The idea</h1>
        </Clip>
        <Clip name="result" enter={wipe(20, "left")}>
          <Clip frames={120} style={{ ...scene, background: "#14532d" }}>
            <h1>The result</h1>
          </Clip>
          <Clip name="caption" start={30} frames={90} style={{ display: "grid", alignItems: "end", justifyItems: "center" }}>
            <p style={{ color: "white", fontSize: 48, marginBottom: 160 }}>Shipped in a week</p>
          </Clip>
        </Clip>
        <Clip name="end" frames={60} enter={fade(15)} style={{ ...scene, background: "#0f172a" }}>
          <h1>Thanks</h1>
        </Clip>
      </Sequence>
    </Reel>
  );
}
```

## Clip

- `frames`: how long it shows. `start`: frames after the enclosing clip's first frame, default 0. Clips nest, and inside a clip `useFrame()` counts from 0 at that clip's first frame.
- Sibling clips outside a `Sequence` all start at 0 (or their `start`) and play at the same time: that is how you layer a caption, a logo or music over a scene.
- A clip is a block filling its parent (`position: absolute; inset: 0`) and its own stacking context. A later clip paints over an earlier one, and no `z-index` inside an earlier clip reaches above a later clip. `style` and `className` apply to that block, so a clip can be the scene's background and layout.
- `name` labels the clip in sheets, `inspect` output and findings, and selects it with `--scene <name>` on `check`, `frames`, `inspect` and `render`: the frames on which that clip shows, numbered from 0 at its first frame, with whatever else shows on them. Name each scene; names must be unique.
- Keep the clip tree, its lengths and names, and the `<Reel>` size and fps the same on every frame: reel reads them once when the video loads. Change what a clip shows with `useFrame()` inside it.
- Outside its window a clip is hidden and its children keep showing the nearest frame of it. They stay mounted for the whole video, so nothing in them loads twice.

## Sequence

- Its children must be `Clip` elements written right there or produced by a `map` (with a `key`). A component that returns a clip is not a clip to the sequence: wrap it, `<Clip frames={90}><Scene /></Clip>`.
- Its clips take no `start`; the sequence places them.
- `enter={fade(n)}`, `slide(n, from)` or `wipe(n, from)` on a clip other than the first starts it `n` frames before the previous clip ends and transitions it in over those frames: `fade` raises its opacity, `slide` moves it in from a side (default `"right"`), `wipe` reveals it from a side (default `"left"`). The outgoing clip stays as it is underneath, so during a `fade` both clips show at once and their text mixes. With `slide` or `wipe`, the outgoing clip shows through the incoming clip's transparent areas: give the incoming clip an opaque, full-frame background to replace the picture. `n` may not exceed either clip's `frames`. The incoming clip's own frame 0 is the transition's first frame, so its entrance plays while it comes in.

## Lengths

- `<Reel>` without `frames` ends where the latest-ending of its direct child clips and sequences ends.
- A `Clip` without `frames` lasts until the latest end among its direct child clips and sequences, as `result` does above. A clip whose content is a component (`<Clip><Scene /></Clip>`) needs `frames`: reel cannot look inside a component before it renders.
- A sequence lasts the sum of its clips' frames minus each transition's `n`. The example lasts 90 + 90 + 120 + 60 − 20 − 20 − 15 = 305 frames.

## Findings

- `timeline_invalid` (error): a placement reel cannot use, such as a number that is not a whole number (`width`, `height`, `fps`, `frames` and a transition's `n` must be at least 1; `start` may be 0), a non-clip child of a sequence, `start` in a sequence, `enter` on a first clip or outside a sequence, a transition longer than a neighbour, a length that cannot be derived, or a duplicate name. The video does not mount until it is fixed; the message names the line.
- `timeline_cut` (warning): a clip, or the `<Reel>` with explicit `frames`, ends before a clip or sequence inside it does, so the inner one is cut short. Lengthen the outer one or drop its `frames` to derive it.

The MP4 needs even dimensions: `reel render` crops an odd `width` or `height` by one pixel.
