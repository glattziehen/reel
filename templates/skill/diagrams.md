Read this before animating a diagram: things travelling along lines or curves, a flow that loops, lines drawn in.

# Diagrams

Draw the lines as SVG paths in the frame's pixels, an `<svg viewBox="0 0 1920 1080">` filling the frame, and move things along a path with CSS: `offsetPath` set to the same `d`, `offsetDistance` from `0%` to `100%`. The browser measures the curve, so equal steps of `offsetDistance` are equal distances along it, and the element turns with the curve.

```tsx
// src/scenes/flow.tsx
import { appear, progress, useFrame, useReel } from "reel";

// One closed loop through the three boxes, in the frame's pixels.
const loop = "M 360 600 C 360 300, 760 300, 960 300 C 1160 300, 1560 300, 1560 600 C 1560 900, 360 900, 360 600 Z";
const boxes = [
  { label: "Browser", x: 360, y: 600 },
  { label: "API", x: 960, y: 300 },
  { label: "Database", x: 1560, y: 600 },
];
const PACKETS = 4;

// For coordinates in code: the same path, measured once.
const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
path.setAttribute("d", loop);
const length = path.getTotalLength();

export function Flow() {
  const frame = useFrame();
  const lap = 4 * useReel().fps; // frames for one trip round the loop
  const along = (i: number) => (frame / lap + i / PACKETS) % 1;
  const label = path.getPointAtLength(along(0) * length);
  const shown = progress(frame, 30, 40);
  return (
    <div style={{ position: "relative", height: "100%", background: "#0f172a", color: "white" }}>
      <svg viewBox="0 0 1920 1080" style={{ position: "absolute", inset: 0 }}>
        {/* Drawn in over the first second. */}
        <path d={loop} fill="none" stroke="#475569" strokeWidth={6} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - progress(frame, 0, 30)} />
      </svg>
      {Array.from({ length: PACKETS }, (_, i) => (
        <div
          key={i}
          style={{
            position: "absolute", left: 0, top: 0, width: 44, height: 20, borderRadius: 10,
            background: "#38bdf8", opacity: shown,
            offsetPath: `path("${loop}")`, offsetDistance: `${along(i) * 100}%`,
          }}
        />
      ))}
      {boxes.map((box, i) => (
        <div
          key={box.label}
          style={{
            ...appear(frame, i), position: "absolute", left: box.x - 150, top: box.y - 60, width: 300, height: 120,
            display: "grid", placeItems: "center", borderRadius: 20, background: "#1e293b", border: "3px solid #38bdf8", fontSize: 44,
          }}
        >
          {box.label}
        </div>
      ))}
      <div style={{ position: "absolute", left: label.x + 30, top: label.y - 60, fontSize: 32, opacity: shown }}>request</div>
    </div>
  );
}
```

- Place each moving element at `position: absolute; left: 0; top: 0` in the same box as the `<svg>`, and give the `<svg>` that box's size in pixels as its `viewBox` (`0 0 1080 1920` for a full 9:16 frame): `offsetPath` and `getPointAtLength` work in CSS pixels and do not scale with a `viewBox`, so the path's numbers then mean the same pixels for both, and the element's centre rides on the line. `offsetRotate: "0deg"` keeps it upright instead of turning with the curve.
- Loop: `(frame / lap + i / n) % 1` spaces `n` things evenly round a closed path (`d` ending in `Z`) and sends each round once every `lap` frames. A clip of whole laps ends where it began.
- Draw a line in with `pathLength={1}`, `strokeDasharray="1 1"` and `strokeDashoffset={1 - p}`: none of it at `p = 0`, all of it at 1. For dashes marching along a line, drop `pathLength` and use `strokeDasharray="24 16"` and `strokeDashoffset={-frame * 2}`.
- For a point in code, such as a label that follows a packet without turning, make one SVG path element at module scope with the same `d`: `path.getPointAtLength(p * path.getTotalLength())` is `{ x, y }` in the frame's pixels.
- A diagram whose state builds up, such as a queue that fills and drains: see [State that builds up](animation.md#state-that-builds-up).
