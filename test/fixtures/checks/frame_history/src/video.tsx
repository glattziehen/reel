import { Clip, Reel, Sequence, useFrame } from "reel";

// Clips of 20 frames at 10 fps: history 0–19, clean 20–39. The history
// clip draws the frame it rendered before, kept in a module variable, so a
// frame depends on which frame was seen before it. No timer, no clock:
// lint sees nothing, and the result is the same on every run.
const page = { background: "#000" };
const box = { position: "absolute", top: 60, width: 40, height: 40, background: "#fff" } as const;

let previous = 0;

function Echo() {
  const frame = useFrame();
  const shown = previous;
  previous = frame;
  return <div /* expect */ style={{ ...box, left: 40 + shown * 10 }} />;
}

function Clean() {
  return <div style={{ ...box, left: 40 + useFrame() * 10 }} />;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="history" frames={20} style={page}>
          <Echo />
        </Clip>
        <Clip name="clean" frames={20} style={page}>
          <Clean />
        </Clip>
      </Sequence>
    </Reel>
  );
}
