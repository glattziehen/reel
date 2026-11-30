import { useEffect, useState } from "react";
import { Clip, Reel, Sequence, useFrame } from "reel";

// Clips of 10 frames at 10 fps: timer 0–9, hidden 10–19, clean 20–29. Each
// moves a box; the first two by a timer, which runs on the wall clock, so a
// frame depends on when it was captured.
const page = { background: "#000" };
const box = { position: "absolute", top: 60, width: 40, height: 40, background: "#fff" } as const;

/** A timer lint sees. */
function Timer() {
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTicks((n) => n + 1), 1); // expect
    return () => clearInterval(id);
  }, []);
  return <div /* expect */ style={{ ...box, left: 40 + ((ticks * 7) % 200) }} />;
}

// A timer reached by a computed name: lint cannot see it, the determinism check does.
const every = (globalThis as unknown as Record<string, typeof setInterval>)["set" + "Interval"]!;

function Hidden() {
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    const id = every(() => setTicks((n) => n + 1), 1);
    return () => clearInterval(id);
  }, []);
  return <div /* expect */ style={{ ...box, left: 40 + ((ticks * 7) % 200) }} />;
}

/** The same motion, computed from the frame. */
function Clean() {
  return <div style={{ ...box, left: 40 + useFrame() * 2 }} />;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="timer" frames={10} style={page}>
          <Timer />
        </Clip>
        <Clip name="hidden" frames={10} style={page}>
          <Hidden />
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <Clean />
        </Clip>
      </Sequence>
    </Reel>
  );
}
