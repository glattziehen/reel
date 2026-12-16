Read this when layering clips, using transitions or deriving durations.

# Timeline

reel reads the clip tree at load time. Keep names, timing, video dimensions and FPS fixed. Outside their windows, clips stay mounted and hidden with their local time clamped to the nearest frame.

- `start` is relative to the enclosing clip and defaults to 0. Each clip fills its parent and creates a stacking context. Later siblings paint on top.
- Give decorative overlays such as grain, paper textures and vignettes `pointerEvents: "none"` so reviewers can select the elements underneath.
- `<Montage>` places its direct `<Clip>` children. Omit `start`. Mapping to clips works, but a component that returns a clip hides it from the montage.
- Without `frames`, a Reel or Clip ends at the latest end of its direct clips and montages. Supply `frames` when the duration is hidden inside a component. An explicit length can truncate children.
- `useReel()` returns `{ width, height, fps, frames }` inside Reel. Call it in a descendant, after Reel has rendered.

## Transitions

On any montage clip after the first, set `enter` to `fade(n)`, `slide(n, from)` or `wipe(n, from)`. The default overlap is 0.6 seconds and shrinks for short clips. An explicit length must fit both neighbours.

Subtract overlaps from the sum of clip lengths. The incoming clip starts at local frame 0 during the overlap. Both clips play, including their audio. An opaque background covers the outgoing picture once the transition finishes.
