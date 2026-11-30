import { memo } from "react";
import { Clip, Reel } from "reel";

// Reads the window, as a layout helper might: it must see the video's size on frame 0.
function Probe() {
  const fits = window.innerWidth === 320 && window.innerHeight === 180;
  return (
    <div style={{ position: "absolute", inset: 0, background: fits ? "#00ff00" : "#ff0000" }} />
  );
}

function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={5}>
        <Probe />
      </Clip>
    </Reel>
  );
}

// A memo() component is an object, not a function: still a video.
export default memo(Video);
