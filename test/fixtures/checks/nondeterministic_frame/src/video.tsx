import { useEffect, useState } from "react";
import { Clip, Reel, Montage, useFrame } from "reel";

// Clips of 10 frames at 10 fps: timer 0–9, hidden 10–19, clean 20–29. Each
// moves a box; the first two by a timer, which runs on the wall clock, so a
// frame depends on when it was captured.
const page = { background: "#000" };
const box = { position: "absolute", top: 60, width: 40, height: 40, background: "#fff" } as const;

// Two pages can capture the same tick count. Give each tick its own colour
// so their timer updates remain visible even when the boxes line up.
function tick(previous: { left: number; background: string }) {
  return {
    left: 40 + ((previous.left - 40 + 7) % 200),
    background: "#" + crypto.randomUUID().slice(0, 6),
  };
}

/** A timer lint sees. */
function Timer() {
  const [style, setStyle] = useState({ left: 40, background: "#fff" });
  useEffect(() => {
    const id = setInterval(() => setStyle(tick), 1); // expect
    return () => clearInterval(id);
  }, []);
  return <div /* expect */ style={{ ...box, ...style }} />;
}

// A timer reached by a computed name: lint cannot see it, the determinism check does.
const every = (globalThis as unknown as Record<string, typeof setInterval>)["set" + "Interval"]!;

function Hidden() {
  const [style, setStyle] = useState({ left: 40, background: "#fff" });
  useEffect(() => {
    const id = every(() => setStyle(tick), 1);
    return () => clearInterval(id);
  }, []);
  return <div /* expect */ style={{ ...box, ...style }} />;
}

/** The same motion, computed from the frame. */
function Clean() {
  return <div style={{ ...box, left: 40 + useFrame() * 2 }} />;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip name="timer" frames={10} style={page}>
          <Timer />
        </Clip>
        <Clip name="hidden" frames={10} style={page}>
          <Hidden />
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <Clean />
        </Clip>
      </Montage>
    </Reel>
  );
}
