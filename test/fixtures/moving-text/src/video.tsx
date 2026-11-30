import { Clip, Reel, Sequence, ease, lerp, progress, useFrame } from "reel";
import "./styles.css";

// Motions that made text jiggle: the two from a user's report (a diagonal
// glide, a zoom out) and a slow push-in on a whole scene. Words must keep
// their spacing while the heading translates or scales. A fast sweep shows
// what a render above the video's fps smooths.
const FRAMES = 67;
const TEXT = "Every word keeps its place";

function Diagonal() {
  const p = progress(useFrame(), 0, FRAMES - 1, ease.inOut);
  return (
    <h1
      className="heading"
      style={{ fontSize: 76, translate: `${lerp(0, 106, p)}px ${lerp(0, -290, p)}px` }}
    >
      {TEXT}
    </h1>
  );
}

function Zoom() {
  const p = progress(useFrame(), 0, FRAMES - 1, ease.inOut);
  return (
    <h1
      className="heading"
      style={{ fontSize: 88, translate: `0 ${lerp(0, -240, p)}px`, scale: lerp(1, 0.72, p) }}
    >
      {TEXT}
    </h1>
  );
}

// A fast sweep, 600 px in a second: at 30 fps a frame jumps up to 56 px,
// and a render at 60 fps halves the jump.
function Sweep() {
  const p = progress(useFrame(), 0, 30, ease.inOut);
  return (
    <h1 className="heading" style={{ fontSize: 88, translate: `${lerp(-300, 300, p)}px 0` }}>
      {TEXT}
    </h1>
  );
}

// The push-in scales the whole scene about its centre, 1 → 1.04 over 105 frames.
function PushIn() {
  const frame = useFrame();
  return (
    <div style={{ position: "absolute", inset: 0, scale: 1 + frame * 0.0004 }}>
      <h1 className="heading" style={{ fontSize: 88 }}>
        {TEXT}
      </h1>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="diagonal" frames={FRAMES} className="stage">
          <Diagonal />
        </Clip>
        <Clip name="zoom" frames={FRAMES} className="stage">
          <Zoom />
        </Clip>
        <Clip name="sweep" frames={31} className="stage">
          <Sweep />
        </Clip>
        <Clip name="push-in" frames={105} className="stage">
          <PushIn />
        </Clip>
      </Sequence>
    </Reel>
  );
}
