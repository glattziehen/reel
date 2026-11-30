import { Clip, Reel, Sequence, lerp, progress, useFrame } from "reel";

// Clips at 10 fps: bad 0–9, clean 10–19, allowed 20–29, entrance 30–49,
// ticker 50–69, band 70–79, corner 80–89. Only elements marked "expect"
// may be reported: an entrance from off the canvas is a transition, and a
// band of footage past both side edges a bleed.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, top: 80, whiteSpace: "nowrap" } as const;
const corner = { position: "absolute", left: -30, top: -30 } as const;

/** Slides in from off the left edge over 12 frames, then rests. */
function Entrance() {
  const x = lerp(-120, 0, progress(useFrame(), 0, 12));
  return <p style={{ ...text, left: 60, translate: `${x}px 0` }}>Sliding in</p>;
}

/** Scrolls left for its whole 20 frames, half off the right edge. */
function Ticker() {
  const x = lerp(0, -50, progress(useFrame(), 0, 20));
  return (
    <p /* expect */ style={{ ...text, left: 150, translate: `${x}px 0` }}>
      Markets rally on rate news today
    </p>
  );
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="bad" frames={10} style={page}>
          <p /* expect */ style={{ ...text, left: -20 }}>Off edge</p>
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <p style={{ ...text, left: 60 }}>Off edge</p>
        </Clip>
        <Clip name="allowed" frames={10} style={page}>
          <p style={{ ...text, left: -20 }} data-allow-overflow>
            Off edge
          </p>
        </Clip>
        <Clip name="entrance" frames={20} style={page}>
          <Entrance />
        </Clip>
        <Clip name="ticker" frames={20} style={page}>
          <Ticker />
        </Clip>
        <Clip name="band" frames={10} style={page}>
          <canvas width={360} height={60} style={{ position: "absolute", left: -20, top: 60 }} />
        </Clip>
        <Clip name="corner" frames={10} style={page}>
          <canvas /* expect */ width={60} height={60} style={corner} />
        </Clip>
      </Sequence>
    </Reel>
  );
}
