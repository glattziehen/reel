import { useEffect, useState } from "react";
import { Clip, Reel, Montage, useFrame } from "reel";

// Clips of 10 frames at 10 fps: timer 0–9, hidden 10–19, clean 20–29. Each
// shows a box; the first two place it at random on mount and again on each
// tick of a timer, so a frame depends on the page load and the wall clock.
const page = { background: "#000" };
const box = { position: "absolute", width: 40, height: 40 } as const;

// Random on mount, so two pages differ even when a busy machine captures
// before the first tick. A place over the whole canvas, so the boxes of two
// pages almost never line up when the probe runs, after the capture. From
// randomUUID, as Math.random would add a lint finding.
function place() {
  const [x, y, colour] = crypto.randomUUID().split("-");
  return {
    left: parseInt(x!, 16) % 280,
    top: parseInt(y!, 16) % 140,
    background: "#" + colour!.slice(0, 3),
  };
}

/** A timer lint sees. */
function Timer() {
  const [style, setStyle] = useState(place);
  useEffect(() => {
    const id = setInterval(() => setStyle(place), 16); // expect
    return () => clearInterval(id);
  }, []);
  return <div /* expect */ style={{ ...box, ...style }} />;
}

// A timer reached by a computed name: lint cannot see it, the determinism check does.
const every = (globalThis as unknown as Record<string, typeof setInterval>)["set" + "Interval"]!;

function Hidden() {
  const [style, setStyle] = useState(place);
  useEffect(() => {
    const id = every(() => setStyle(place), 16);
    return () => clearInterval(id);
  }, []);
  return <div /* expect */ style={{ ...box, ...style }} />;
}

/** A box moved by the frame alone. */
function Clean() {
  return <div style={{ ...box, top: 60, left: 40 + useFrame() * 2, background: "#fff" }} />;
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
