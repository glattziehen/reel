Read this when animating counters, text, loops, particles or CSS keyframes.

# Animation

Every animated value is a function of the frame. reel seeks frames in any order, renders some twice to compare them, and splits the video across several browsers, so a component may never see the frame before the current one. Compute each value from `useFrame()` with `progress`, `lerp` and `ease`; keep nothing between renders.

```tsx
// src/scenes/stats.tsx
import { appear, ease, lerp, progress, useFrame } from "reel";

const rows = [
  { label: "Users", value: 12400 },
  { label: "Teams", value: 830 },
  { label: "Countries", value: 41 },
];

export function Stats() {
  const frame = useFrame();
  return (
    <div style={{ height: "100%", display: "grid", placeContent: "center", gap: 40, background: "#0f172a" }}>
      <h2 style={{ ...appear(frame), color: "#94a3b8", fontSize: 64, margin: 0 }}>This year</h2>
      {rows.map((row, i) => {
        // The rows enter after the heading, and their counts run while they do.
        const count = Math.round(lerp(0, row.value, progress(frame, 10, 60, ease.inOut)));
        return (
          <div key={row.label} style={{ ...appear(frame, i + 1), color: "white", fontSize: 88 }}>
            {row.label}: {count.toLocaleString("en-US")}
          </div>
        );
      })}
    </div>
  );
}
```

- `appear(frame, order)` fades an element in and raises it into place over 0.8 s; each `order` starts 0.2 s after the one before, so `appear(frame, i)` in a `map` staggers a list. To enter later in the scene, shift the frame: `appear(frame - 60)` starts about 2 s in at 30 fps. Order 0 starts one step early and shows at about 40% on its first frame, so the video's first frame is not blank. It sets `opacity` and `translate`: spread it before the element's own style, and give the element a colour rather than its own opacity. `translate` does not move inline text, so give a `<span>` `display: inline-block`. Call it in a component rendered inside `<Reel>`, not in the one that returns it: before `<Reel>` renders, the fps is not known.
- `progress(frame, from, to, ease)` is 0 up to `from` and 1 from `to`, so a value holds still before and after its window without any condition.
- `lerp(a, b, p)` does not clamp `p`: `ease.back` and `ease.spring` overshoot 1 before settling, and the value overshoots with them.
- A repeating motion is a function of the frame too: `Math.sin((frame / fps) * 2 * Math.PI)` swings once per second, with `fps` from `useReel()`.
- A typewriter shows `text.slice(0, Math.floor(lerp(0, text.length, p)))`. A counter formats `Math.round(lerp(0, total, p))`. The read-time check follows a line while it grows, so it counts as one line.
- Scatter and jitter come from `random(seed)`, with a seed per particle (`random(i)`, ``random(`x${i}`)``). The same seed gives the same number on every frame and in every browser.
- `useFrame()` returns a fraction, such as 12.5, when the video is rendered at a higher rate than its `fps` (`reel render --fps 60` of a 30 fps video). Motion from `progress`, `lerp`, `appear` and transitions only gets smoother. Code that needs a whole frame takes `Math.floor(frame)` first: an index (`items[Math.floor(frame)]`), a test for one frame (`Math.floor(frame) === 30`, use `frame >= 30` to keep it visible afterwards), a seed that should change once per frame (`random(Math.floor(frame))`).

## CSS animations

A `@keyframes` animation in a CSS file works, infinite ones included: on every frame reel pauses it and sets its time to the enclosing clip's local frame, so its 0 s is the clip's first frame.

## Motion and the checks

- Text below half opacity is not judged for layout. A layout problem is ignored while the text moves on every sampled frame, unless that motion lasts 1.5 s, so a short entrance or exit is not reported; once the text rests, the problem is reported as usual. A ticker half off the edge for 2 s is reported.
- `line_too_brief` is a note when a text block of three or more words, all its lines counted together, is on screen for less than 0.75 × (0.5 s + 0.3 s per word); if that was not meant, lengthen the clip or cut words. One or two words flashed in kinetic type, and text holding `<pre>` or `<code>`, are not judged.
- `dead_stretch` is a note when the whole frame stays unchanged for more than 5 s. A still you mean, such as a slide held while the voice reads it, can stay as it is.
