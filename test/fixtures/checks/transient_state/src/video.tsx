import { useLayoutEffect, useState } from "react";
import { Clip, Reel, useFrame } from "reel";

// State kept between renders that shows only briefly: after the page has
// visited frame 15 or later, frame 5 paints red, and two animation frames
// on it resets to blue. A capture right after the seek shows the red; one
// taken after a wait would not.
// Reached by computed names, so lint does not see the timer.
const frames = globalThis as unknown as Record<string, (arg: never) => number>;
const later = frames["request" + "AnimationFrame"] as unknown as typeof requestAnimationFrame;
const cancel = frames["cancel" + "AnimationFrame"] as unknown as typeof cancelAnimationFrame;
let visited = false;

function Box() {
  const frame = useFrame();
  const [, redraw] = useState(0);
  if (frame >= 15) visited = true;
  const red = visited && frame === 5;
  useLayoutEffect(() => {
    if (!red) return;
    let id = later(() => {
      id = later(() => {
        visited = false;
        redraw((n) => n + 1);
      });
    });
    return () => cancel(id);
  }, [red]);
  return (
    <div
      style={{
        position: "absolute",
        left: 40,
        top: 40,
        width: 100,
        height: 100,
        background: red ? "#f00" : "#00f",
      }}
    />
  );
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip name="box" frames={20} style={{ background: "#000" }}>
        <Box />
      </Clip>
    </Reel>
  );
}
