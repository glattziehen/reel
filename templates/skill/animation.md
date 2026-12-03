Read this before animating anything beyond `appear` and a transition: how motion is computed, what reel cannot render, and how motion meets the checks.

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
    <div style={{ height: "100%", display: "grid", placeContent: "center", gap: 40, background: "#0f172a", scale: 1 + frame * 0.0004 }}>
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
- Scatter and jitter come from `random(seed)`, with a seed per particle (`random(i)`, `random(`x${i}`)`). The same seed gives the same number on every frame and in every browser.
- `useFrame()` returns a fraction, such as 12.5, when the video is rendered at a higher rate than its `fps` (`reel render --fps 60` of a 30 fps video). Motion from `progress`, `lerp`, `appear` and transitions only gets smoother. Code that needs a whole frame takes `Math.floor(frame)` first: an index (`items[Math.floor(frame)]`), a test for one frame (`Math.floor(frame) === 30`, or better `frame >= 30`), a seed that should change once per frame (`random(Math.floor(frame))`).

## Checking motion as text

`npx reel inspect --range 0-30` prints, per element, where it shows and how its box, opacity and text change over those frames; add `--source src/scenes/stats.tsx` or `--clip stats` to see only those elements. Use it to check an entrance, a stagger or whether two elements collide, before looking at a sheet.

```
f0-30 · 0.00-1.00s · 5 elements, 5 change
…
src/scenes/stats.tsx:18#2 div · stats · "Teams: 0"
  f7      x 743 y 572 w 434 h 102 opacity 0.08
  f7-30   x 743→742→719  y 572→552→547  w 434→436→482  opacity 0.08→0.79→1  text "Teams: 0" … f30 "Teams: 212" (18 changes)
```

- A block per element: its JSX line (`#2`: the second element that line draws), tag, clip and text. Elements from one line that change alike share a block (`#1-6 … ×6`), with the values they differ in as a span (`x 62…512`).
- A line with every value is where the element shows: at the range's start, where it appears, or where it comes back; its frames are those it holds them. A move line gives only the values that change, at its first, middle and last frame. The middle shows how much of the change falls in each half: most in the first reads as an ease-out. An overshoot is two moves that meet at the turn. A text that changes during a move is listed with the frame each starts on (`text "A", f35 "B"`), or, past four, as its first and last and the count. `gone` is where it stops showing; an element removed from a list is `gone`, and the others keep their names. Frames between lines hold still.
- `--json` gives every element's runs of equal values frame by frame, rounded as the text view rounds them, for exact comparisons.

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

- Frame 0 is the video's thumbnail. If it is a single colour, `first_frame_empty` warns, and a background alone is one colour: have a title, image or shape on screen at frame 0, such as an element entering with `appear(frame)`, rather than fading in from nothing.
- Text below half opacity is not judged for layout or contrast. A layout or contrast problem is ignored while the text moves on every sampled frame, unless that motion lasts 1.5 s, so a short entrance or exit is not reported; once the text rests, the problem is reported as usual. A ticker half off the edge for 2 s is reported.
- Text must stay readable long enough: `line_too_brief` warns when a text block, all its lines counted together, is on screen for less than 0.75 × (0.5 s + 0.3 s per word). Lengthen the clip or cut words.
- `dead_stretch` warns when the whole frame stays unchanged for more than 3 s, and `mostly_still` when the picture rests for over 40% of the video in all. One moving element anywhere is enough: give each scene a slow drift or push-in (`scale: 1 + frame * 0.0004`) and let elements enter in turn.
