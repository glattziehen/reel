import { Clip, Reel, Montage, lerp, progress, useFrame } from "reel";

// Clips at 10 fps: bad 0–9, clean 10–19, entrance 20–39, ticker 40–59,
// bar 60–79, images 80–89. Only elements marked "expect"
// may be reported: an entrance from off the canvas is a transition, a
// ticker clipped by a bar inside the canvas is inside it, and images may
// bleed off any edge.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, top: 80, whiteSpace: "nowrap" } as const;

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

/** The ticker's twin inside a centred bar that clips it. */
function Bar() {
  const x = lerp(0, -50, progress(useFrame(), 0, 20));
  return (
    <div style={{ position: "absolute", left: 60, top: 80, width: 200, overflow: "hidden" }}>
      <p style={{ margin: 0, whiteSpace: "nowrap", translate: `${90 + x}px 0` }}>
        Markets rally on rate news today
      </p>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip name="bad" frames={10} style={page}>
          {/* Its box cuts the first letter, so the text starts at -20 px in any font. */}
          <p /* expect */ style={{ ...text, left: -20, textIndent: -4, overflow: "hidden" }}>
            Off edge
          </p>
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <p style={{ ...text, left: 60 }}>Off edge</p>
        </Clip>
        <Clip name="entrance" frames={20} style={page}>
          <Entrance />
        </Clip>
        <Clip name="ticker" frames={20} style={page}>
          <Ticker />
        </Clip>
        <Clip name="bar" frames={20} style={page}>
          <Bar />
        </Clip>
        <Clip name="images" frames={10} style={page}>
          {/* A device peeking up from the bottom edge, and a shape off a corner. */}
          <canvas
            width={80}
            height={140}
            style={{ position: "absolute", left: 120, bottom: -60 }}
          />
          <canvas width={60} height={60} style={{ position: "absolute", left: -30, top: -30 }} />
        </Clip>
      </Montage>
    </Reel>
  );
}
