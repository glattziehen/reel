Read this when the video draws on a `<canvas>`: 2D drawing, WebGL, three.js or another library that paints pixels.

# Canvas and 3D

A canvas keeps whatever was last drawn on it, so draw the whole picture for the current frame on every render, from the frame alone. Draw in `useLayoutEffect` with the frame in its dependencies: reel commits each seek synchronously and runs the effect before it captures the frame. Never let a library run its own loop: `requestAnimationFrame` is `timer_or_raf`, and a loop or clock inside a package that lint cannot see shows up as `nondeterministic_frame`.

```tsx
// src/scenes/orbit.tsx
import { useLayoutEffect, useRef } from "react";
import { random, useFrame, useReel } from "reel";

export function Orbit() {
  const frame = useFrame();
  const { width, height, fps } = useReel();
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = canvas.current!.getContext("2d")!;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 40; i++) {
      // Each dot's radius and speed come from its index, so every frame draws the same dots.
      const angle = random(`a${i}`) * 2 * Math.PI + (frame / fps) * (0.2 + random(`s${i}`));
      const radius = 120 + random(`r${i}`) * 360;
      ctx.fillStyle = i % 3 === 0 ? "#f43f5e" : "#e2e8f0";
      ctx.beginPath();
      ctx.arc(width / 2 + Math.cos(angle) * radius, height / 2 + Math.sin(angle) * radius, 10, 0, 2 * Math.PI);
      ctx.fill();
    }
  }, [frame, width, height, fps]);
  return <canvas ref={canvas} width={width} height={height} style={{ position: "absolute", inset: 0 }} />;
}
```

- Give the canvas the video's `width` and `height` as its pixel size, so it is drawn at the resolution it is shown.
- Create a WebGL renderer once and keep it in a ref: a browser allows only a few WebGL contexts per page, and one per frame would soon fail. Set only what changes with the frame in the effect.
- An image or texture loaded asynchronously must be ready before the frame is captured: suspend while it loads (`use(promise)` in the component), and reel waits. A `<Suspense>` boundary of your own shows its fallback in the capture instead.
- The checks cannot read pixels as text: `reel check` judges size, overlap, contrast and read time only for text in HTML elements. Put titles, labels and numbers in HTML over the canvas, not drawn on it. Text inside an SVG is not measured either.

## three.js

Install it into the project with `npm install three @types/three`. Render once per frame from the layout effect; do not call `setAnimationLoop`, and compute rotations and positions from the frame, not from `THREE.Clock`.

```tsx
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useReel } from "reel";

export function Cube() {
  const frame = useFrame();
  const { width, height } = useReel();
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<THREE.WebGLRenderer | null>(null);
  const world = useMemo(() => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    camera.position.z = 6;
    const cube = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ color: "#f43f5e" }));
    const light = new THREE.DirectionalLight("#ffffff", 2);
    light.position.set(3, 4, 5);
    scene.add(cube, light, new THREE.AmbientLight("#ffffff", 0.4));
    return { scene, camera, cube };
  }, [width, height]);
  useLayoutEffect(() => {
    renderer.current ??= new THREE.WebGLRenderer({ canvas: canvas.current!, antialias: true });
    renderer.current.setSize(width, height, false);
    world.cube.rotation.set(frame * 0.03, frame * 0.05, 0);
    renderer.current.render(world.scene, world.camera);
  }, [frame, world, width, height]);
  return <canvas ref={canvas} width={width} height={height} style={{ position: "absolute", inset: 0 }} />;
}
```

WebGL renders in software in the headless browser, so a heavy scene costs render time on every frame; `reel render` prints how long it took.
