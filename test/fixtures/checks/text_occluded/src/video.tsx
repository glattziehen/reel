import { Clip, Reel, Montage, lerp, progress, useFrame } from "reel";

// Clips of 10 frames at 10 fps, so "bad" shows on frames 0–9. Each clip
// holds one case; only the element marked "expect" may be reported.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, left: 60, top: 70 } as const;
const cover = {
  position: "absolute",
  left: 70,
  top: 60,
  width: 60,
  height: 40,
  background: "#08f",
} as const;

/** A panel that slides across the text within one second: a transition, not a cover. */
function Sliding() {
  const x = lerp(-80, 330, progress(useFrame(), 0, 9));
  return <div style={{ ...cover, left: x }} />;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip name="bad" frames={10} style={page}>
          {/* A shadow leaves contrast unmeasured, not occlusion. */}
          <p /* expect */ style={{ ...text, textShadow: "0 2px 4px #000" }}>Hidden words</p>
          <div style={cover} />
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <p style={text}>Hidden words</p>
          <div style={{ ...cover, opacity: 0.3 }} />
        </Clip>
        <Clip name="allowed" frames={10} style={page}>
          <p style={text} data-allow-overlap>
            Hidden words
          </p>
          <div style={cover} />
        </Clip>
        <Clip name="faded" frames={10} style={page}>
          {/* A fade to black over the whole canvas hides the text on purpose. */}
          <p style={text}>Hidden words</p>
          <div style={{ position: "absolute", inset: 0, background: "#000" }} />
        </Clip>
        <Clip name="zoomed" frames={10} style={page}>
          {/* A camera zoomed out a little still carries a full-frame fade. */}
          <div style={{ position: "absolute", inset: 0, scale: 0.98 }}>
            <p style={text}>Hidden words</p>
            <div style={{ position: "absolute", inset: 0, background: "#000" }} />
          </div>
        </Clip>
        <Clip name="sliding" frames={10} style={page}>
          <p style={text}>Hidden words</p>
          <Sliding />
        </Clip>
      </Montage>
    </Reel>
  );
}
