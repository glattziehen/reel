import { Clip, Reel, Montage } from "reel";

// Clips of 10 frames at 10 fps, so "bad" shows on frames 0–9. Each clip
// holds one case; only the element marked "expect" may be reported.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, left: 60, top: 70 } as const;

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip name="bad" frames={10} style={page}>
          <p /* expect */ style={{ ...text, color: "#333" }}>Grey text</p>
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <p style={{ ...text, color: "#fff" }}>Grey text</p>
        </Clip>
        <Clip name="muted" frames={10} style={{ ...page, background: "#fff" }}>
          {/* Muted secondary text, 2.5:1: ordinary design, and legible. */}
          <p style={{ ...text, color: "#9ca3af" }}>Step two</p>
        </Clip>
        <Clip name="edges" frames={10} style={{ ...page, background: "#fff" }}>
          {/* 2.1:1: its antialiased edges must not pull the glyphs' colour under 2:1. */}
          <p style={{ ...text, color: "#b3b3b3" }}>Two words</p>
        </Clip>
        <Clip name="faint" frames={10} style={page}>
          <p style={{ ...text, color: "#444", opacity: 0.3 }}>Grey text</p>
        </Clip>
        <Clip name="clipped" frames={10} style={{ ...page, background: "#202020" }}>
          {/* White text painted by its background, clipped to the glyphs. */}
          <p
            style={{
              ...text,
              color: "transparent",
              backgroundColor: "#fff",
              backgroundClip: "text",
            }}
          >
            Grey text
          </p>
        </Clip>
      </Montage>
    </Reel>
  );
}
