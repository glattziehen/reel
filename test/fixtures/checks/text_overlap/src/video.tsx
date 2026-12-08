import { Clip, Reel, Montage } from "reel";

// Clips of 10 frames at 10 fps, so "bad" shows on frames 0–9. Each clip
// holds one case; only the element marked "expect" may be reported.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, left: 60, top: 70 } as const;
const display = { ...text, left: 60, top: 40, width: 150, font: "800 40px sans-serif" } as const;

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip name="bad" frames={10} style={page}>
          <p style={{ ...text, left: 60, top: 60 }}>First line</p>
          <p /* expect */ style={{ ...text, left: 70, top: 66 }}>Second line</p>
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <p style={{ ...text, left: 60, top: 60 }}>First line</p>
          <p style={{ ...text, left: 60, top: 110 }}>Second line</p>
        </Clip>
        <Clip name="allowed" frames={10} style={page}>
          <p style={{ ...text, left: 60, top: 60 }}>First line</p>
          <p style={{ ...text, left: 70, top: 66 }} data-allow-overlap>
            Second line
          </p>
        </Clip>
        <Clip name="leading" frames={10} style={page}>
          {/* Tight display leading: the lines' word boxes meet, their glyphs do not. */}
          <p style={{ ...display, lineHeight: 0.78 }}>Typing bold</p>
        </Clip>
        <Clip name="collide" frames={10} style={page}>
          <p /* expect */ style={{ ...display, lineHeight: 0.53 }}>Typing bold</p>
        </Clip>
      </Montage>
    </Reel>
  );
}
