Read this when timing motion, looping, following a path, simulating state, or drawing on canvas or in 3D.

# Motion math

Use the enclosing clip's `frame = useFrame()` and the project's `{ fps } = useReel()`. Both hooks belong inside Reel. Derive related properties from the same clock so they stay aligned when timing changes.

## Time and interpolation

- Convert seconds to timeline frames with `Math.round(seconds * fps)`. For a constant rate per second, use `value = initial + rate * (frame - start) / fps`.
- A clip of N frames shows frames 0 through N−1 at project FPS. To reach a target on the last frame, end at N−1. `useReel().frames` is the whole video's length.
- Higher output FPS gives fractional frames. Keep fractions for motion. Round only discrete outputs such as counters. Use `frame >= start` for a change that should persist.

```ts
const p = progress(frame, start, end, ease.inOut);
const value = lerp(from, to, p);
```

`progress` holds at 0 before start and 1 from end. Equal endpoints give a step. Omit the easing argument for constant speed. Use `ease.in` to accelerate, `ease.out` to decelerate and `ease.inOut` for both. `ease.back` and `ease.spring` can overshoot. `lerp` preserves that motion. For bounded values such as opacity, clamp with `Math.max(0, Math.min(1, p))`.

## Stagger, hold and exit

- Offset item i by using `local = frame - start - i * gap`. For n items, the last finishes at `start + (n - 1) * gap + duration`.
- `appear(frame, i)` returns opacity and translate styles. Entrances last 0.8 seconds and start 0.2 seconds apart. Order 0 starts early, so use `appear(frame - start, 1)` to begin exactly at start.
- For an entrance, hold and exit, use `progress(frame, a, b) * (1 - progress(frame, c, d))` with `a < b <= c < d`. The result holds at 1 from b through c.

## Loops

For a positive period in frames, wrap time into a fraction of a cycle. Subtracting the floor also handles negative offsets.

```ts
const cycles = (frame - start) / period + i / n;
const phase = cycles - Math.floor(cycles);
```

Use indices 0 through n−1 for n evenly spaced items. For one item use i = 0 and n = 1. Hide items before start if needed. A seamless loop of N frames uses a period of N for one cycle. The next frame would repeat frame 0, so leave it out.

- Smooth round trip from 0 to 1 and back: `(1 - Math.cos(2 * Math.PI * phase)) / 2`.
- Constant-speed round trip with instant turns: `1 - Math.abs(2 * phase - 1)`.
- Shortest distance between phases p and q: `d = Math.abs(p - q)`, then `Math.min(d, 1 - d)`. This works across the seam.

## Paths

For constant speed on a curve, advance by distance along it. Create an SVG path once per geometry and cache `length = path.getTotalLength()`. Use linear progress for an open path or phase for a closed one.

- Position with `path.getPointAtLength(p * length)`. Use the same point for attached labels. Rotate only the parts that should turn. Keep overlays in the path's coordinate system.
- For proximity to a point at fraction q, multiply the fractional distance by length. Use `1 - progress(distance, 0, radius)` for a response that peaks at the point and fades to zero at radius.
- Draw the path with `pathLength={1}`, `strokeDasharray="1 1"` and `strokeDashoffset={1 - p}`.

## State and drawing

reel seeks CSS keyframes to clip time. CSS transitions, timers and independent animation loops depend on playback history.

For simulations, precompute states once per browser. Seed `random` by item and step. At fractional frames, interpolate adjacent states and clamp the final index.

Draw the full canvas in `useLayoutEffect` before capture. Reuse the renderer and set pixel dimensions from `useReel()`. Suspend while textures load. A local Suspense fallback can appear in the capture.

## 3D with three.js

Install `three`, and `@types/three` for the type check. Keep one `WebGLRenderer` per canvas in a ref.

- Call `setPixelRatio(2)`, then `setSize(width, height)`, to match `render`'s default 2× capture. `devicePixelRatio` stays 1.
- Each frame, pose and draw in one `useLayoutEffect`.
- Load each file once, in a promise outside the component, and read it with `use()`.
- Give each component its own `SkeletonUtils.clone(gltf.scene)` from `useMemo`. Clone materials and geometry it changes too.
- For actions that play from the clip's start at full weight, `reset()` each, then call `mixer.setTime(frame / fps)`. `setTime` alone cannot rewind a finished action.
- A camera with a parent must be part of the scene.
- To label a rigid part, pick a visible point in its local coordinates. After drawing to the whole canvas, `v = part.localToWorld(point.clone()).project(camera)` gives `x = (v.x + 1) / 2 * width` and `y = (1 - v.y) / 2 * height` for a point in front of the camera. Move the label in the same effect.
- `check` cannot judge a canvas's picture.
