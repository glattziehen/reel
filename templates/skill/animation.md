Read this before animating anything beyond a fade: how motion is computed, what reel cannot render, and how motion meets the checks.

# Animation

Every animated value is a function of the frame. reel seeks frames in any order, renders some twice to compare them, and splits the video across several browsers, so a component may never see the frame before the current one. Compute each value from `useFrame()` with `progress`, `lerp` and `ease`; keep nothing between renders.

```tsx
// src/scenes/stats.tsx
import { ease, lerp, progress, useFrame } from "reel";

const rows = [
  { label: "Users", value: 12400 },
  { label: "Teams", value: 830 },
  { label: "Countries", value: 41 },
];

export function Stats() {
  const frame = useFrame();
  return (
    <div style={{ height: "100%", display: "grid", placeContent: "center", gap: 40, background: "#0f172a" }}>
      {/* On screen from frame 0, so the first frame is not empty. */}
      <h2 style={{ color: "#94a3b8", fontSize: 48, margin: 0 }}>This year</h2>
      {rows.map((row, i) => {
        // Each row starts 8 frames after the one before: a stagger is an offset per index.
        const p = progress(frame, 10 + i * 8, 30 + i * 8, ease.out);
        const count = Math.round(lerp(0, row.value, progress(frame, 10, 60, ease.inOut)));
        return (
          <div key={row.label} style={{ color: "white", fontSize: 64, opacity: p, translate: `${lerp(-60, 0, p)}px 0` }}>
            {row.label}: {count.toLocaleString("en-US")}
          </div>
        );
      })}
    </div>
  );
}
```

- `progress(frame, from, to, ease)` is 0 up to `from` and 1 from `to`, so a value holds still before and after its window without any condition.
- `lerp(a, b, p)` does not clamp `p`: `ease.back` and `ease.spring` overshoot 1 before settling, and the value overshoots with them.
- A repeating motion is a function of the frame too: `Math.sin((frame / fps) * 2 * Math.PI)` swings once per second, with `fps` from `useReel()`.
- A typewriter shows `text.slice(0, Math.floor(lerp(0, text.length, p)))`. A counter formats `Math.round(lerp(0, total, p))`. The read-time check follows a line while it grows, so it counts as one line.
- Scatter and jitter come from `random(seed)`, with a seed per particle (`random(i)`, `random(`x${i}`)`). The same seed gives the same number on every frame and in every browser.

## CSS animations

A `@keyframes` animation in a CSS file works, infinite ones included: on every frame reel pauses it and sets its time to the enclosing clip's local frame, so its 0 s is the clip's first frame.

## What cannot be rendered, and the finding that says so

Each of these runs on the browser's clock, not the frame, so two renders of one frame would differ:

- `setTimeout`, `setInterval`, `requestAnimationFrame`: `timer_or_raf`. Compute the value from the frame.
- `Date.now()`, `new Date()` without arguments, any `Date(…)` call without `new`, `performance.now()`, `Math.random()`: `nondeterministic_api`. Use frames and `random(seed)`; a fixed date such as `new Date(2025, 0, 1)` is fine.
- A CSS `transition` with a duration or delay: `css_transition`. Compute the value from the frame, or use `@keyframes`.
- What is shown depending on earlier frames (a counter in `useRef`, `useState` set in an effect, a module variable changed in render): `nondeterministic_frame`, which `reel check` reports when a sampled frame gives different pixels when reached along two seek paths. Derive the value from the frame instead. A cache that always yields the same result for the same input is fine.

Libraries that animate on their own clock fail the same way. Drive any library from the frame (see [canvas-3d.md](canvas-3d.md)).

## Motion and the checks

- Frame 0 is the video's thumbnail. If it is a single colour, `first_frame_empty` warns, and a background alone is one colour: have a title, image or shape on screen at frame 0 rather than fading in from nothing.
- Text below half opacity is not judged for layout or contrast. A layout or contrast problem is ignored while the text moves on every sampled frame, unless that motion lasts 1.5 s, so a short entrance or exit is not reported; once the text rests, the problem is reported as usual. A ticker half off the edge for 2 s is reported.
- Text must stay readable long enough: `line_too_brief` warns when a text block, all its lines counted together, is on screen for less than 0.75 × (0.5 s + 0.3 s per word). Lengthen the clip or cut words.
- `dead_stretch` warns when the whole frame stays unchanged for more than 3 s; one moving element anywhere is enough. Add slow motion (a drift, a scale of the background) or shorten the stretch. When a hold is meant, put `data-hold` on the clip or on the held element.
