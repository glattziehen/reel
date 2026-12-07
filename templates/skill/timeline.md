Read this when placing content in time: scenes back to back, layers that start later, transitions, and how long the video is.

# Timeline

Two components place content in time. A `Clip` shows its children on a window of frames; a `Sequence` plays clips one after another. Everything is in whole frames: at 30 fps, 2.5 s is 75 frames. Keep the fps in one constant if you think in seconds (`const s = (seconds: number) => Math.round(seconds * FPS)`).

```tsx
// src/video.tsx
import { appear, Clip, Reel, Sequence, fade, slide, useFrame, wipe } from "reel";
import "./styles.css";

// One idea per scene: a heading that enters over a slow push-in.
function Scene({ title, background }: { title: string; background: string }) {
  const frame = useFrame();
  return (
    <div style={{ height: "100%", display: "grid", placeItems: "center", background, scale: 1 + frame * 0.0004 }}>
      <h1 style={{ ...appear(frame), color: "white", fontSize: 120 }}>{title}</h1>
    </div>
  );
}

function Caption({ text }: { text: string }) {
  const frame = useFrame();
  return <p style={{ ...appear(frame), color: "white", fontSize: 48, marginBottom: 160 }}>{text}</p>;
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="problem" frames={90}>
          <Scene title="The problem" background="#7f1d1d" />
        </Clip>
        <Clip name="idea" frames={90} enter={slide()}>
          <Scene title="The idea" background="#1e3a8a" />
        </Clip>
        <Clip name="result" enter={wipe()}>
          <Clip frames={120}>
            <Scene title="The result" background="#14532d" />
          </Clip>
          <Clip name="caption" start={30} frames={90} style={{ display: "grid", alignItems: "end", justifyItems: "center" }}>
            <Caption text="Shipped in a week" />
          </Clip>
        </Clip>
        <Clip name="end" frames={60} enter={fade()}>
          <Scene title="Thanks" background="#0f172a" />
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
- `enter={fade()}`, `slide()` or `wipe()` on a clip other than the first starts it 0.6 s (18 frames at 30 fps) before the previous clip ends and transitions it in over those frames, easing out; `fade(n)`, `slide(n, from)` and `wipe(n, from)` take `n` frames instead, and `slide("left")` names only the side. Between short clips the default shortens so each clip shows whole for at least one frame, down to a cut. `fade` raises its opacity, `slide` moves it in from a side (default `"right"`), `wipe` reveals it from a side (default `"left"`). The outgoing clip stays as it is underneath, so during a `fade` both clips show at once and their text mixes. With `slide` or `wipe`, the outgoing clip shows through the incoming clip's transparent areas: give the incoming clip an opaque, full-frame background to replace the picture. The transition may not be longer than either clip. The incoming clip's own frame 0 is the transition's first frame, so its entrance plays while it comes in.

## Lengths

- `<Reel>` without `frames` ends where the latest-ending of its direct child clips and sequences ends.
- A `Clip` without `frames` lasts until the latest end among its direct child clips and sequences, as `result` does above. A clip whose content is a component (`<Clip><Scene /></Clip>`) needs `frames`: reel cannot look inside a component before it renders.
- A sequence lasts the sum of its clips' frames minus each transition's length. The example lasts 90 + 90 + 120 + 60 − 3 × 18 = 306 frames.
- A scene that lasts as long as its narration takes its `frames` from the line's `reel audio --json`: see [voiceover.md](voiceover.md#6-time-scenes-by-their-lines).

## Findings

- `timeline_invalid` (error): a placement reel cannot use, such as a number that is not a whole number (`width`, `height`, `fps`, `frames` and a transition's `n` must be at least 1; `start` may be 0), a non-clip child of a sequence, `start` in a sequence, `enter` on a first clip or outside a sequence, a transition longer than a neighbour, a length that cannot be derived, a duplicate name, or a `cue()` of a word its line does not say. The video does not mount until it is fixed; the message names the line, or for a `cue()` the word.
- `timeline_cut` (warning): a clip, or the `<Reel>` with explicit `frames`, ends before a clip or sequence inside it does, so the inner one is cut short. Lengthen the outer one or drop its `frames` to derive it.

The MP4 needs even dimensions: `reel render` crops an odd `width` or `height` by one pixel.
